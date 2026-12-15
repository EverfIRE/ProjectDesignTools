import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, normalizeSmartDocument } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { renderSmartBody } from '../public/smart-document-render.js';
import { mountSmartDocumentHost } from '../public/typed-smart-document.js';

const drawing = { format: 'wenshu-signature', strokes: [[[10, 25], [79, 290]], [[310, 265]]] };
const input = () => ({ version: 1, activeTableId: 'forms', tables: [{ id: 'forms', title: '表格', fields: [
  { id: 'sign', title: '签名', type: 'signature' },
], records: [{ id: 'entry', values: { sign: null } }], views: [
  { id: 'grid', title: '表格', type: 'grid' }, { id: 'form', title: '表单', type: 'form' },
] }] });
const change = value => ({ type: 'record:update', tableId: 'forms', recordId: 'entry', values: { sign: value } });

test('signature cells store bounded stroke data, can be replaced, and clear to null', () => {
  const saved = apply(input(), [change(drawing)]);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(saved))), saved);
  assert.deepEqual(saved.tables[0].records[0].values.sign, drawing);
  const replacement = { format: 'wenshu-signature', strokes: [[[1000, 400]]] };
  const replaced = apply(saved, [change(replacement)]);
  assert.deepEqual(replaced.tables[0].records[0].values.sign, replacement);
  assert.equal(apply(replaced, [change(null)]).tables[0].records[0].values.sign, null);
  assert.equal(projectSmartTable(saved, { search: '已签名' }).filteredCount, 1);
});

test('signature cells reject foreign sources, out-of-bounds points, and field defaults', () => {
  for (const value of [
    { ...drawing, src: 'https://example.org/sign.png' }, { ...drawing, strokes: [] },
    { ...drawing, strokes: [[[1001, 1]]] }, { ...drawing, strokes: [[[1, 2, 3]]] },
    { ...drawing, strokes: [Array.from({ length: 513 }, () => [0, 0])] },
    'https://example.org/sign.png',
  ]) assert.throws(() => apply(input(), [change(value)]), /签名/);
  assert.throws(() => apply(input(), [{ type: 'field:update', tableId: 'forms', fieldId: 'sign', patch: { defaultValue: drawing } }]), /签名.*默认值/);
});

test('signature markup offers explicit add and replace actions to editors and only download to readers', () => {
  assert.match(renderSmartBody(input(), { editable: true }).html, /data-signature-open/);
  const saved = apply(input(), [change(drawing)]);
  const editable = renderSmartBody(saved, { editable: true }).html;
  assert.match(editable, /data-signature-open[^>]*>重新签名/);
  assert.match(editable, /data-signature-remove/);
  const reader = renderSmartBody(saved, { preview: true }).html;
  assert.match(reader, /data-signature-download/);
  assert.match(reader, /<path d="M10 25L79 290"/);
  assert.doesNotMatch(reader, /data-signature-open|data-signature-remove/);
  assert.match(renderSmartBody(input(), { editable: true, viewId: 'form' }).html, /data-form-field="sign"/);
});

test('signature library scope follows validated WPS identity or the manual shared client, never nickname', () => {
  function key(projectId, room, nickname = '同名用户') {
    let captured;
    mountSmartDocumentHost({}, {
      session: { project: { id: projectId }, room, isShared: Boolean(room), activeLocalProjectId: room ? null : projectId,
        workspace: { workspaceId: 'fixture' }, storageKey: name => `fixture:${name}`, writable: true, nickname },
      readSource: () => ({ document: input(), title: '测试表' }),
      mountEditor(_, options) { captured = options.signatureLibraryKey; return {}; },
    });
    return captured;
  }
  const identity = { appId: 'app', companyId: 'company', userId: 'member-1', name: '实际身份' };
  const shared = { authProvider: 'wps', clientId: 'client-1', wpsIdentity: identity };
  assert.equal(key('a', shared), key('b', { ...shared, clientId: 'client-2' }, '另一昵称'));
  assert.notEqual(key('a', shared), key('a', { ...shared, wpsIdentity: { ...identity, userId: 'member-2' } }));
  assert.notEqual(key('a', { clientId: 'client-1' }), key('a', { clientId: 'client-2' }));
  assert.equal(key('a', null), key('b', null));
});
