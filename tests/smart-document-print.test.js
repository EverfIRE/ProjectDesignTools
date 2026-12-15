import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations as apply, normalizeSmartDocument, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { createSmartEditorSession } from '../public/smart-document-editor-state.js';

const template = () => ({
  id: 'delivery', title: '发货单', heading: '发货清单',
  fields: [{ fieldId: 'title', label: '货品' }, { fieldId: 'quantity' }],
  orientation: 'landscape', margins: { top: 0, right: 15.5, bottom: 16, left: 50 },
});
const settings = () => ({
  label: '打印', color: 'blue', successMessage: '', action: { type: 'printRecord', templateId: 'delivery' },
});
const table = () => ({
  id: 'orders', title: '订单', fields: [
    { id: 'title', title: '名称', type: 'text' },
    { id: 'quantity', title: '数量', type: 'number' },
    { id: 'print', title: '打印单据', type: 'button', buttonSettings: settings() },
  ], records: [{ id: 'first', values: { title: '甲', quantity: 2 } }], views: [{ id: 'grid', title: '表格', type: 'grid' }],
  printTemplates: [template()],
});
const fixture = () => ({ version: 1, activeTableId: 'orders', tables: [table()] });

test('table-local print templates preserve format and bind to the duplicated table', () => {
  const document = normalizeSmartDocument(fixture());
  assert.deepEqual(document.tables[0].printTemplates, [template()]);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(document))), document);
  const updated = { ...template(), title: '改版单据' };
  const duplicated = apply(document, [{ type: 'table:duplicate', tableId: 'orders' }]);
  const [original, copy] = duplicated.tables;
  assert.notEqual(copy.id, original.id);
  assert.deepEqual(copy.fields.find(field => field.id === 'print').buttonSettings.action, settings().action);
  const modified = apply(duplicated, [{ type: 'table:update', tableId: copy.id, patch: { printTemplates: [updated] } }]);
  assert.equal(modified.tables[0].printTemplates[0].title, '发货单');
  assert.equal(modified.tables[1].printTemplates[0].title, '改版单据');
});

test('field and template removal repair print references within an undoable table operation', () => {
  const document = normalizeSmartDocument(fixture());
  const session = createSmartEditorSession({ document });
  session.apply([{ type: 'field:remove', tableId: 'orders', fieldId: 'quantity' }]);
  assert.deepEqual(session.getDocument().tables[0].printTemplates[0].fields, [{ fieldId: 'title', label: '货品' }]);
  session.apply([{ type: 'field:remove', tableId: 'orders', fieldId: 'title' }]);
  assert.deepEqual(session.getDocument().tables[0].printTemplates[0].fields, []);
  session.apply([{ type: 'table:update', tableId: 'orders', patch: { printTemplates: [] } }]);
  assert.equal(session.getDocument().tables[0].fields.find(field => field.id === 'print').buttonSettings.action, null);
  assert.equal(session.undo(), true);
  assert.deepEqual(session.getDocument().tables[0].fields.find(field => field.id === 'print').buttonSettings.action, settings().action);
});

test('print template validation rejects unsafe configuration and out-of-table bindings', () => {
  for (const [modify, error] of [
    [t => { t.printTemplates[0].margins.top = 50.81; }, /页边距/],
    [t => { t.printTemplates[0].paperSize = 'A5'; }, /文字模板纸型/],
    [t => { t.printTemplates[0].fields[0].fieldId = 'missing'; }, /打印模板字段不存在/],
    [t => { t.printTemplates[0].fields.push({ fieldId: 'title' }); }, /不能重复/],
    [t => { t.printTemplates[0].markup = '<img>'; }, /不支持的字段 markup/],
    [t => { t.printTemplates.push(template()); }, /不能重复/],
  ]) {
    const document = fixture();
    modify(document.tables[0]);
    assert.throws(() => normalizeSmartDocument(document), error);
  }
  const foreign = fixture();
  foreign.tables.push({ ...table(), id: 'other' });
  foreign.tables[0].printTemplates = [];
  assert.throws(() => normalizeSmartDocument(foreign), /打印模板不存在/);
});

