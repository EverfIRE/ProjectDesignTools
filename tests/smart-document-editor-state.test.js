import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations, SMART_DOCUMENT_LIMITS } from '../public/core/smart-document.js';
import { createSmartEditorSession, mergeSmartRichTextCell, parseSmartInput, readSmartRichTextCell } from '../public/smart-document-editor-state.js';

const fixture = () => ({ version: 1, activeTableId: 't', tables: [{ id: 't', title: '任务', fields: [{ id: 'name', title: '名称', type: 'text', required: true }, { id: 'n', title: '数量', type: 'number' }], records: [{ id: 'r1', values: { name: '第一条', n: 1 } }, { id: 'r2', values: { name: '第二条', n: 2 } }], views: [{ id: 'v', title: '表格', type: 'grid', options: {} }] }] });

const noteAddress = { tableId: 't', recordId: 'r1', fieldId: 'note' };
const rich = text => ({ format: 'wenshu-rich-text', nodes: [text] });
const updateFirst = values => ({ type: 'record:update', tableId: 't', recordId: 'r1', values });
const first = doc => doc.tables[0].records[0];

test('a delayed calendar acknowledgement merges only the calendar into a dirty editor', async () => {
  const calendar = { statutoryHolidays: false, weekendDays: [6], workdays: [], restDays: ['2026-11-24'] };
  let submitted;
  const state = createSmartEditorSession({ document: fixture(), onSave(snapshot, options) {
    assert.deepEqual(options, { workdayCalendarOnly: true });
    submitted = snapshot;
    throw Object.assign(Error('等待保存确认'), { code: 'SAVE_PENDING' });
  } });
  state.apply([updateFirst({ name: '修改后' })]);
  state.stage('t', 'r1', 'n', '4');
  assert.equal(await state.saveWorkdayCalendar(calendar), false);
  assert.equal(first(submitted).values.name, '第一条');
  assert.equal(state.getDocument().workdayCalendar, undefined);
  state.acknowledge(submitted);
  assert.deepEqual(state.getSavedDocument().workdayCalendar, calendar);
  assert.deepEqual(state.getDocument().workdayCalendar, calendar);
  assert.equal(first(state.getDocument()).values.name, '修改后');
  assert.equal(state.pending()[0].raw, '4');
  assert.equal(state.isDirty(), true);
});

test('calendar saves validate the combined working document before persistence', async () => {
  const { document, calendar, edit } = workdaySizeFixture();
  let saves = 0;
  const state = createSmartEditorSession({ document, onSave: () => { saves++; } });
  state.apply([edit('b'.repeat(SMART_DOCUMENT_LIMITS.text))]);
  await assert.rejects(state.saveWorkdayCalendar(calendar), /超过 8 MiB|超过大小限制/);
  assert.equal(saves, 0);
  assert.equal(state.getSavedDocument().workdayCalendar, undefined);
});

test('a late calendar ACK prevents a maximum-size working copy from overwriting the saved calendar', async () => {
  const { document, calendar, edit } = workdaySizeFixture();
  const snapshots = [];
  const state = createSmartEditorSession({ document, onSave(snapshot) {
    snapshots.push(snapshot);
    if (snapshots.length === 1) throw Object.assign(Error('等待保存确认'), { code: 'SAVE_PENDING' });
  } });
  assert.equal(await state.saveWorkdayCalendar(calendar), false);
  state.apply([edit('b'.repeat(SMART_DOCUMENT_LIMITS.text))]);
  state.acknowledge(snapshots[0]);
  assert.deepEqual(state.getSavedDocument().workdayCalendar, calendar);
  assert.equal(await state.save(), false);
  assert.match(state.getState().error, /自定义假期.*(?:超过 8 MiB|超过大小限制)/);
  assert.equal(snapshots.length, 1);
  state.apply([edit('保留的草稿')]);
  assert.equal(await state.save(), true);
  assert.deepEqual(snapshots[1].workdayCalendar, calendar);
  assert.equal(snapshots[1].tables[0].records.at(-1).values.name, '保留的草稿');
});

function workdaySizeFixture() {
  const document = fixture();
  const maxText = 'a'.repeat(SMART_DOCUMENT_LIMITS.text - 75);
  document.tables[0].records = Array.from({ length: 255 }, (_, index) => ({ id: `r${index}`, values: { name: maxText } }));
  document.tables[0].records.push({ id: 'draft', values: { name: 'a'.repeat(6000) } });
  const dayMs = 86400000;
  const workdays = Array.from({ length: 800 }, (_, index) => new Date(Date.UTC(2026, 0, 1) + index * dayMs).toISOString().slice(0, 10));
  const restDays = Array.from({ length: 800 }, (_, index) => new Date(Date.UTC(2034, 0, 1) + index * dayMs).toISOString().slice(0, 10));
  const calendar = { statutoryHolidays: false, weekendDays: [6], workdays, restDays };
  const edit = name => ({ type: 'record:update', tableId: 't', recordId: 'draft', values: { name } });
  return { document, calendar, edit };
}

function buttonFlowFixture(enabled = true) {
  const doc = fixture();
  doc.tables[0].fields.push({ id: 'archive', title: '归档', type: 'button', buttonSettings: {
    label: '归档', color: 'teal', successMessage: '已归档', ...(enabled ? {} : { enabled: false }),
    action: { type: 'addRecord', tableId: 'log', updates: [
      { fieldId: 'text', sourceFieldId: 'name' }, { fieldId: 'amount', sourceFieldId: 'n' },
    ] },
  } });
  doc.tables.push({ id: 'log', title: '归档表', fields: [
    { id: 'text', title: '事项', type: 'text', required: true },
    { id: 'amount', title: '数量', type: 'number', numericRange: { kind: 'between', min: 0, max: 10 } },
    { id: 'state', title: '状态', type: 'text', defaultValue: '已归档' },
  ], records: [], views: [{ id: 'grid', title: '归档', type: 'grid' }] });
  return doc;
}

