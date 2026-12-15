import test from 'node:test';
import assert from 'node:assert/strict';
import {createResource,resourceReferenceBlock} from '../public/core/resources.js';
import {createPage} from '../public/core/wiki.js';
import {applyOperations} from '../public/core/operations.js';
import {createLocalProject} from '../public/wiki-demo.js';
import {pageToMarkdown} from '../public/wiki-render.js';
import {importMarkdown} from '../public/wiki-import.js';

const resource = {pluginId: 'example', resourceType: 'notes', dataVersion: 1, data: {text: '</pre><script>bad()</script>'}, assetIds: []};
const origin = 'https://workspace.example';
const makeCatalog = entryUrl => ({plugins: [{
  id: 'example', version: '1.0.0',
  resources: [{resourceType: 'notes', name: 'Notes', dataVersions: [1], entryUrl}],
}]});

test('missing extension renderer has an escaped, useful raw-data preview', async () => {
  const {renderExtensionResource} = await import('../public/extension-resource-ui.js');
  const html = renderExtensionResource(resource);
  assert.match(html, /example/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script/);
});

test('extension renderer matches catalog package and version and cannot be resolved from an arbitrary URL', async () => {
  const {extensionResourceEntry} = await import('../public/extension-resource-ui.js');
  const valid = '/api/plugins/example/1.0.0/entries/editor.html';
  assert.equal(extensionResourceEntry(makeCatalog(valid), resource, origin)?.href, origin + valid);
  assert.equal(extensionResourceEntry(makeCatalog(valid), {...resource, dataVersion: 2}, origin), null);
  for (const invalid of [origin + valid, '//external.example/editor.html', '/api/plugins/other/1.0.0/entries/editor.html',
    '/api/plugins/example/1.0.0/entries/../editor.html', valid + '?token=secret', valid + '#fragment']) {
    assert.equal(extensionResourceEntry(makeCatalog(invalid), resource, origin), null, invalid);
  }
});

test('a plugin may propose content but cannot change the host-owned extension identity or attachments', async () => {
  const {readExtensionDraftMessage} = await import('../public/extension-resource-ui.js');
  assert.deepEqual(readExtensionDraftMessage({type: 'wenshu:plugin:save', data: {next: true}}, resource),
    {...resource, data: {next: true}});
  assert.equal(readExtensionDraftMessage({type: 'wenshu:plugin:save', data: {}, assetIds: ['a_' + 'a'.repeat(32)]}, resource), null);
  assert.throws(() => readExtensionDraftMessage({type: 'wenshu:plugin:save', data: {large: 'x'.repeat(300000)}}, resource), /无效/);
});

test('portable page Markdown restores repeated extension blocks through one fresh canonical resource', () => {
  const plugin = createResource('extension', {id:'plugin_source', name:'计算结果', extension:resource});
  const source = createLocalProject();
  const page = createPage('扩展页面', {id:'extensions', blocks:[
    resourceReferenceBlock(plugin, {id:'first_plugin', span:6, caption:'第一处'}),
    resourceReferenceBlock(plugin, {id:'second_plugin', span:6, caption:'第二处'}),
  ]});
  source.resources = [plugin];source.pages = [page];
  const markdown = pageToMarkdown(page,source);
  assert.equal([...markdown.matchAll(/<!-- linkweave:source /g)].length,1);
  const imported = importMarkdown(markdown,'extensions.md',source);
  assert.equal(imported.resources.length,1);
  const importedId = imported.resources[0].id;
  assert.notEqual(importedId,plugin.id);
  assert.deepEqual(imported.resources[0].extension,plugin.extension);
  assert.deepEqual(imported.page.blocks.map(block=>[block.resourceId,block.span,block.caption]),
    [[importedId,6,'第一处'],[importedId,6,'第二处']]);
  assert.equal(applyOperations(source,imported.ops).resources.length,2);
  assert.throws(()=>importMarkdown(markdown.replace(/^<!-- linkweave:source .*-->\n?/m,''),'missing.md',source),/扩展资料快照/);
});