test('print button config is standalone and is unavailable to the mutation executor', () => {
  const document = fixture();
  const button = document.tables[0].fields[2].buttonSettings;
  const print = settings().action;
  const update = { type: 'updateRecord', fieldId: 'quantity', value: 2 };
  for (const steps of [[print, update], [update, print]]) {
    button.action = { type: 'sequence', steps };
    assert.throws(() => normalizeSmartDocument(document), /打印记录.*单独/);
  }
  button.action = { type: 'branch', branches: [{ title: '分支', conditions: [{ fieldId: 'quantity', operator: 'eq', value: 2 }], steps: [print] }] };
  assert.throws(() => normalizeSmartDocument(document), /打印记录.*单独/);
  button.action = print;
  button.successMessage = '完成';
  assert.throws(() => normalizeSmartDocument(document), /打印记录.*成功提示/);
  button.successMessage = '';
  button.conditions = [{ fieldId: 'quantity', operator: 'eq', value: 2 }];
  assert.throws(() => normalizeSmartDocument(document), /打印记录.*条件/);
  delete button.conditions;
  const session = createSmartEditorSession({ document });
  assert.throws(() => session.runButton('orders', 'first', 'print'), /打印.*预览/);
  assert.deepEqual(session.getDocument(), normalizeSmartDocument(document));
});

test('public schema exposes templates and limits Print to a standalone action', () => {
  const properties = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties;
  const templates = properties.printTemplates;
  assert.equal(templates.maxItems, 32);
  assert.deepEqual(templates.items.required, ['id', 'title', 'fields', 'orientation', 'margins']);
  assert.equal(templates.items.properties.margins.properties.top.maximum, 50.8);
  assert.deepEqual(templates.items.properties.paperSize.enum, ['A4', 'A3', 'A5', 'B4', 'B5']);
  assert.deepEqual(templates.items.dependentRequired.paperSize, ['textLayout']);
  const layout = templates.items.properties.layout;
  assert.deepEqual(layout.required, ['columnWidths', 'rowHeights', 'cells']);
  assert.equal(layout.properties.columnWidths.maxItems, 20);
  assert.equal(layout.properties.rowHeights.maxItems, 50);
  assert.equal(layout.properties.autoRowHeight.type, 'boolean');
  assert.equal(layout.properties.autoRowHeight.default, true);
  assert.deepEqual(layout.properties.cells.items.required, ['row', 'column', 'text']);
  assert.equal(layout.properties.cells.items.additionalProperties, false);
  assert.equal(layout.properties.cells.items.properties.style.additionalProperties, false);
  assert.deepEqual(layout.properties.detailMode.enum, ['fixed', 'dynamic']);
  assert.deepEqual(layout.properties.detailRows.items.required, ['row', 'lastRow', 'linkFieldId']);
  assert.equal(layout.properties.cells.items.properties.detail.oneOf.length, 2);
  assert.deepEqual(templates.items.properties.recordPagination.enum, ['newPage', 'continuous']);
  assert.equal(templates.items.properties.horizontalCenter.type, 'boolean');
  const actions = properties.fields.items.properties.buttonSettings.properties.action.anyOf;
  const find = (leaves, type) => leaves.find(action => action.properties?.type.const === type);
  assert.deepEqual(find(actions, 'printRecord').required, ['type', 'templateId']);
  const sequence = find(actions, 'sequence').properties.steps;
  const branch = find(actions, 'branch').properties.branches.items.properties.steps;
  assert.equal(find(sequence.prefixItems[0].anyOf, 'printRecord'), undefined);
  assert.equal(find(sequence.items.anyOf, 'printRecord'), undefined);
  assert.equal(find(branch.items.anyOf, 'printRecord'), undefined);
});