test('an add-record button copies the clicked record draft and commits both tables in one undo step', async () => {
  let stored, reject = true;
  const session = createSmartEditorSession({ document: buttonFlowFixture(), actor: '归档人', onSave(value) {
    if (reject) throw Error('保存冲突');
    stored = value;
  } });
  session.stage('t', 'r1', 'name', '已更改事项');
  session.stage('t', 'r1', 'n', '5');
  assert.equal(session.runButton('t', 'r1', 'archive'), true);
  const draft = session.getDocument();
  assert.deepEqual(draft.tables[1].records[0].values, { text: '已更改事项', amount: 5, state: '已归档' });
  assert.equal(draft.tables[1].records[0].createdBy, '归档人');
  assert.equal(first(draft).values.name, '已更改事项');
  assert.equal(session.undo(), true);
  assert.equal(session.getDocument().tables[1].records.length, 0);
  assert.equal(first(session.getDocument()).values.name, '第一条');
  assert.equal(session.redo(), true);
  assert.equal(await session.save(), false);
  assert.equal(session.getDocument().tables[1].records.length, 1);
  reject = false;
  assert.equal(await session.save(), true);
  assert.equal(stored.tables[1].records[0].id, draft.tables[1].records[0].id);
  assert.equal(stored.tables[1].records.length, 1);
});

test('failed or inactive add-record workflows leave pending inputs and target records intact', () => {
  const active = createSmartEditorSession({ document: buttonFlowFixture() });
  active.stage('t', 'r1', 'n', '12');
  assert.throws(() => active.runButton('t', 'r1', 'archive'), /0.*10/);
  assert.equal(first(active.getDocument()).values.n, 1);
  assert.equal(active.getDocument().tables[1].records.length, 0);
  assert.equal(active.pending()[0].raw, '12');

  const inactive = createSmartEditorSession({ document: buttonFlowFixture(false) });
  assert.throws(() => inactive.runButton('t', 'r1', 'archive'), /未启用|停用/);
  assert.equal(inactive.getDocument().tables[1].records.length, 0);
});

test('a button uses the same instant for Shanghai date, time and creation metadata', t => {
  const instant = '2026-11-23T16:05:06.333Z';
  t.mock.method(Date, 'now', () => Date.parse(instant));
  const doc = buttonFlowFixture();
  doc.tables[0].fields.at(-1).buttonSettings.action.updates.push(
    { fieldId: 'loggedAt', currentTime: true }, { fieldId: 'loggedTime', currentTime: true },
  );
  doc.tables[1].fields.push({ id: 'loggedAt', title: '日期', type: 'date' }, { id: 'loggedTime', title: '时间', type: 'time' });
  const session = createSmartEditorSession({ document: doc });
  session.runButton('t', 'r1', 'archive');
  const added = session.getDocument().tables[1].records[0];
  assert.equal(added.values.loggedAt, '2026-11-24T00:05:06');
  assert.equal(added.values.loggedTime, '00:05:06');
  assert.equal(added.createdAt, instant);
});

test('button trigger conditions all match the clicked row including its projected draft formula', () => {
  const doc = buttonFlowFixture();
  doc.tables[0].fields.push({ id: 'score', title: '计算分数', type: 'formula', formula: '[@n] * 2' });
  doc.tables[0].fields.find(field => field.id === 'archive').buttonSettings.conditions = [
    { fieldId: 'score', operator: 'gte', value: 6 }, { fieldId: 'name', operator: 'startsWith', value: '允许' },
  ];
  const session = createSmartEditorSession({ document: doc });
  session.stage('t', 'r1', 'n', '3');
  assert.throws(() => session.runButton('t', 'r1', 'archive'), /当前记录未符合点击按钮的条件/);
  assert.equal(session.getDocument().tables[1].records.length, 0);
  assert.equal(first(session.getDocument()).values.n, 1);
  assert.equal(session.pending()[0].raw, '3');
  session.stage('t', 'r1', 'name', '允许归档');
  assert.equal(session.runButton('t', 'r1', 'archive'), true);
  assert.deepEqual(session.getDocument().tables[1].records[0].values, { text: '允许归档', amount: 3, state: '已归档' });
});

test('a button sequence preserves declared order and discards all steps if any write fails', () => {
  const doc = buttonFlowFixture();
  const settings = doc.tables[0].fields.find(field => field.id === 'archive').buttonSettings;
  settings.action = { type: 'sequence', steps: [
    { type: 'updateRecord', fieldId: 'n', value: 9 }, settings.action,
    { type: 'updateRecord', fieldId: 'n', value: 8 },
  ] };
  const session = createSmartEditorSession({ document: doc });
  session.stage('t', 'r1', 'n', '12');
  assert.throws(() => session.runButton('t', 'r1', 'archive'), /0.*10/);
  assert.equal(first(session.getDocument()).values.n, 1);
  assert.equal(session.getDocument().tables[1].records.length, 0);
  assert.equal(session.pending()[0].raw, '12');

  session.stage('t', 'r1', 'n', '5');
  assert.equal(session.runButton('t', 'r1', 'archive'), true);
  assert.equal(first(session.getDocument()).values.n, 8, 'the last modification is applied last');
  assert.equal(session.getDocument().tables[1].records[0].values.amount, 5, '第1步引用 reads the trigger snapshot');
  assert.equal(session.undo(), true);
  assert.equal(first(session.getDocument()).values.n, 1);
  assert.equal(session.getDocument().tables[1].records.length, 0);
});

test('a failed formula calculation cannot satisfy a button condition checking for an empty value', () => {
  const doc = buttonFlowFixture();
  doc.tables[0].fields.push({ id: 'score', title: '计算分数', type: 'formula', formula: '[@n] / 0' });
  doc.tables[0].fields.find(field => field.id === 'archive').buttonSettings.conditions = [{ fieldId: 'score', operator: 'empty' }];
  const session = createSmartEditorSession({ document: doc });
  assert.throws(() => session.runButton('t', 'r1', 'archive'), /当前记录未符合点击按钮的条件/);
  assert.equal(session.getDocument().tables[1].records.length, 0);
});

test('a button reads each earlier action output as it was written, including defaults', () => {
  const doc = buttonFlowFixture();
  const settings = doc.tables[0].fields.find(field => field.id === 'archive').buttonSettings;
  settings.action = { type: 'sequence', steps: [
    { type: 'updateRecord', fieldId: 'n', value: 9 },
    { type: 'updateRecord', fieldId: 'n', value: 8 },
    { type: 'addRecord', tableId: 'log', updates: [
      { fieldId: 'text', sourceFieldId: 'name' }, { fieldId: 'amount', sourceFieldId: 'n', sourceStep: 2 },
    ] },
    { type: 'updateRecord', updates: [
      { fieldId: 'name', sourceFieldId: 'state', sourceStep: 4 }, { fieldId: 'n', sourceFieldId: 'n', sourceStep: 3 },
    ] },
  ] };
  const session = createSmartEditorSession({ document: doc, actor: '执行人' });
  session.stage('t', 'r1', 'name', '点击时的名称');
  assert.equal(session.runButton('t', 'r1', 'archive'), true);
  const after = session.getDocument();
  assert.deepEqual(first(after).values, { name: '已归档', n: 8, archive: null });
  assert.deepEqual(after.tables[1].records[0].values, { text: '点击时的名称', amount: 9, state: '已归档' });
  assert.equal(after.tables[1].records[0].createdBy, '执行人');
  assert.equal(session.undo(), true);
  assert.equal(first(session.getDocument()).values.name, '第一条');
  assert.equal(session.getDocument().tables[1].records.length, 0);
});

