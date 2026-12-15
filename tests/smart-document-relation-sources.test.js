import assert from 'node:assert/strict';
import test from 'node:test';
import { copySmartRelationSources, resolveSmartRelationTarget, setSmartRelationSources } from '../public/core/smart-document-relation-sources.js';

test('relation source resolution uses resource and table IDs and never falls back across files', () => {
  const owner = { tables: [{ id: 'table_1', title: '本表' }] };
  const remote = { tables: [{ id: 'table_1', title: '来源表' }] };
  let available = remote;
  const field = { recordLinkSettings: { sourceResourceId: 'reference_doc', tableId: 'table_1' } };
  setSmartRelationSources(owner, id => id === 'reference_doc' ? available : null);
  assert.equal(resolveSmartRelationTarget(owner, { recordLinkSettings: { tableId: 'table_1' } }, 'table_1').table, owner.tables[0]);
  assert.deepEqual(resolveSmartRelationTarget(owner.tables, field, 'table_1'), { document: remote, table: remote.tables[0], resourceId: 'reference_doc' });
  const snapshot = JSON.parse(JSON.stringify(owner));
  assert.equal(resolveSmartRelationTarget(snapshot, field, 'table_1'), null);
  assert.equal(copySmartRelationSources(owner, snapshot), snapshot);
  assert.equal(resolveSmartRelationTarget(snapshot, field, 'table_1').table.title, '来源表');
  assert.doesNotMatch(JSON.stringify(snapshot), /来源表|reference_doc/);
  available = null;
  assert.equal(resolveSmartRelationTarget(snapshot, field, 'table_1'), null);
});