function relatedFixture(target = 'lines') {
  const document = fixture();
  const [orders] = document.tables;
  orders.fields.push({ id: 'related', title: '明细', type: 'recordLink', recordLinkSettings: { tableId: target, multiple: true } });
  orders.printTemplates[0].detail = { linkFieldId: 'related', title: '商品明细', fields: [{ fieldId: 'title', label: '商品' }, { fieldId: 'quantity' }] };
  for (const id of ['lines', 'replacement']) document.tables.push({
    id, title: id, fields: [{ id: 'title', title: '名称', type: 'text' }, { id: 'quantity', title: '数量', type: 'number' }],
    records: [], views: [{ id: 'grid', title: '表格', type: 'grid' }],
  });
  return document;
}

test('print detail keeps stable columns through save, copy and target-field removal', () => {
  const expected = relatedFixture().tables[0].printTemplates[0].detail;
  const document = normalizeSmartDocument(relatedFixture());
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(document))).tables[0].printTemplates[0].detail, expected);
  const duplicate = apply(document, [{ type: 'table:duplicate', tableId: 'orders' }]);
  assert.deepEqual(duplicate.tables.find(table => table.id === duplicate.activeTableId).printTemplates[0].detail, expected);
  const trimmed = apply(duplicate, [{ type: 'field:remove', tableId: 'lines', fieldId: 'quantity' }]);
  for (const table of trimmed.tables.filter(table => table.printTemplates)) {
    assert.deepEqual(table.printTemplates[0].detail.fields, [{ fieldId: 'title', label: '商品' }]);
    assert.deepEqual(table.printTemplates[0].fields, template().fields);
  }
  const self = apply(relatedFixture('orders'), [{ type: 'table:duplicate', tableId: 'orders' }]);
  const selfCopy = self.tables.find(table => table.id === self.activeTableId);
  assert.equal(selfCopy.fields.find(field => field.id === 'related').recordLinkSettings.tableId, selfCopy.id);
  assert.deepEqual(selfCopy.printTemplates[0].detail, expected);
});

test('changing or removing the print detail relationship clears the detail without unbinding the button', () => {
  const document = normalizeSmartDocument(relatedFixture());
  for (const operation of [
    { type: 'field:update', tableId: 'orders', fieldId: 'related', patch: { recordLinkSettings: { tableId: 'replacement', multiple: true } } },
    { type: 'field:remove', tableId: 'orders', fieldId: 'related' },
    { type: 'table:remove', tableId: 'lines' },
  ]) {
    const edited = apply(document, [operation]);
    assert.equal(edited.tables[0].printTemplates[0].detail, undefined);
    assert.deepEqual(edited.tables[0].fields.find(field => field.id === 'print').buttonSettings.action, settings().action);
  }
});

test('detaching a reciprocal link clears a detail template on its previous target table', () => {
  const document = apply(relatedFixture(), [{ type: 'field:update', tableId: 'orders', fieldId: 'related', patch: {}, bidirectional: true }]);
  const reciprocal = document.tables[0].fields.find(field => field.id === 'related').recordLinkSettings.reciprocalFieldId;
  const reverse = { ...template(), detail: { linkFieldId: reciprocal, fields: [{ fieldId: 'title' }] } };
  const together = apply(document, [{ type: 'table:update', tableId: 'lines', patch: { printTemplates: [reverse] } }]);
  const separated = apply(together, [{ type: 'field:update', tableId: 'orders', fieldId: 'related', patch: {}, bidirectional: false }]);
  assert.equal(separated.tables[1].printTemplates[0].detail, undefined);
  assert.equal(separated.tables[0].printTemplates[0].detail.linkFieldId, 'related');
});