test('a rejected earlier-step value leaves inserted rows, record edits and pending input uncommitted', () => {
  const doc = buttonFlowFixture();
  const settings = doc.tables[0].fields.find(field => field.id === 'archive').buttonSettings;
  settings.action = { type: 'sequence', steps: [
    { type: 'addRecord', tableId: 't', updates: [{ fieldId: 'name', value: '暂存记录' }, { fieldId: 'n', value: 12 }] },
    { type: 'updateRecord', fieldId: 'n', value: 7 },
    { type: 'addRecord', tableId: 'log', updates: [
      { fieldId: 'text', sourceFieldId: 'name', sourceStep: 2 }, { fieldId: 'amount', sourceFieldId: 'n', sourceStep: 2 },
    ] },
  ] };
  const session = createSmartEditorSession({ document: doc });
  const initial = session.getDocument();
  session.stage('t', 'r1', 'name', '待保存');
  assert.throws(() => session.runButton('t', 'r1', 'archive'), /0.*10/);
  assert.deepEqual(session.getDocument(), initial);
  assert.equal(session.pending()[0].raw, '待保存');
});

test('a scoped button updates the single row produced by an earlier step and exposes its result', () => {
  const doc = buttonFlowFixture();
  doc.tables[1].records.push({ id: 'existing', values: { text: '原有归档', amount: 3, state: '已归档' } });
  const settings = doc.tables[0].fields.at(-1).buttonSettings;
  settings.action = { type: 'sequence', steps: [settings.action, {
    type: 'updateRecord', tableId: 'log', scope: { type: 'step', sourceStep: 2 },
    updates: [{ fieldId: 'state', value: '复核完成' }],
  }, { type: 'updateRecord', updates: [{ fieldId: 'name', sourceFieldId: 'state', sourceStep: 3 }] }] };
  const session = createSmartEditorSession({ document: doc, actor: '复核人' });
  assert.equal(session.runButton('t', 'r1', 'archive'), true);
  const [source, log] = session.getDocument().tables;
  assert.equal(source.records[0].values.name, '复核完成');
  assert.deepEqual(log.records.map(record => record.values.state), ['已归档', '复核完成']);
  assert.equal(log.records.at(-1).updatedBy, '复核人');
  assert.equal(session.undo(), true);
  assert.equal(session.getDocument().tables[1].records.length, 1);
});

test('a matching scope uses formula values after previous actions and skips an empty match', () => {
  const doc = buttonFlowFixture();
  const log = doc.tables[1];
  log.fields.push({ id: 'score', title: '计算分数', type: 'formula', formula: '[@amount] * 2' });
  log.records.push(
    { id: 'review', values: { text: '待复核项', amount: 2, state: '待复核' } },
    { id: 'closed', values: { text: '已结案项', amount: 7, state: '已结案' } },
  );
  doc.tables[0].fields.at(-1).buttonSettings.action = { type: 'sequence', steps: [
    { type: 'updateRecord', tableId: 'log', scope: { type: 'all' }, updates: [{ fieldId: 'amount', value: 4 }] },
    { type: 'updateRecord', tableId: 'log', scope: { type: 'matching', conditions: [
      { fieldId: 'score', operator: 'gte', value: 8 }, { fieldId: 'state', operator: 'eq', value: '待复核' },
    ] }, updates: [{ fieldId: 'state', value: '已复核' }] },
    { type: 'updateRecord', tableId: 'log', scope: { type: 'matching', conditions: [{ fieldId: 'state', operator: 'eq', value: '不存在' }] },
      updates: [{ fieldId: 'state', value: '不应写入' }] },
    { type: 'updateRecord', fieldId: 'n', value: 5 },
  ] };
  const session = createSmartEditorSession({ document: doc, actor: '整理人' });
  assert.equal(session.runButton('t', 'r1', 'archive'), true);
  const [source, target] = session.getDocument().tables;
  assert.deepEqual(target.records.map(record => [record.values.amount, record.values.state]), [[4, '已复核'], [4, '已结案']]);
  assert.equal(source.records[0].values.n, 5);
});

test('a rejected batch scope publishes no partial writes or pending edits', () => {
  const doc = buttonFlowFixture();
  const log = doc.tables[1];
  log.fields[0].unique = true;
  log.records.push({ id: 'one', values: { text: '第一项' } }, { id: 'two', values: { text: '第二项' } });
  doc.tables[0].fields.at(-1).buttonSettings.action = { type: 'sequence', steps: [
    { type: 'updateRecord', fieldId: 'n', value: 7 },
    { type: 'updateRecord', tableId: 'log', scope: { type: 'all' }, updates: [{ fieldId: 'text', value: '重名' }] },
  ] };
  const session = createSmartEditorSession({ document: doc });
  const initial = session.getDocument();
  session.stage('t', 'r1', 'name', '待保存');
  assert.throws(() => session.runButton('t', 'r1', 'archive'), /重复|唯一/);
  assert.deepEqual(session.getDocument(), initial);
  assert.equal(session.pending()[0].raw, '待保存');
});

test('an empty matching scope does not commit unrelated pending inputs', () => {
  const doc = buttonFlowFixture();
  doc.tables[0].fields.at(-1).buttonSettings.action = {
    type: 'updateRecord', tableId: 't', scope: { type: 'matching', conditions: [{ fieldId: 'n', operator: 'gt', value: 10 }] },
    updates: [{ fieldId: 'n', value: 10 }],
  };
  const session = createSmartEditorSession({ document: doc });
  const initial = session.getDocument();
  session.stage('t', 'r1', 'name', '未提交');
  assert.equal(session.runButton('t', 'r1', 'archive'), false);
  assert.deepEqual(session.getDocument(), initial);
  assert.equal(session.pending()[0].raw, '未提交');
});

