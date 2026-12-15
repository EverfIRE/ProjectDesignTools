import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { applySmartDocumentOperations as apply, normalizeSmartDocument, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { normalizeSmartRichText, smartPrintTextReferences } from '../public/core/smart-document-rich-text.js';
import { createSmartEditorSession } from '../public/smart-document-editor-state.js';
import { createResource } from '../public/core/resources.js';
import { validateProject } from '../public/core/operations.js';
import { mediaReferences, prepareLocalBackup, readProjectBackup } from '../public/project-transfer.js';
import { collectMediaReferences, rewriteProjectMedia } from '../server/backup.js';
import { referencedAssetIds } from '../server/page-renderer.js';
import { renderFixture } from './helpers/render-fixture.js';

const view = { id: 'grid', title: '表格', type: 'grid' };
const variable = (kind, attrs = {}) => ({ tag: 'printVariable', kind, ...attrs });
const makeLayout = (...nodes) => ({ format: 'wenshu-print-text', nodes });
const printTemplate = textLayout => ({
  id: 'document', title: '出库签批', orientation: 'portrait', margins: { top: 18, right: 18, bottom: 18, left: 18 },
  fields: [], textLayout,
});
function fixture(target = 'lines') {
  const body = makeLayout(
    { tag: 'h2', fontFamily: 'FangSong', fontSize: 21, children: ['出库签批'] },
    { tag: 'blockquote', lineHeight: 1.5, children: [{ tag: 'p', children: [
      '任务 ', { tag: 'strong', children: [variable('field', { fieldId: 'title', label: '任务' })] },
      ' 日期 ', variable('currentDate'), ' 制表人 ', variable('currentUser'),
    ] }] },
    { tag: 'pre', children: ['原样 @日期\n  下一行'] },
    { tag: 'table', children: [{ tag: 'tbody', children: [{ tag: 'tr', printRepeatLink: 'related', children: [
      { tag: 'td', children: [variable('detailOrdinal')] },
      { tag: 'td', children: [variable('detailField', { fieldId: 'quantity', label: '数量' })] },
    ] }] }] },
  );
  return { version: 1, activeTableId: 'orders', tables: [{
    id: 'orders', title: '出库', views: [view],
    fields: [
      { id: 'title', title: '任务', type: 'text' }, { id: 'quantity', title: '数量', type: 'number' },
      { id: 'related', title: '明细', type: 'recordLink', recordLinkSettings: { tableId: target, multiple: true } },
    ],
    records: [{ id: 'first', values: { title: '任务甲' } }], printTemplates: [printTemplate(body)],
  }, ...['lines', 'replacement'].map(id => ({
    id, title: id, fields: [{ id: 'title', title: '标题', type: 'text' }, { id: 'quantity', title: '数量', type: 'number' }],
    records: [], views: [view],
  }))] };
}

const readTemplate = document => document.tables[0].printTemplates[0];
const readRow = template => template.textLayout.nodes[3].children[0].children[0];

test('print text preserves structured nodes and links on update, round trip and self-table copy', () => {
  const expected = readTemplate(fixture('orders'));
  const updated = apply(fixture('orders'), [{ type: 'table:update', tableId: 'orders', patch: { printTemplates: [expected] } }]);
  assert.deepEqual(readTemplate(normalizeSmartDocument(JSON.parse(JSON.stringify(updated)))), expected);
  const copy = apply(updated, [{ type: 'table:duplicate', tableId: 'orders' }]).tables.at(-1);
  assert.equal(copy.fields.find(field => field.id === 'related').recordLinkSettings.tableId, copy.id);
  assert.deepEqual(copy.printTemplates[0], expected);
  assert.deepEqual(smartPrintTextReferences(copy.printTemplates[0].textLayout), {
    fieldIds: ['title'], details: [{ linkFieldId: 'related', fieldIds: ['quantity'] }],
  });
  const schema = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.printTemplates.items;
  assert.equal(schema.properties.textLayout.properties.format.const, 'wenshu-print-text');
});

test('removing print text fields leaves named inert tokens and cannot bind them to reused IDs', () => {
  const original = fixture();
  const session = createSmartEditorSession({ document: original });
  session.apply([{ type: 'field:remove', tableId: 'orders', fieldId: 'title' }]);
  let body = readTemplate(session.getDocument()).textLayout;
  assert.deepEqual(body.nodes[1].children[0].children[1].children, [variable('removedField', { label: '任务' })]);
  session.apply([{ type: 'field:add', tableId: 'orders', field: { id: 'title', title: '备用名称', type: 'text' } }]);
  assert.deepEqual(readTemplate(session.getDocument()).textLayout, body);
  session.apply([{ type: 'field:remove', tableId: 'lines', fieldId: 'quantity' }]);
  const row = readRow(readTemplate(session.getDocument()));
  assert.equal(row.printRepeatLink, 'related');
  assert.deepEqual(row.children.map(cell => cell.children[0]), [variable('detailOrdinal'), variable('removedField', { label: '数量' })]);
  assert.equal(session.undo(), true);
  assert.deepEqual(readTemplate(session.getDocument()).textLayout, body);
});

test('a retargeted or removed print text relation becomes a static row even if the new target has colliding IDs', () => {
  for (const operation of [
    { type: 'table:remove', tableId: 'lines' },
    { type: 'field:remove', tableId: 'orders', fieldId: 'related' },
    { type: 'field:update', tableId: 'orders', fieldId: 'related', patch: { recordLinkSettings: { tableId: 'replacement', multiple: true } } },
  ]) {
    const row = readRow(readTemplate(apply(fixture(), [operation])));
    assert.equal(row.printRepeatLink, undefined);
    assert.deepEqual(row.children.map(cell => cell.children[0]), [
      variable('removedField', { label: '明细数据序号' }), variable('removedField', { label: '数量' }),
    ]);
  }
});

test('print text preserves the static row when its final linked field is removed', () => {
  const document = fixture();
  readRow(readTemplate(document)).children[0].children = ['附注'];
  const row = readRow(readTemplate(apply(document, [{ type: 'field:remove', tableId: 'lines', fieldId: 'quantity' }])));
  assert.equal(row.printRepeatLink, undefined);
  assert.deepEqual(row.children, [
    { tag: 'td', children: ['附注'] },
    { tag: 'td', children: [variable('removedField', { label: '数量' })] },
  ]);
});

test('print text rejects invalid variables, script tags, incompatible layouts and ambiguous repeat scopes', () => {
  for (const [change, error] of [
    [template => { template.layout = { rowHeights: [32], columnWidths: [80], cells: [] }; }, /模板/],
    [template => { template.textLayout.nodes.push(variable('field', { fieldId: 'missing', label: '不存在' })); }, /字段/],
    [template => { template.textLayout.nodes.push(variable('currentDate', { label: '额外' })); }, /label/],
    [template => { template.textLayout.nodes[2].children.push({ tag: 'span', children: [variable('currentUser')] }); }, /变量/],
    [template => { template.textLayout.nodes.push({ tag: 'script', children: ['bad'] }); }, /标签/],
    [template => { template.textLayout.nodes.push(variable('detailOrdinal')); }, /明细/],
    [template => { readRow(template).printRepeatLink = 'title'; }, /关联字段/],
    [template => { readRow(template).children[1].children[0].fieldId = 'related'; }, /明细字段/],
    [template => { readRow(template).children[0].printRepeatLink = 'related'; }, /printRepeatLink/],
    [template => { delete readRow(template).printRepeatLink; }, /明细/],
  ]) {
    const document = fixture();
    change(readTemplate(document));
    assert.throws(() => normalizeSmartDocument(document), error);
  }
  assert.throws(() => normalizeSmartRichText(makeLayout('文字')), /格式/);
  assert.throws(() => normalizeSmartRichText({ format: 'wenshu-rich-text', nodes: [variable('currentDate')] }), /标签/);
  assert.throws(() => normalizeSmartRichText({ format: 'wenshu-rich-text', nodes: [{ tag: 'tr', printRepeatLink: 'related' }] }), /printRepeatLink/);
});

test('print-text-only media participate in typed exports and backups without rewriting or harvesting literal text', async () => {
  const assetId = 'a_' + '1'.repeat(32);
  const otherId = 'a_' + '2'.repeat(32);
  const local = `local-asset:${assetId}?v=2#proof`;
  const project = renderFixture();
  const unused = `/api/projects/${project.id}/assets/${otherId}`;
  const document = fixture();
  readTemplate(document).textLayout.nodes[1].children.push({ tag: 'p', children: [
    { tag: 'img', src: local, alt: unused }, unused, variable('removedField', { label: unused }),
  ] });
  const resource = createResource('smartTable', { id: 'r_print_text', name: '打印模板', smartTable: document });
  project.resources = [resource];
  const value = validateProject(project);
  assert.deepEqual(mediaReferences(value), [local]);
  assert.deepEqual(collectMediaReferences(value).local.map(ref => ref.original), [local]);
  const hosted = rewriteProjectMedia(value, new Map([[local, `/api/projects/${project.id}/assets/${assetId}?v=2#proof`]]));
  assert.deepEqual(referencedAssetIds(hosted, 'http://127.0.0.1:5050'), new Set([assetId]));
  const moved = rewriteProjectMedia(value, new Map([[local, '/assets/knowledge-overview.png'], [unused, '/assets/replaced.png']]));
  const textNodes = readTemplate(moved.resources[0].smartTable).textLayout.nodes[1].children[1].children;
  assert.deepEqual(textNodes, [{ tag: 'img', src: '/assets/knowledge-overview.png', alt: unused }, unused,
    variable('removedField', { label: unused })]);
  const blob = new Blob([await readFile(new URL('../public/assets/knowledge-overview.png', import.meta.url))], { type: 'image/png' });
  const assets = [{ id: assetId, name: '打印图片.png', mime: blob.type, size: blob.size, blob }];
  const prepared = await prepareLocalBackup({ project: value, assets });
  const backup = await readProjectBackup(prepared.blob);
  assert.equal(backup.assets.length, 1);
  assert.deepEqual(Buffer.from(await backup.assets[0].blob.arrayBuffer()), Buffer.from(await blob.arrayBuffer()));
  assert.deepEqual(readTemplate(backup.project.resources[0].smartTable).textLayout, readTemplate(value.resources[0].smartTable).textLayout);
});