test('print detail rejects external or nonrelation sources and invalid target fields', () => {
  for (const [modify, error] of [
    [table => { table.printTemplates[0].detail.linkFieldId = 'title'; }, /打印明细的关联字段/],
    [table => { table.fields.at(-1).recordLinkSettings.sourceResourceId = 'other_document'; }, /打印明细的关联字段/],
    [table => { table.printTemplates[0].detail.fields[0].fieldId = 'related'; }, /打印明细字段不存在/],
    [table => { table.printTemplates[0].detail.fields.push({ fieldId: 'quantity' }); }, /不能重复/],
  ]) {
    const document = relatedFixture();
    modify(document.tables[0]);
    assert.throws(() => normalizeSmartDocument(document), error);
  }
  const detail = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.printTemplates.items.properties.detail;
  assert.deepEqual(detail.required, ['linkFieldId', 'fields']);
  assert.equal(detail.additionalProperties, false);
});

function gridTemplate() {
  return {
    ...template(), fields: [],
    layout: { columnWidths: [100, 140], rowHeights: [32, 32, 32], cells: [
      { row: 0, column: 0, columnSpan: 2, text: '出库单\n第 1 联', style: {
        bold: true, italic: true, underline: true, strike: false, wrap: true,
        align: 'center', vertical: 'middle', color: '#112233', fontSize: 16, fontFamily: 'Microsoft YaHei',
      } },
      { row: 1, column: 0, fieldId: 'quantity', text: '数量', style: { background: '#FFEECC', border: false } },
      { row: 1, column: 1, fieldId: 'quantity', text: '' },
      { row: 2, column: 0, pageNumber: true, text: '' },
    ] },
  };
}

test('print grid keeps cell positions, styles, spans and stable field bindings through save and table copy', () => {
  const document = normalizeSmartDocument(fixture());
  const operation = { type: 'table:update', tableId: 'orders', patch: { printTemplates: [gridTemplate()] } };
  const updated = apply(document, [operation]);
  const roundTrip = normalizeSmartDocument(JSON.parse(JSON.stringify(updated)));
  assert.deepEqual(roundTrip.tables[0].printTemplates[0], gridTemplate());
  const duplicated = apply(roundTrip, [{ type: 'table:duplicate', tableId: 'orders' }]);
  const [original, copy] = duplicated.tables;
  assert.notEqual(original.id, copy.id);
  assert.deepEqual(copy.fields.find(field => field.id === 'print').buttonSettings.action, settings().action);
  assert.deepEqual(copy.printTemplates[0], gridTemplate());
});

test('deleting a bound field leaves the print grid cell text and style and can be undone', () => {
  const document = fixture();
  document.tables[0].printTemplates = [gridTemplate()];
  const session = createSmartEditorSession({ document });
  session.apply([{ type: 'field:remove', tableId: 'orders', fieldId: 'quantity' }]);
  const [title, label, value] = session.getDocument().tables[0].printTemplates[0].layout.cells;
  assert.equal(title.columnSpan, 2);
  assert.deepEqual(label, { row: 1, column: 0, text: '数量', style: { background: '#FFEECC', border: false } });
  assert.deepEqual(value, { row: 1, column: 1, text: '' });
  assert.equal(session.undo(), true);
  assert.deepEqual(session.getDocument().tables[0].printTemplates[0], gridTemplate());
});

