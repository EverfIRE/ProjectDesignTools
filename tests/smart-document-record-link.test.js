import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations, createSmartDocument, normalizeSmartDocument } from '../public/core/smart-document.js';
import { parseSmartInput } from '../public/smart-document-editor-state.js';
import { renderSmartBody } from '../public/smart-document-render.js';
import { projectSmartRecordLinkFilter } from '../public/core/smart-document-query.js';

function fixture() {
  const doc = createSmartDocument();
  const table = doc.tables[0];
  table.fields = [{ id: 'title', title: '项目', type: 'text' }, { id: 'link', title: '前置任务', type: 'recordLink', defaultValue: ['second'] }];
  table.records = [
    { id: 'first', values: { title: '当前任务', link: ['third','second'] } },
    { id: 'second', values: { title: '任务 <2>' } },
    { id: 'third', values: { title: '任务 3' } },
  ];
  return doc;
}

test('record link edits retain ordered native IDs and reject dangling or duplicate references', () => {
  const doc = normalizeSmartDocument(fixture());
  const tableId = doc.activeTableId;
  assert.deepEqual(parseSmartInput(doc.tables[0].fields[1], 'third，second'), ['third','second']);
  const edit = { type: 'field:update', tableId, fieldId: 'link', patch: { title: '依赖任务' } };
  assert.deepEqual(applySmartDocumentOperations(doc, [edit]).tables[0].records[0].values.link, ['third','second']);
  for (const value of [['missing'], ['second','second'], 'second']) {
    assert.throws(() => applySmartDocumentOperations(doc, [{ type: 'record:update', tableId, recordId: 'first', values: { link: value } }]));
  }
  assert.deepEqual(doc.tables[0].records[0].values.link, ['third','second']);
});

test('deleting and duplicating records keeps same-table links and defaults consistent', () => {
  const doc = normalizeSmartDocument(fixture());
  const tableId = doc.activeTableId;
  const copied = applySmartDocumentOperations(doc, [{ type: 'table:duplicate', tableId }]).tables[1];
  assert.deepEqual(copied.records[0].values.link, [copied.records[2].id, copied.records[1].id]);
  assert.deepEqual(copied.fields[1].defaultValue, [copied.records[1].id]);
  const deleted = applySmartDocumentOperations(doc, [{ type: 'record:remove', tableId, recordId: 'second' }]).tables[0];
  assert.deepEqual(deleted.records[0].values.link, ['third']);
  assert.equal(deleted.fields[1].defaultValue, null);
});

test('manual link candidates match empty and nonempty source fields without a right operand', () => {
  for (const [operator, expected] of [['empty', ['empty']], ['notEmpty', ['first', 'second', 'third']]]) {
    const input = fixture();
    const table = input.tables[0];
    table.records.push({ id: 'empty', values: {} });
    table.fields[1].recordLinkSettings = { tableId: table.id, multiple: true,
      filter: { mode:'all', rules:[{ targetFieldId:'title', operator }] },
    };
    const doc = normalizeSmartDocument(input);
    const field = doc.tables[0].fields[1];
    assert.deepEqual(field.recordLinkSettings.filter.rules, [{ targetFieldId:'title', operator }]);
    assert.deepEqual([...projectSmartRecordLinkFilter(doc, table.id, field).matchingIds], expected);
  }
});

test('manual text conditions support specified values, blanks, and the full text comparisons', () => {
  for (const [operator, value, expected] of [
    ['in', ['任务 3', ''], ['third', 'empty']],
    ['notContains', '任务', []],
    ['notContains', '<2>', ['first', 'third']],
    ['startsWith', '任务', ['second', 'third']],
    ['endsWith', '任务', ['first']],
  ]) {
    const input = fixture();
    const table = input.tables[0];
    table.records.push({ id: 'empty', values: {} });
    const rule = { targetFieldId: 'title', operator, value };
    table.fields[1].recordLinkSettings = { tableId: table.id, multiple: true, filter: { mode: 'all', rules: [rule] } };
    const doc = normalizeSmartDocument(input);
    const field = doc.tables[0].fields[1];
    assert.deepEqual(field.recordLinkSettings.filter.rules, [rule]);
    assert.deepEqual([...projectSmartRecordLinkFilter(doc, table.id, field).matchingIds], expected, operator);
  }
});

test('editable and read-only grids render escaped destination labels and actionable record IDs', () => {
  const doc = fixture();
  for (const editable of [true, false]) {
    const result = renderSmartBody(doc, { editable });
    assert.ok(result.html.includes('data-record-id="second">任务 &lt;2&gt;</button>'));
    assert.ok(result.html.indexOf('data-record-id="third">任务 3</button>') < result.html.indexOf('data-record-id="second">任务 &lt;2&gt;</button>'));
    const previews = result.html.match(/<button[^>]*data-action="record-link-preview"[^>]*>/g);
    assert.equal(previews?.length, 1);
    assert.match(previews[0], /data-record-id="first" data-field-id="link"/);
    assert.doesNotMatch(previews[0], /data-write/);
    assert.equal(result.html.includes('data-action="record-link-pick"'), editable);
  }
});

test('a new form can preview linked draft records without a saved owner record', () => {
  const doc = fixture();
  doc.tables[0].views.push({ id: 'form', title: '登记', type: 'form', options: {} });
  const { html } = renderSmartBody(doc, { viewId: 'form', editable: true, formValues: { link: 'third' } });
  assert.match(html, /data-action="record-link-preview"[^>]*data-record-table-id="[^"]+" data-record-id="" data-field-id="link"/);
  assert.match(html, /data-action="record-detail"[^>]*data-record-id="third"/);
});