test('Find evaluates the current document and a later action modifies exactly the found records', () => {
  const doc = buttonFlowFixture();
  const log = doc.tables[1];
  log.fields.push({ id: 'score', title: '分数', type: 'formula', formula: '[@amount] * 2' });
  log.records.push(
    { id: 'one', values: { text: '待复核一', amount: 5, state: '待复核' } },
    { id: 'two', values: { text: '待复核二', amount: 2, state: '待复核' } },
    { id: 'closed', values: { text: '已结案', amount: 6, state: '已结案' } },
  );
  doc.tables[0].fields.at(-1).buttonSettings.action = { type: 'sequence', steps: [
    { type: 'findRecords', tableId: 't', scope: { type: 'trigger' }, fieldIds: ['name'], onEmpty: 'continue' },
    { type: 'updateRecord', tableId: 'log', scope: { type: 'matching', conditions: [{ fieldId: 'text', operator: 'eq', value: '待复核二' }] },
      updates: [{ fieldId: 'amount', value: 4 }] },
    { type: 'findRecords', tableId: 'log', scope: { type: 'matching', conditions: [{ fieldId: 'score', operator: 'gte', value: 8 },
      { fieldId: 'state', operator: 'eq', value: '待复核' }] }, fieldIds: ['text'], onEmpty: 'continue' },
    { type: 'updateRecord', tableId: 'log', scope: { type: 'step', sourceStep: 4 }, updates: [
      { fieldId: 'state', value: '已复核' }, { fieldId: 'text', sourceFieldId: 'name', sourceStep: 2 },
    ] },
  ] };
  const results = [];
  const session = createSmartEditorSession({ document: doc, actor: '复核人' });
  assert.equal(session.runButton('t', 'r1', 'archive', { onFind: result => results.push(result) }), true);
  assert.deepEqual(results, [{ tableId: 't', count: 1, stopped: false }, { tableId: 'log', count: 2, stopped: false }]);
  assert.deepEqual(session.getDocument().tables[1].records.map(record => [record.values.text, record.values.state]),
    [['第一条', '已复核'], ['第一条', '已复核'], ['已结案', '已结案']]);
  assert.equal(session.undo(), true);
  assert.equal(session.getDocument().tables[1].records[1].values.amount, 2);
});

test('a Find with no results reports the configured continuation or stop without rolling back earlier writes', () => {
  for (const onEmpty of ['continue', 'stop']) {
    const doc = buttonFlowFixture();
    doc.tables[0].fields.at(-1).buttonSettings.action = { type: 'sequence', steps: [
      { type: 'updateRecord', fieldId: 'n', value: 4 },
      { type: 'findRecords', tableId: 'log', scope: { type: 'all' }, fieldIds: ['text'], onEmpty },
      { type: 'updateRecord', tableId: 'log', scope: { type: 'step', sourceStep: 3 }, updates: [{ fieldId: 'state', value: '不应写入' }] },
      { type: 'updateRecord', fieldId: 'n', value: 5 },
    ] };
    const results = [];
    const session = createSmartEditorSession({ document: doc });
    assert.equal(session.runButton('t', 'r1', 'archive', { onFind: result => results.push(result) }), true);
    assert.equal(first(session.getDocument()).values.n, onEmpty === 'stop' ? 4 : 5);
    assert.deepEqual(results, [{ tableId: 'log', count: 0, stopped: onEmpty === 'stop' }]);
    assert.equal(session.getDocument().tables[1].records.length, 0);
  }
});

test('Find can copy a selected field from the clicked draft through its single result', () => {
  const doc = buttonFlowFixture();
  doc.tables[0].fields.at(-1).buttonSettings.action = { type: 'sequence', steps: [
    { type: 'findRecords', tableId: 't', scope: { type: 'trigger' }, fieldIds: ['name'], onEmpty: 'continue' },
    { type: 'addRecord', tableId: 'log', updates: [{ fieldId: 'text', sourceFieldId: 'name', sourceStep: 2 }] },
  ] };
  const session = createSmartEditorSession({ document: doc });
  session.stage('t', 'r1', 'name', '点击时草稿');
  assert.equal(session.runButton('t', 'r1', 'archive'), true);
  assert.equal(session.getDocument().tables[1].records[0].values.text, '点击时草稿');
});

test('ambiguous numeric assignments from a multi-row Find roll back earlier writes', () => {
  const doc = buttonFlowFixture();
  doc.tables[1].records.push({ id: 'i', values: { amount: 1 } }, { id: 'j', values: { amount: 2 } });
  doc.tables[0].fields.at(-1).buttonSettings.action = { type: 'sequence', steps: [
    { type: 'updateRecord', fieldId: 'n', value: 7 },
    { type: 'findRecords', tableId: 'log', scope: { type: 'all' }, fieldIds: ['amount'], onEmpty: 'continue' },
    { type: 'updateRecord', updates: [{ fieldId: 'n', sourceFieldId: 'amount', sourceStep: 3 }] },
  ] };
  const session = createSmartEditorSession({ document: doc });
  const initial = session.getDocument();
  assert.throws(() => session.runButton('t', 'r1', 'archive'), /第 3 步查找到 2 条记录/);
  assert.deepEqual(session.getDocument(), initial);
});

test('a Find can match its target against the selected field from an earlier Find', () => {
  const doc = buttonFlowFixture();
  doc.tables[1].records.push(
    { id: 'one', values: { text: '订单甲', state: '待复核' } },
    { id: 'two', values: { text: '订单甲', state: '待复核' } },
    { id: 'other', values: { text: '订单乙', state: '待复核' } },
  );
  doc.tables[0].fields.at(-1).buttonSettings.action = { type: 'sequence', steps: [
    { type: 'findRecords', tableId: 't', scope: { type: 'trigger' }, fieldIds: ['name'], onEmpty: 'continue' },
    { type: 'findRecords', tableId: 'log', scope: { type: 'matching', conditions: [
      { fieldId: 'text', operator: 'eq', sourceFieldId: 'name', sourceStep: 2 },
      { fieldId: 'state', operator: 'eq', value: '待复核' },
    ] }, fieldIds: ['text'], onEmpty: 'stop' },
    { type: 'updateRecord', tableId: 'log', scope: { type: 'step', sourceStep: 3 }, updates: [{ fieldId: 'state', value: '已复核' }] },
  ] };
  const session = createSmartEditorSession({ document: doc });
  session.stage('t', 'r1', 'name', '订单甲');
  assert.equal(session.runButton('t', 'r1', 'archive'), true);
  assert.deepEqual(session.getDocument().tables[1].records.map(record => record.values.state), ['已复核', '已复核', '待复核']);
});