test('print grid rejects out-of-bounds cells, overlapping ranges and invalid field bindings or formatting', () => {
  for (const [move, error] of [
    [layout => { layout.columnWidths = []; }, /columnWidths/],
    [layout => { layout.columnWidths[0] = 1; }, /columnWidths\[0\]/],
    [layout => { layout.rowHeights[0] = 32.5; }, /rowHeights\[0\]/],
    [layout => { layout.cells[1].row = 3; }, /cells\[1\]\.row/],
    [layout => { layout.cells[1].rowSpan = 3; }, /cells\[1\]\.rowSpan/],
    [layout => { layout.cells[2].column = 0; }, /不能重叠/],
    [layout => { layout.cells.reverse().at(-1).rowSpan = 2; }, /不能重叠/],
    [layout => { layout.cells[1].fieldId = 'missing'; }, /打印模板字段不存在/],
    [layout => { layout.cells[1].pageNumber = true; }, /pageNumber/],
    [layout => { layout.cells[3].pageNumber = 'true'; }, /pageNumber/],
    [layout => { layout.cells[0].style.align = 'stretch'; }, /style\.align/],
    [layout => { layout.cells[0].style.color = '#fff;'; }, /style\.color/],
    [layout => { layout.cells[0].style.fontFamily = 'inherit'; }, /style\.fontFamily/],
    [layout => { layout.cells[0].style.fontSize = 73; }, /style\.fontSize/],
    [layout => { layout.cells[1].style.border = 'false'; }, /style\.border/],
  ]) {
    const document = fixture();
    const grid = gridTemplate();
    move(grid.layout);
    document.tables[0].printTemplates = [grid];
    assert.throws(() => normalizeSmartDocument(document), error);
  }
});

test('worksheet print row-height settings round-trip and reject non-boolean values', () => {
  const document = fixture();
  const grid = gridTemplate();
  document.tables[0].printTemplates = [grid];
  assert.equal(normalizeSmartDocument(document).tables[0].printTemplates[0].layout.autoRowHeight, undefined);
  for (const autoRowHeight of [false, true]) {
    grid.layout.autoRowHeight = autoRowHeight;
    const saved = normalizeSmartDocument(document);
    const restored = normalizeSmartDocument(JSON.parse(JSON.stringify(saved)));
    assert.equal(restored.tables[0].printTemplates[0].layout.autoRowHeight, autoRowHeight);
  }
  grid.layout.autoRowHeight = 'false';
  assert.throws(() => normalizeSmartDocument(document), /layout\.autoRowHeight/);
});

function inlineDetailFixture(target = 'lines') {
  const document = relatedFixture(target);
  const [orders] = document.tables;
  Object.assign(orders.printTemplates[0], {
    horizontalCenter: true, recordPagination: 'continuous',
    layout: {
      columnWidths: [100, 140, 140], rowHeights: [32, 30, 33, 34, 32, 32],
      detailMode: 'dynamic', detailRows: [{ row: 1, lastRow: 3, linkFieldId: 'related' }],
      cells: [
        { row: 0, column: 0, columnSpan: 3, text: '货物明细' },
        { row: 1, column: 0, text: '', detail: { ordinal: true }, style: { border: true } },
        { row: 1, column: 1, columnSpan: 2, text: '数量', detail: { fieldId: 'quantity' }, style: { bold: true } },
        { row: 2, column: 1, columnSpan: 2, text: '', style: { border: true } },
        { row: 4, column: 0, text: '经手人' },
        { row: 5, column: 0, text: '', pageNumber: true },
      ],
    },
  });
  return document;
}

test('inline detail settings survive table update, JSON round trip and self-table duplication', () => {
  const raw = inlineDetailFixture('orders');
  const expected = raw.tables[0].printTemplates[0];
  const document = normalizeSmartDocument(relatedFixture('orders'));
  const updated = apply(document, [{ type: 'table:update', tableId: 'orders', patch: { printTemplates: [expected] } }]);
  const committed = normalizeSmartDocument(JSON.parse(JSON.stringify(updated)));
  assert.deepEqual(committed.tables[0].printTemplates[0], expected);
  const duplicated = apply(committed, [{ type: 'table:duplicate', tableId: 'orders' }]);
  const copy = duplicated.tables.find(table => table.id === duplicated.activeTableId);
  assert.equal(copy.fields.find(field => field.id === 'related').recordLinkSettings.tableId, copy.id);
  assert.deepEqual(copy.printTemplates[0], expected);
  assert.deepEqual(copy.fields.find(field => field.id === 'print').buttonSettings.action, settings().action);
});

