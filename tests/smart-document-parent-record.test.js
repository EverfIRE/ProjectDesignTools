import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, normalizeSmartDocument } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { renderSmartBody } from '../public/smart-document-render.js';

const tableId = 'tasks';
const field = (id, type, title = id) => ({ id, type, title });
const row = (id, title, parentId) => ({ id, values: { title }, ...(parentId ? { parentId } : {}) });
const fixture = (...fields) => ({ version: 1, activeTableId: tableId, tables: [{
  id: tableId, title: '事项', fields: [field('title', 'text', '事项'), ...fields],
  records: [row('root', '主事项 <计划>'), row('mid', '中间事项', 'root'), row('child', '子事项', 'mid'), row('leaf', '末级事项', 'child')],
  views: [{ id: 'grid', title: '表格', type: 'grid' }, { id: 'form', title: '表单', type: 'form' }],
}] });
const parent = field('parent', 'parentRecord', '父记录');
const rows = doc => doc.tables[0].records;
const remove = (recordIds, cascade = false) => ({ type: 'record:remove', tableId, recordIds, cascade });
const move = (recordId, parentId) => ({ type: 'record:move', tableId, recordId, parentId });
const context = { now: '2026-11-22T02:00:00Z', actor: '编辑人' };

test('parent fields use the current primary value, remain null in JSON, and support dependent formulas and filters', () => {
  const doc = fixture(parent, { ...field('caption', 'formula'), formula: 'CONCAT([parent], "!")' });
  const normalized = normalizeSmartDocument(doc);
  assert.deepEqual(rows(normalized).map(record => record.values.parent), [null, null, null, null]);
  const projection = projectSmartTable(normalized);
  assert.deepEqual(projection.records.map(record => record.values.parent), [null, '主事项 <计划>', '中间事项', '子事项']);
  const next = apply(normalized, [{ type: 'record:update', tableId, recordId: 'mid', values: { title: '改名' } }]);
  const filtered = projectSmartTable(next, { options: { filters: [{ fieldId: 'parent', operator: 'eq', value: '改名' }] } });
  assert.equal(filtered.records[0].id, 'child');
  assert.equal(filtered.records[0].values.caption, '改名!');
  assert.throws(() => apply(doc, [{ type: 'record:update', tableId, recordId: 'child', values: { parent: 'root' } }]), /不能直接编辑/);
  const invalid = structuredClone(doc);
  rows(invalid)[1].values.parent = '手填';
  assert.throws(() => normalizeSmartDocument(invalid), /手填/);
});

test('noncascade deletion promotes through consecutive removed ancestors and updates the actual editor', () => {
  const doc = apply(fixture(parent), [remove(['mid', 'child'])], context);
  const leaf = rows(doc).find(record => record.id === 'leaf');
  assert.equal(leaf.parentId, 'root');
  assert.equal(leaf.updatedBy, context.actor);
  assert.equal(leaf.values.parent, null);
  assert.equal(projectSmartTable(doc).records.at(-1).values.parent, '主事项 <计划>');
  const noRoot = apply(doc, [remove(['root'])], context);
  assert.equal(rows(noRoot)[0].parentId, undefined);
  assert.deepEqual(rows(apply(fixture(parent), [remove(['mid'], true)])).map(record => record.id), ['root']);
});

test('new descendants and moves allow five child levels while retaining older deeper trees', () => {
  const doc = fixture();
  rows(doc).push(row('depth4', '层四', 'leaf'), row('depth5', '层五', 'depth4'));
  const below = parentId => ({ type: 'record:add', tableId, record: { id: 'new', values: { title: '新增' }, parentId } });
  assert.equal(rows(apply(doc, [below('depth4')])).at(-1).parentId, 'depth4');
  assert.throws(() => apply(doc, [below('depth5')]), /5 层/);
  rows(doc).push(row('depth6', '旧层六', 'depth5'), row('other', '其他根'), row('otherChild', '其他子树', 'other'));
  assert.equal(rows(normalizeSmartDocument(doc)).find(record => record.id === 'depth6').parentId, 'depth5');
  assert.throws(() => apply(doc, [move('other', 'depth4')]), /5 层/);
  assert.throws(() => apply(doc, [move('root', 'depth6')]), /循环/);
  const promoted = apply(doc, [move('depth4', 'mid')]);
  assert.equal(rows(promoted).find(record => record.id === 'depth4').parentId, 'mid');
});

test('editable and reader tables show an escaped same-table jump and omit parent inputs in forms', () => {
  const doc = fixture(parent);
  for (const context of [{ editable: true }, { preview: true }]) {
    const { html } = renderSmartBody(doc, context);
    assert.match(html, /data-record-table-id="tasks" data-record-id="root">主事项 &lt;计划&gt;<\/button>/);
    assert.doesNotMatch(html, /data-cell-field="parent"|data-action="record-link-pick"/);
  }
  assert.doesNotMatch(renderSmartBody(doc, { viewId: 'form', editable: true }).html, /data-form-field="parent"|父记录/);
});

test('grid lays out parents before their branch while folding leaves query records and summary intact', () => {
  const doc = fixture(parent);
  const [root, mid, child, leaf] = rows(doc);
  doc.tables[0].records = [leaf, mid, row('other', '独立记录'), child, root];
  const order = html => [...html.matchAll(/data-record-row="([^\"]+)"/g)].map(match => match[1]);
  const expanded = renderSmartBody(doc, { editable: true });
  assert.deepEqual(order(expanded.html), ['other', 'root', 'mid', 'child', 'leaf']);
  assert.match(expanded.html, /data-child-toggle="root"[^>]*aria-expanded="true"/);
  const folded = renderSmartBody(doc, { editable: true, collapsedParents: new Set(['mid']) });
  assert.deepEqual(order(folded.html), ['other', 'root', 'mid']);
  assert.match(folded.html, /data-child-toggle="mid"[^>]*aria-expanded="false"/);
  assert.equal(folded.projection.records.length, 5);
  assert.equal(folded.projection.summary.parent.filled, 3);
});

test('grid keeps a matching descendant discoverable when its folded ancestor is filtered out', () => {
  const doc = fixture(parent);
  const shown = renderSmartBody(doc, { search: '末级', collapsedParents: new Set(['root']) });
  assert.match(shown.html, /data-record-row="leaf"/);
  assert.doesNotMatch(shown.html, /data-record-row="root"/);
});