test('dynamic conditions capture the clicked formula and each prior action formula at the correct stage', () => {
  const doc = buttonFlowFixture();
  const settings = doc.tables[0].fields.at(-1).buttonSettings;
  doc.tables[0].fields.push({ id: 'score', title: '计算分数', type: 'formula', formula: '[@n] + 1' });
  doc.tables[1].records.push(...[3, 4, 9].map(amount => ({ id: `r${amount}`, values: { text: `条目 ${amount}`, amount, state: '已归档' } })));
  settings.action = { type: 'sequence', steps: [
    { type: 'updateRecord', fieldId: 'n', value: 8 },
    { type: 'updateRecord', fieldId: 'n', value: 5 },
    { type: 'updateRecord', tableId: 'log', scope: { type: 'matching', conditions: [
      { fieldId: 'amount', operator: 'gte', sourceFieldId: 'score' },
    ] }, updates: [{ fieldId: 'state', value: '点击时达标' }] },
    { type: 'updateRecord', tableId: 'log', scope: { type: 'matching', conditions: [
      { fieldId: 'amount', operator: 'eq', sourceFieldId: 'score', sourceStep: 2 },
    ] }, updates: [{ fieldId: 'state', value: '第2步结果' }] },
  ] };
  const session = createSmartEditorSession({ document: doc });
  session.stage('t', 'r1', 'n', '3');
  assert.equal(session.runButton('t', 'r1', 'archive'), true);
  assert.deepEqual(session.getDocument().tables[1].records.map(record => record.values.state), ['已归档', '点击时达标', '第2步结果']);
  assert.equal(first(session.getDocument()).values.n, 5);
});

test('a button condition uses the numeric running total of the current draft', () => {
  const doc = buttonFlowFixture();
  const [table, archive] = doc.tables;
  table.fields.push({ id: 'day', title: '日期', type: 'date' }, { id: 'running', title: '累计', type: 'accumulation',
    accumulationSettings: { valueFieldId: 'n', indexFieldId: 'day' } });
  table.records[0].values.day = '2026-01-02';
  table.records[1].values.day = '2026-01-01';
  archive.records.push(...[4, 5, 6].map(amount => ({ id: `log${amount}`, values: { text: `记录 ${amount}`, amount } })));
  const settings = table.fields.find(field => field.id === 'archive').buttonSettings;
  settings.action = { type: 'updateRecord', tableId: 'log', scope: { type: 'matching', conditions: [
    { fieldId: 'amount', operator: 'eq', sourceFieldId: 'running' },
  ] }, updates: [{ fieldId: 'state', value: '累计匹配' }] };
  const session = createSmartEditorSession({ document: doc });
  session.stage('t', 'r1', 'n', '3');
  assert.equal(session.runButton('t', 'r1', 'archive'), true);
  assert.equal(session.getDocument().tables[0].records[0].values.running, null);
  assert.deepEqual(session.getDocument().tables[1].records.map(record => record.values.state), [null, '累计匹配', null]);
});

test('matching button scopes compare date intervals and numbers using the draft and typed literal', () => {
  const doc = buttonFlowFixture();
  const [table, archive] = doc.tables;
  const durationFields = [
    { id: 'start', title: '起始日期', type: 'date' },
    { id: 'end', title: '结束日期', type: 'date' },
    { id: 'duration', title: '时长', type: 'dateInterval', dateIntervalSettings: { startFieldId: 'start', endFieldId: 'end' } },
  ];
  table.fields.push(...structuredClone(durationFields));
  archive.fields.push(...structuredClone(durationFields));
  Object.assign(table.records[0].values, { n: 3, start: '2026-01-01', end: '2026-01-03' });
  archive.records.push(
    { id: 'lowAmount', values: { text: '未达到数量', amount: 2.25, start: '2026-01-01', end: '2026-01-05' } },
    { id: 'shortDuration', values: { text: '时长太短', amount: 3, start: '2026-01-01', end: '2026-01-02' } },
    { id: 'matched', values: { text: '条件同时成立', amount: 3, start: '2026-01-01', end: '2026-01-05' } },
    { id: 'longDuration', values: { text: '时长太长', amount: 4, start: '2026-01-01', end: '2026-01-13' } },
  );
  const settings = table.fields.find(field => field.id === 'archive').buttonSettings;
  settings.action = { type: 'updateRecord', tableId: 'log', scope: { type: 'matching', conditions: [
    { fieldId: 'amount', operator: 'gt', sourceFieldId: 'duration' },
    { fieldId: 'duration', operator: 'gt', sourceFieldId: 'n' },
    { fieldId: 'duration', operator: 'lt', value: 10 },
  ] }, updates: [{ fieldId: 'state', value: '时长匹配' }] };
  const session = createSmartEditorSession({ document: doc });
  session.stage('t', 'r1', 'end', '2026-01-03T12:00');
  assert.equal(session.runButton('t', 'r1', 'archive'), true);
  assert.deepEqual(session.getDocument().tables[1].records.map(record => record.values.state), [null, null, '时长匹配', null]);
});

test('a blank dynamic operand is not treated as a match for negative operators', () => {
  const doc = buttonFlowFixture();
  const settings = doc.tables[0].fields.at(-1).buttonSettings;
  doc.tables[0].fields.push({ id: 'ref', title: '引用值', type: 'text' });
  doc.tables[1].records.push({ id: 'existing', values: { text: '保留' } });
  settings.action = { type: 'updateRecord', tableId: 'log', scope: { type: 'matching', conditions: [
    { fieldId: 'text', operator: 'ne', sourceFieldId: 'ref' },
  ] }, updates: [{ fieldId: 'text', value: '不应写入' }] };
  const session = createSmartEditorSession({ document: doc });
  const initial = session.getDocument();
  assert.equal(session.runButton('t', 'r1', 'archive'), false);
  assert.deepEqual(session.getDocument(), initial);
});

test('the computed tenure can supply a text filter without becoming an editable value', t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-03-02T00:00:00Z'));
  const doc = buttonFlowFixture();
  const settings = doc.tables[0].fields.at(-1).buttonSettings;
  doc.tables[0].fields.push({ id: 'joined', title: '入职日期', type: 'date' },
    { id: 'tenure', title: '工龄', type: 'tenure', tenureSettings: { dateFieldId: 'joined' } });
  doc.tables[0].records[0].values.joined = '2024-03-01';
  doc.tables[1].records.push({ id: 'match', values: { text: '2年0个月' } }, { id: 'other', values: { text: '1年0个月' } });
  settings.action = { type: 'updateRecord', tableId: 'log', scope: { type: 'matching', conditions: [
    { fieldId: 'text', operator: 'eq', sourceFieldId: 'tenure' },
  ] }, updates: [{ fieldId: 'state', value: '匹配' }] };
  const session = createSmartEditorSession({ document: doc });
  assert.equal(session.runButton('t', 'r1', 'archive'), true);
  assert.deepEqual(session.getDocument().tables[1].records.map(record => record.values.state), ['匹配', null]);
  assert.equal(first(session.getDocument()).values.tenure, null);
});