test('inline detail cleanup distinguishes target fields from identically named owner fields and can be undone', () => {
  const raw = inlineDetailFixture();
  const session = createSmartEditorSession({ document: raw });
  session.apply([{ type: 'field:remove', tableId: 'orders', fieldId: 'quantity' }]);
  const getTemplate = () => session.getDocument().tables[0].printTemplates[0];
  assert.deepEqual(getTemplate().layout, raw.tables[0].printTemplates[0].layout);
  session.apply([{ type: 'field:remove', tableId: 'lines', fieldId: 'quantity' }]);
  const edited = getTemplate();
  assert.deepEqual(edited.layout.detailRows, [{ row: 1, lastRow: 3, linkFieldId: 'related' }]);
  assert.deepEqual(edited.layout.cells[1].detail, { ordinal: true });
  assert.deepEqual(edited.layout.cells[2], { row: 1, column: 1, columnSpan: 2, text: '数量', style: { bold: true } });
  assert.deepEqual(edited.detail.fields, [{ fieldId: 'title', label: '商品' }]);
  assert.equal(session.undo(), true);
  assert.deepEqual(getTemplate().layout, raw.tables[0].printTemplates[0].layout);
});

test('inline detail cleanup preserves layout when an association is removed or repointed to colliding target IDs', () => {
  const before = normalizeSmartDocument(inlineDetailFixture());
  const original = before.tables[0].printTemplates[0];
  const { detailRows, ...layout } = original.layout;
  const expected = { ...layout, cells: layout.cells.map(({ detail, ...cell }) => cell) };
  for (const operation of [
    { type: 'field:update', tableId: 'orders', fieldId: 'related', patch: { recordLinkSettings: { tableId: 'replacement', multiple: true } } },
    { type: 'field:remove', tableId: 'orders', fieldId: 'related' },
    { type: 'table:remove', tableId: 'lines' },
  ]) {
    const edited = apply(before, [operation]);
    assert.deepEqual(edited.tables[0].printTemplates[0].layout, expected);
    assert.equal(edited.tables[0].printTemplates[0].detail, undefined);
    assert.deepEqual(edited.tables[0].fields.find(field => field.id === 'print').buttonSettings.action, settings().action);
  }
});

test('removing the last binding from one inline group leaves a different group with the same target field ID', () => {
  const before = inlineDetailFixture();
  const [orders] = before.tables;
  orders.fields.push({ id: 'secondLink', title: '第二批', type: 'recordLink', recordLinkSettings: { tableId: 'replacement', multiple: true } });
  const { layout } = orders.printTemplates[0];
  layout.detailRows.push({ row: 4, lastRow: 4, linkFieldId: 'secondLink' });
  layout.cells = layout.cells.filter(cell => !cell.detail?.ordinal);
  layout.cells.push({ row: 4, column: 1, text: '', detail: { fieldId: 'quantity' } });
  const edited = apply(before, [{ type: 'field:remove', tableId: 'lines', fieldId: 'quantity' }]);
  const result = edited.tables[0].printTemplates[0].layout;
  assert.deepEqual(result.detailRows, [{ row: 4, lastRow: 4, linkFieldId: 'secondLink' }]);
  assert.deepEqual(result.cells.filter(cell => cell.detail), [{ row: 4, column: 1, text: '', detail: { fieldId: 'quantity' } }]);
  assert.deepEqual(result.rowHeights, layout.rowHeights);
});

