import test from 'node:test';
import assert from 'node:assert/strict';
import { createSmartDocument, normalizeSmartDocument, applySmartDocumentOperations as apply, coerceSmartValue, validateSmartRecord } from '../public/core/smart-document.js';
import { createSmartEditorSession } from '../public/smart-document-editor-state.js';

const tableId = 'table_1', fieldId = 'field_1';
const setField = patch => ({ type: 'field:update', tableId, fieldId, patch });
const add = (id, text) => ({ type: 'record:add', tableId, record: { id, values: { [fieldId]: text } } });
const update = (recordId, text) => ({ type: 'record:update', tableId, recordId, values: { [fieldId]: text } });

test('text and long text enforce a configurable character count on defaults and stored values', () => {
  for (const type of ['text', 'longText']) {
    const doc = apply(createSmartDocument(), [setField({ type, maxLength: 2, defaultValue: '文📚' }), add('a', '📚书')]);
    const field = doc.tables[0].fields[0];
    assert.equal(field.maxLength, 2);
    assert.equal(coerceSmartValue(field, '文📚'), '文📚');
    assert.throws(() => coerceSmartValue(field, '文📚书'), /2 个字/);
    assert.throws(() => apply(doc, [add('b', '文枢表')]), /2 个字/);
    assert.throws(() => apply(doc, [setField({ defaultValue: '文枢表' })]), /2 个字/);
    assert.match(validateSmartRecord(doc.tables[0], { [fieldId]: '文枢表' })[0].message, /2 个字/);
    const stored = structuredClone(doc);
    stored.tables[0].records[0].values[fieldId] = '超出限制';
    assert.throws(() => normalizeSmartDocument(stored), /2 个字/);
    assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(doc))), doc);
  }
});

test('clearing the text limit, changing type, and opening previously saved fields preserve IDs and values', () => {
  const old = apply(createSmartDocument(), [add('a', '1234')]);
  assert.equal('maxLength' in normalizeSmartDocument(old).tables[0].fields[0], false);
  assert.throws(() => apply(old, [setField({ maxLength: 2 })]), /2 个字/);
  for (const invalid of [0, -1, 0.5, 32768, '5']) assert.throws(() => apply(old, [setField({ maxLength: invalid })]), /整数/);
  const limited = apply(old, [setField({ maxLength: 4 })]);
  const cleared = apply(limited, [setField({ maxLength: null }), update('a', '12345')]);
  assert.equal('maxLength' in cleared.tables[0].fields[0], false);
  const changed = apply(limited, [setField({ type: 'number' })]);
  assert.equal(changed.tables[0].fields[0].id, fieldId);
  assert.equal('maxLength' in changed.tables[0].fields[0], false);
  assert.equal(changed.tables[0].records[0].values[fieldId], 1234);
  assert.throws(() => apply(changed, [setField({ maxLength: 3 })]), /文本/);
});

test('exact, minimum, and inclusive text-length limits validate Unicode text in saved records and defaults', () => {
  const cases = [
    [{ kind: 'equal', length: 2 }, ['文📚'], ['文', '文📚书'], /等于 2 个字/],
    [{ kind: 'minimum', min: 2 }, ['文📚', '文📚书'], ['文'], /最少输入 2 个字/],
    [{ kind: 'between', min: 2, max: 3 }, ['文📚', '文📚书'], ['文', '文📚书表'], /2 至 3 个字/],
    [{ kind: 'between', min: 2, max: 2 }, ['文📚'], ['文', '文📚书'], /2 至 2 个字/],
  ];
  for (const [textLengthLimit, valid, invalid, message] of cases) {
    const doc = apply(createSmartDocument(), [setField({ textLengthLimit, defaultValue: valid[0] }), add('a', valid[0])]);
    const field = doc.tables[0].fields[0];
    assert.deepEqual(field.textLengthLimit, textLengthLimit);
    assert.equal(coerceSmartValue(field, ''), null);
    for (const value of valid) assert.equal(coerceSmartValue(field, value), value);
    for (const value of invalid) {
      assert.throws(() => apply(doc, [add('b', value)]), message);
      assert.throws(() => apply(doc, [update('a', value)]), message);
      assert.throws(() => apply(doc, [setField({ defaultValue: value })]), message);
      const stored = structuredClone(doc);
      stored.tables[0].records[0].values[fieldId] = value;
      assert.throws(() => normalizeSmartDocument(stored), message);
    }
    assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(doc))), doc);
  }
});

test('text-length limits reject invalid bounds and incompatible updates without altering records', () => {
  const original = apply(createSmartDocument(), [add('a', '12')]);
  const snapshot = structuredClone(original);
  for (const textLengthLimit of [
    { kind: 'equal' }, { kind: 'equal', length: 0 }, { kind: 'minimum', min: 2.5 },
    { kind: 'between', min: 3, max: 2 }, { kind: 'between', min: 1, max: 32768 },
  ]) assert.throws(() => apply(original, [setField({ textLengthLimit })]), /整数|下限/);
  assert.throws(() => apply(original, [setField({ textLengthLimit: { kind: 'minimum', min: 3 } })]), /最少输入 3 个字/);
  const limited = apply(original, [setField({ textLengthLimit: { kind: 'minimum', min: 2 } })]);
  const capped = apply(limited, [setField({ maxLength: 3 })]);
  assert.equal(capped.tables[0].fields[0].maxLength, 3);
  assert.equal(capped.tables[0].fields[0].textLengthLimit, undefined);
  const changed = apply(limited, [setField({ type: 'number' })]);
  assert.equal(changed.tables[0].fields[0].textLengthLimit, undefined);
  assert.equal(changed.tables[0].records[0].values[fieldId], 12);
  assert.deepEqual(original, snapshot);
});

test('overlong and duplicate values reject a whole edit batch and preserve pending input', async () => {
  const original = apply(createSmartDocument(), [setField({ unique: true, maxLength: 3 }), add('a', '甲'), add('b', '乙')]);
  const snapshot = structuredClone(original);
  for (const invalid of ['文枢工作表', '丙']) {
    assert.throws(() => apply(original, [update('a', '丙'), update('b', invalid)]), /3 个字|重复/);
    assert.deepEqual(original, snapshot);
    const session = createSmartEditorSession({ document: original });
    session.stage(tableId, 'a', fieldId, '丙');
    session.stage(tableId, 'b', fieldId, invalid);
    await assert.rejects(session.flush(), /3 个字|重复/);
    assert.deepEqual(session.getDocument(), snapshot);
    assert.equal(session.pending()[1].raw, invalid);
  }
});

test('turning on unique values names the conflicting column and keeps populated records intact', () => {
  const doc = apply(createSmartDocument(), [add('a', '重复项'), add('b', '重复项')]);
  assert.throws(() => apply(doc, [setField({ unique: true })]), /名称.*重复/);
  assert.deepEqual(doc.tables[0].records.map(record => record.values[fieldId]), ['重复项', '重复项']);
});