function batchButtonFixture() {
  const doc = buttonFlowFixture();
  const log = doc.tables[1];
  log.records.push(
    { id: 'part_a', values: { text: '采购甲', amount: 1 } },
    { id: 'part_b', values: { text: '采购乙', amount: 2 } },
    { id: 'part_c', values: { text: '采购丙', amount: 3 } },
  );
  doc.tables.push({ id: 'detail', title: '采购明细', fields: [
    { id: 'part', title: '物料', type: 'text', required: true },
    { id: 'amount', title: '数量', type: 'number' },
    { id: 'order', title: '采购号', type: 'text', defaultValue: '未分配' },
    { id: 'state', title: '状态', type: 'text' },
  ], records: [{ id: 'existing', values: { part: '原有条目', order: '历史采购' } }], views: [{ id: 'v', title: '表格', type: 'grid' }] });
  doc.tables[0].fields.at(-1).buttonSettings.action = { type: 'sequence', steps: [
    { type: 'findRecords', tableId: 't', scope: { type: 'trigger' }, fieldIds: ['name'], onEmpty: 'continue' },
    { type: 'findRecords', tableId: 'log', scope: { type: 'all' }, fieldIds: ['text', 'amount'], onEmpty: 'continue' },
    { type: 'addRecord', tableId: 'detail', updates: [
      { fieldId: 'part', sourceFieldId: 'text', sourceStep: 3 }, { fieldId: 'amount', sourceFieldId: 'amount', sourceStep: 3 },
      { fieldId: 'order', sourceFieldId: 'name', sourceStep: 2 }, { fieldId: 'state', value: '待确认' },
    ] },
  ] };
  return doc;
}

test('bulk button Add aligns multi-row outputs in order and uses defaults for missing positions', () => {
  const session = createSmartEditorSession({ document: batchButtonFixture(), actor: '采购员' });
  session.stage('t', 'r1', 'name', '订单 42');
  assert.equal(session.runButton('t', 'r1', 'archive'), true);
  const rows = session.getDocument().tables[2].records.slice(1);
  assert.deepEqual(rows.map(row => row.values), [
    { part: '采购甲', amount: 1, order: '订单 42', state: '待确认' },
    { part: '采购乙', amount: 2, order: '未分配', state: '待确认' },
    { part: '采购丙', amount: 3, order: '未分配', state: '待确认' },
  ]);
  assert.equal(new Set(rows.map(row => row.id)).size, 3);
  assert.deepEqual(new Set(rows.map(row => row.createdBy)), new Set(['采购员']));
  assert.equal(new Set(rows.map(row => row.createdAt)).size, 1);
});

test('a follow-up Find and Modify can target all and only the rows emitted by bulk Add', () => {
  const doc = batchButtonFixture();
  doc.tables[0].fields.at(-1).buttonSettings.action.steps.push(
    { type: 'findRecords', tableId: 'detail', scope: { type: 'step', sourceStep: 4 }, fieldIds: ['part'], onEmpty: 'stop' },
    { type: 'updateRecord', tableId: 'detail', scope: { type: 'step', sourceStep: 5 }, updates: [
      { fieldId: 'order', sourceFieldId: 'name', sourceStep: 2 },
    ] },
  );
  const session = createSmartEditorSession({ document: doc });
  assert.equal(session.runButton('t', 'r1', 'archive'), true);
  assert.deepEqual(session.getDocument().tables[2].records.map(row => row.values.order), ['历史采购', '第一条', '第一条', '第一条']);
  assert.equal(session.undo(), true);
  assert.equal(session.getDocument().tables[2].records.length, 1);
});

test('a conflict in a later bulk Add row retains the entire document and input drafts', () => {
  const doc = batchButtonFixture();
  doc.tables[2].fields[0].unique = true;
  doc.tables[1].records[2].values.text = '采购甲';
  const session = createSmartEditorSession({ document: doc });
  const initial = session.getDocument();
  session.stage('t', 'r1', 'name', '待提交');
  assert.throws(() => session.runButton('t', 'r1', 'archive'), /重复|唯一/);
  assert.deepEqual(session.getDocument(), initial);
  assert.equal(session.pending()[0].raw, '待提交');
});

const richFixture = () => {
  const doc = fixture();
  doc.tables[0].fields.push({ id: 'note', title: '正文', type: 'richText' });
  first(doc).createdBy = '创建人';
  return applySmartDocumentOperations(doc, [updateFirst({ note: rich('原文'), n: 3 })], { actor: '原编辑', now: '2026-01-01T00:00:00Z' });
};

test('a rich-text cell acknowledgement isolates value and metadata from other fields', () => {
  const doc = richFixture();
  const before = readSmartRichTextCell(doc, noteAddress);
  assert.equal(readSmartRichTextCell(doc, { ...noteAddress, fieldId: 'n' }), null);
  assert.equal(readSmartRichTextCell(doc, { ...noteAddress, recordId: 'missing' }), null);
  assert.equal(readSmartRichTextCell(doc, { ...noteAddress, recordId: 'r2' }).value, null);
  assert.deepEqual(before, {
    value: rich('原文'), updatedAt: '2026-01-01T00:00:00Z', updatedBy: '原编辑',
    fieldUpdate: { updatedAt: '2026-01-01T00:00:00Z', updatedBy: '原编辑' },
  });
  const server = applySmartDocumentOperations(doc, [updateFirst({ note: null })], { now: '2026-01-02T00:00:00Z' });
  const after = readSmartRichTextCell(server, noteAddress);
  assert.equal(after.value, null);
  assert.equal(JSON.stringify(mergeSmartRichTextCell(doc, noteAddress, before, after)), JSON.stringify(server));
  const local = applySmartDocumentOperations(doc, [updateFirst({ name: '另一个本地字段' })], { actor: '本地编辑', now: '2026-01-03T00:00:00Z' });
  const merged = mergeSmartRichTextCell(local, noteAddress, before, after);
  assert.deepEqual(first(merged).values, { name: '另一个本地字段', n: 3, note: null });
  assert.equal(first(merged).updatedAt, '2026-01-03T00:00:00Z');
  assert.equal(first(merged).updatedBy, '本地编辑');
  assert.deepEqual(first(merged).fieldUpdates, [
    { fieldIds: ['n'], updatedAt: '2026-01-01T00:00:00Z', updatedBy: '原编辑' },
    { fieldIds: ['name'], updatedAt: '2026-01-03T00:00:00Z', updatedBy: '本地编辑' },
    { fieldIds: ['note'], updatedAt: '2026-01-02T00:00:00Z' },
  ]);
  assert.equal(mergeSmartRichTextCell(server, noteAddress, before, after), server);
  assert.equal(mergeSmartRichTextCell(doc, { ...noteAddress, fieldId: 'name' }, before, after), doc);
  assert.deepEqual(first(doc).values.note, rich('原文'));

  const imported = structuredClone(doc);
  delete first(imported).updatedAt;
  delete first(imported).updatedBy;
  delete first(imported).fieldUpdates;
  const savedImport = applySmartDocumentOperations(imported, [updateFirst({ note: rich('第一次修改') })]);
  assert.equal(JSON.stringify(mergeSmartRichTextCell(imported, noteAddress,
    readSmartRichTextCell(imported, noteAddress), readSmartRichTextCell(savedImport, noteAddress))), JSON.stringify(savedImport));
});