test('inline detail validation rejects ambiguous row bands, misplaced bindings and unrelated data sources', () => {
  for (const [modify, error] of [
    [layout => { layout.detailMode = 'all'; }, /detailMode/],
    [layout => { layout.detailRows[0].lastRow = 6; }, /lastRow/],
    [layout => { layout.detailRows.push({ row: 3, lastRow: 4, linkFieldId: 'related' }); }, /明细区域不能重叠/],
    [layout => { layout.detailRows[0].linkFieldId = 'missing'; }, /明细的关联字段/],
    [layout => { layout.detailRows[0].linkFieldId = 'title'; }, /明细的关联字段/],
    [layout => { layout.cells[1].row = 3; }, /detail/],
    [layout => { layout.cells[1].detail.ordinal = false; }, /detail/],
    [layout => { layout.cells[1].detail.fieldId = 'title'; }, /detail/],
    [layout => { layout.cells[1].fieldId = 'title'; }, /detail/],
    [layout => { layout.cells[1].pageNumber = true; }, /detail/],
    [layout => { layout.cells[2].detail.fieldId = 'related'; }, /明细字段不存在/],
    [layout => { layout.cells[2].rowSpan = 2; }, /明细绑定.*纵向合并/],
    [layout => { layout.cells[0].rowSpan = 2; }, /打印单元格或合并区域不能重叠/],
    [layout => { layout.cells[3].text = '占用'; }, /明细预留行/],
    [layout => { layout.cells[3].fieldId = 'title'; }, /明细预留行/],
    [layout => {
      layout.columnWidths.push(90);
      layout.cells.push({ row: 2, column: 3, rowSpan: 1, text: '说明' });
    }, /明细预留行/],
    [layout => { layout.cells[3].column = 0; }, /明细预留行的横向合并/],
  ]) {
    const document = inlineDetailFixture();
    modify(document.tables[0].printTemplates[0].layout);
    assert.throws(() => normalizeSmartDocument(document), error);
  }
});

test('fixed and dynamic print detail bands preserve side merges entering, inside and leaving the band', () => {
  for (const mode of ['fixed', 'dynamic']) {
    const document = inlineDetailFixture();
    const { layout } = document.tables[0].printTemplates[0];
    layout.detailMode = mode;
    layout.columnWidths.push(90, 80, 75, 80);
    layout.rowHeights.push(32);
    layout.detailRows.push({ row: 4, lastRow: 5, linkFieldId: 'related' });
    layout.cells.find(cell => cell.pageNumber).row = 6;
    layout.cells.push(
      { row: 0, column: 5, rowSpan: 2, text: '事项说明' },
      { row: 1, column: 3, rowSpan: 2, columnSpan: 2, text: '注意事项', style: { wrap: true, border: true } },
      { row: 2, column: 5, rowSpan: 3, text: '', fieldId: 'title' },
      { row: 3, column: 3, rowSpan: 2, text: '', style: { background: '#FFEECC' } },
      { row: 4, column: 1, text: '', detail: { fieldId: 'quantity' } },
      { row: 0, column: 6, rowSpan: 7, text: '数据范围' },
    );
    const next = apply(document, [{ type: 'record:update', tableId: 'orders', recordId: 'first', values: { title: '出库甲' } }]);
    assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(next))).tables[0].printTemplates[0].layout, layout);
  }
});

test('a later side merge cannot cover repeated data even when its rectangle is free in the stored rows', () => {
  for (const [add, text] of [
    [layout => { layout.cells.push({ row: 2, column: 0, rowSpan: 2, text: '' }); }, /明细区域.*重复单元格/],
    [layout => {
      layout.cells = layout.cells.filter(cell => cell.row !== 2);
      layout.cells.push({ row: 2, column: 2, rowSpan: 2, text: '' });
    }, /明细区域.*重复单元格/],
    [layout => {
      layout.columnWidths.push(90);
      layout.cells.push({ row: 1, column: 3, text: '数量单位' }, { row: 2, column: 3, rowSpan: 2, text: '' });
    }, /明细区域.*重复单元格/],
  ]) {
    const document = inlineDetailFixture();
    add(document.tables[0].printTemplates[0].layout);
    assert.throws(() => normalizeSmartDocument(document), text);
  }
});