test('autosave acknowledgement preserves unrelated inputs, form drafts and both history directions', () => {
  const doc = richFixture();
  const changes = [];
  const state = createSmartEditorSession({ document: doc, actor: '本地编辑', onDocumentChange(previous, next) {
    changes.push([first(previous).values.note, first(next).values.note]);
  } });
  state.apply([updateFirst({ n: 8 })]);
  state.apply([updateFirst({ n: 9 })]);
  assert.equal(state.undo(), true);
  state.stage('t', 'r2', 'name', '尚未提交');
  state.setDraft('form:t', { name: '尚未提交的表单' });
  const before = state.getRichTextAutosaveTarget(noteAddress);
  assert.equal(before.updatedBy, '原编辑', 'the autosave target comes from the acknowledged baseline');
  const server = applySmartDocumentOperations(doc, [updateFirst({ note: rich('已自动保存') })], { actor: '服务器编辑', now: '2026-01-02T00:00:00Z' });
  const after = readSmartRichTextCell(server, noteAddress);
  changes.length = 0;
  assert.deepEqual(state.acknowledgeRichTextAutosave(noteAddress, before, after), { baselineUpdated: true, workingUpdated: true });
  assert.deepEqual(state.acknowledgeRichTextAutosave(noteAddress, before, after), { baselineUpdated: false, workingUpdated: false });
  assert.deepEqual(changes, [[before.value, after.value]]);
  assert.deepEqual(first(state.getDocument()).values, { name: '第一条', n: 8, note: rich('已自动保存') });
  assert.equal(first(state.getDocument()).updatedBy, '本地编辑');
  assert.equal(state.input('t', 'r2', 'name').raw, '尚未提交');
  assert.deepEqual(state.getDraft('form:t'), { name: '尚未提交的表单' });
  state.discardInputs();
  state.clearDraft('form:t');
  assert.equal(state.undo(), true);
  assert.deepEqual(state.getDocument(), server);
  assert.equal(state.isDirty(), false);
  for (const n of [8, 9]) {
    assert.equal(state.redo(), true);
    assert.deepEqual(first(state.getDocument()).values, { name: '第一条', n, note: rich('已自动保存') });
  }
});

test('autosave acknowledgement preserves a concurrent local update or removal of its destination', () => {
  const doc = richFixture();
  const server = applySmartDocumentOperations(doc, [updateFirst({ note: rich('服务器确认') })]);
  const after = readSmartRichTextCell(server, noteAddress);
  for (const operation of [updateFirst({ note: rich('并存的草稿') }), { type: 'record:remove', tableId: 't', recordId: 'r1' }]) {
    const state = createSmartEditorSession({ document: doc });
    const before = state.getRichTextAutosaveTarget(noteAddress);
    const local = state.apply([operation]);
    assert.equal(state.getRichTextAutosaveTarget(noteAddress), null);
    assert.deepEqual(state.acknowledgeRichTextAutosave(noteAddress, before, after), { baselineUpdated: true, workingUpdated: false });
    assert.deepEqual(state.getDocument(), local);
    assert.equal(state.isDirty(), true);
    assert.equal(state.undo(), true);
    assert.deepEqual(state.getDocument(), server);
    assert.equal(state.isDirty(), false);
  }
});

test('the local draft survives an autosave acknowledgement received after editing is revoked', () => {
  const doc = richFixture();
  const state = createSmartEditorSession({ document: doc });
  const before = state.getRichTextAutosaveTarget(noteAddress);
  state.stage('t', 'r1', 'note', JSON.stringify(rich('更晚的输入')));
  assert.equal(state.getRichTextAutosaveTarget(noteAddress), null);
  state.setEditable(false);
  const after = readSmartRichTextCell(applySmartDocumentOperations(doc, [updateFirst({ note: rich('已收到确认') })]), noteAddress);
  assert.deepEqual(state.acknowledgeRichTextAutosave(noteAddress, before, after), { baselineUpdated: true, workingUpdated: true });
  assert.deepEqual(first(state.getDocument()).values.note, rich('已收到确认'));
  assert.deepEqual(JSON.parse(state.input('t', 'r1', 'note').raw), rich('更晚的输入'));
  assert.match(state.getState().status, /只读/);
  assert.equal(state.isDirty(), true);
  assert.equal(state.getRichTextAutosaveTarget(noteAddress), null);
});

test('pending edits target stable record IDs and an invalid input survives save and permission revocation', async () => {
  let saves = 0;
  const state = createSmartEditorSession({ document: fixture(), onSave: async () => { saves++; } });
  state.stage('t', 'r2', 'name', '修改第二条');
  await state.flush();
  assert.equal(state.getDocument().tables[0].records[0].values.name, '第一条');
  assert.equal(state.getDocument().tables[0].records[1].values.name, '修改第二条');
  state.stage('t', 'r1', 'name', '');
  assert.equal(await state.save(), false);
  assert.equal(state.pending()[0].raw, '');
  state.setEditable(false);
  assert.equal(await state.save(), false);
  assert.equal(state.pending()[0].raw, '');
  assert.equal(state.isDirty(), true);
  assert.equal(saves, 0);
});

test('autosave commits only completed cells and preserves active drafts and failed writes', async () => {
  const writes = [];
  const state = createSmartEditorSession({
    document: fixture(),
    onSave: async document => {
      writes.push(document);
      if (writes.length === 1) throw Error('offline');
    },
  });
  state.stage('t', 'r1', 'name', '完成的输入');
  state.finishInput('t', 'r1', 'name');
  state.stage('t', 'r2', 'name', '还在输入');
  assert.equal(await state.save({ completedOnly:true }), false);
  assert.equal(state.pending()[0].raw, '还在输入');
  assert.equal(await state.save({ completedOnly:true }), true);
  assert.deepEqual(writes[1].tables[0].records.map(record => record.values.name), ['完成的输入','第二条']);
  state.finishInput('t', 'r2', 'name');
  assert.equal(await state.save({ completedOnly:true }), true);
  assert.deepEqual(writes[2].tables[0].records.map(record => record.values.name), ['完成的输入','还在输入']);
  state.undo();
  assert.equal(await state.save({ completedOnly:true }), true);
  assert.equal(writes[3].tables[0].records[1].values.name, '第二条');
});

test('interleaved edits validate final row values in first-seen record order and undo together', async () => {
  const doc = fixture();
  doc.tables[0].fields.push(
    { id: 'status', title: '状态', type: 'select', options: ['完成'] },
    { id: 'pick', title: '引用状态', type: 'select', choiceReference: {
      tableId: 't', fieldId: 'status', rules: [{ sourceFieldId: 'n', currentFieldId: 'n' }],
    } },
  );
  doc.tables.push({ ...fixture().tables[0], id: 'target' });
  const initial = applySmartDocumentOperations(doc, [{ type: 'field:add', tableId: 't', bidirectional: true, field: {
    id: 'relation', title: '关联', type: 'recordLink', recordLinkSettings: { tableId: 'target', multiple: true },
  } }]);
  const reverseId = initial.tables[0].fields.find(field => field.id === 'relation').recordLinkSettings.reciprocalFieldId;
  const state = createSmartEditorSession({ document: initial });
  state.stage('t', 'r1', 'name', '更新第一条');
  state.stage('t', 'r2', 'pick', '完成');
  state.stage('t', 'r1', 'status', '完成');
  state.stage('t', 'r2', 'n', '1');
  state.stage('t', 'r1', 'relation', ['r2']);
  await state.flush();
  const { tables } = state.getDocument();
  const [source, target] = tables[0].records;
  assert.equal(source.values.status, '完成');
  assert.equal(target.values.pick, '完成');
  assert.deepEqual(tables[1].records[1].values[reverseId], ['r1']);
  assert.equal(state.undo(), true);
  assert.deepEqual(state.getDocument(), initial);
});

test('failed persistence retains committed local draft and undo/redo; later save acknowledges only submitted snapshot', async () => {
  let fail = true, finish;
  const state = createSmartEditorSession({ document: fixture(), onSave: async () => { if (fail) throw Error('版本冲突'); await new Promise(resolve => { finish = resolve; }); } });
  state.stage('t', 'r2', 'n', '7');
  assert.equal(await state.save(), false);
  assert.equal(state.getDocument().tables[0].records[1].values.n, 7);
  assert.equal(state.isDirty(), true);
  assert.match(state.getState().error, /版本冲突/);
  state.undo();
  assert.equal(state.getDocument().tables[0].records[1].values.n, 2);
  state.redo();
  assert.equal(state.getDocument().tables[0].records[1].values.n, 7);
  fail = false;
  const saving = state.save();
  while (!finish) await new Promise(resolve => setTimeout(resolve, 0));
  state.stage('t', 'r1', 'name', '保存中的输入');
  finish();
  assert.equal(await saving, true);
  assert.equal(state.isDirty(), true);
  assert.equal(state.pending()[0].raw, '保存中的输入');
});

test('readonly view configuration stays local and cannot mutate a document', async () => {
  const state = createSmartEditorSession({ document: fixture(), editable: false });
  state.setViewOptions('t', 'v', { sorts: [{ fieldId: 'n', direction: 'desc' }] });
  assert.equal(state.viewOptions('t', 'v').sorts[0].fieldId, 'n');
  assert.deepEqual(state.getDocument().tables[0].views[0].options, {});
  assert.equal(state.isDirty(), false);
  assert.throws(() => state.apply([{ type: 'record:remove', tableId: 't', recordId: 'r1' }]), /只读/);
});

test('typed values reject malformed numeric/date/selection input without coercing to empty values', () => {
  assert.throws(() => parseSmartInput({ type: 'number', title: '数量' }, 'abc'), /数字/);
  assert.throws(() => parseSmartInput({ type: 'date', title: '日期' }, '2026-02-30'), /日期/);
  assert.throws(() => parseSmartInput({ type: 'select', title: '状态', options: ['完成'] }, '其它'), /选项/);
  assert.deepEqual(parseSmartInput({ type: 'multiSelect', title: '标签', options: ['甲', '乙'] }, '甲,乙'), ['甲', '乙']);
  assert.equal(parseSmartInput({ type: 'number' }, '0'), 0);
});

test('host save acknowledgement describes the actual draft destination', async () => {
  const state = createSmartEditorSession({ document: fixture(), savedStatus: '已写入首页草稿，保存首页后提交', onSave: async () => {} });
  state.stage('t', 'r1', 'n', '4');
  assert.equal(await state.save(), true);
  assert.equal(state.getState().status, '已写入首页草稿，保存首页后提交');
});

test('changing the actual session nickname changes the next record author without remounting', async () => {
  const state = createSmartEditorSession({ document: fixture(), actor: '旧昵称' });
  state.setActor('新昵称');
  state.stage('t', 'r1', 'name', '更新后的记录');
  await state.flush();
  assert.equal(state.getDocument().tables[0].records[0].updatedBy, '新昵称');
});

test('checkbox input accepts explicit true/false choices and rejects unknown pasted text', () => {
  const field = { type: 'checkbox', title: '已确认' };
  for (const raw of ['bad', '不确定', 'FALSE-ish', 2]) assert.throws(() => parseSmartInput(field, raw), /勾选/);
  for (const raw of [true, 1, '1', 'true', 'TRUE', '是']) assert.equal(parseSmartInput(field, raw), true);
  for (const raw of [false, 0, '0', 'false', 'FALSE', '否']) assert.equal(parseSmartInput(field, raw), false);
});

test('numeric input rejects separators instead of silently changing values and treats blank text as empty', () => {
  for (const type of ['number', 'currency', 'percent', 'progress']) {
    const field = { type, title: '数值字段' };
    for (const raw of ['1,,2', '12,34', '1,234']) assert.throws(() => parseSmartInput(field, raw), /数字/);
    assert.equal(parseSmartInput(field, '   '), null);
    assert.equal(parseSmartInput(field, '12.5'), 12.5);
  }
  assert.equal(parseSmartInput({ type: 'number' }, 1234), 1234);
});
