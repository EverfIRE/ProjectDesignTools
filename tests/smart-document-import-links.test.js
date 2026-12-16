import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultHome, createHomeModule } from '../public/core/home.js';
import { emptyGraph } from '../public/core/graph.js';
import { createResource } from '../public/core/resources.js';
import { createBlock, createPage } from '../public/core/wiki.js';
import { applyOperations, validateProject } from '../public/core/operations.js';
import { resolveProjectSmartRelationSource } from '../public/core/smart-document-relation-sources.js';
import { smartWpsRelationSourceId } from '../public/core/smart-document-wps-source.js';
import { parseStandaloneResourceFile, exportStandaloneResource } from '../public/resource-import.js';
import { importMarkdown, prepareProjectImport } from '../public/wiki-import.js';
import { pageToMarkdown } from '../public/wiki-render.js';
import { prepareLocalBackup, readProjectBackup } from '../public/project-transfer.js';

const date = '2026-11-23T00:00:00.000Z';
const resourceId = 'catalog_file';
const settings = { sourceResourceId: resourceId, tableId: 'catalog', multiple: true, displayFieldIds: ['name'] };
const view = { id: 'grid', title: '表格', type: 'grid', options: {} };
const name = { id: 'name', title: '名称', type: 'text' };
const sourceDocument = value => ({
  version: 1, activeTableId: 'catalog',
  tables: [{ id: 'catalog', title: '目录', fields: [name], views: [view], records: [{ id: 'row', values: { name: value } }] }],
});
const ownerDocument = () => ({
  version: 1, activeTableId: 'tasks',
  tables: [{ id: 'tasks', title: '任务', fields: [name,
    { id: 'relation', title: '外部记录', type: 'recordLink', recordLinkSettings: settings },
    { id: 'local_link', title: '本文件记录', type: 'recordLink', recordLinkSettings: { tableId: 'tasks', multiple: true } },
  ], views: [view], records: [{ id: 'job', values: { name: '任务 A', relation: ['row'], local_link: ['job'] } }] }],
});
const target = (label = '真正的来源') => createResource('smartTable', { id: resourceId, name: label, smartTable: sourceDocument(label) });
const owner = () => createResource('smartTable', { id: 'owner_file', name: '任务表', smartTable: ownerDocument() });
const relation = document => document.tables[0].fields[1].recordLinkSettings;
const typedPage = createPage('任务表', { id: 'task_page', kind: 'smartTable', resourceId: 'owner_file' });
const project = (id, resources, pages = [], home = createDefaultHome()) => validateProject({
  id, name: id, revision: 1, createdAt: date, updatedAt: date, pages, home, resources,
  documents: [{ id: 'diagram', name: '图表', source: '', mode: 'graph', graph: emptyGraph() }],
});
const destination = () => project('DESTINATION', [target('无关的同 ID 资料')]);

function assertDetached(document, current = destination()) {
  const detached = relation(document);
  assert.match(detached.sourceResourceId, /^-detached-/);
  assert.equal(resolveProjectSmartRelationSource(current, detached.sourceResourceId), null);
  assert.deepEqual({ ...detached, sourceResourceId: resourceId }, settings);
  assert.deepEqual(document.tables[0].records[0].values.relation, ['row']);
  assert.deepEqual(document.tables[0].records[0].values.local_link, ['job']);
}

test('standalone smart-table JSON and draft imports preserve records but detach external resource identities', () => {
  const json = [
    JSON.stringify(ownerDocument()),
    JSON.stringify({ format: 'wenshu-smart-draft', document: ownerDocument(), pending: [], drafts: {} }),
    exportStandaloneResource(owner()),
  ];
  for (const input of json) {
    const warnings = [];
    const resource = parseStandaloneResourceFile('任务.json', input, { onWarning: warning => warnings.push(warning) });
    const current = applyOperations(destination(), [{ kind: 'resource:add', resource }]);
    assertDetached(current.resources.find(item => item.id === resource.id).smartTable, current);
    assert.equal(warnings.filter(warning => /跨文件关联/.test(warning)).length, 1);

    const reimported = parseStandaloneResourceFile('重新导入.json', exportStandaloneResource(resource));
    assert.equal(relation(reimported.smartTable).sourceResourceId, relation(resource.smartTable).sourceResourceId);
  }
  assert.equal(relation(owner().smartTable).sourceResourceId, resourceId);
});

test('standalone Markdown detaches both typed and inline smart table snapshots', () => {
  const inlinePage = createPage('单页嵌入', { id: 'inline_page', blocks: [
    createBlock('smartTable', { id: 'inline_table', smartTable: ownerDocument() }),
  ] });
  const source = project('SOURCE', [owner(), target()], [typedPage, inlinePage]);
  const current = destination();
  for (const page of [typedPage, inlinePage]) {
    const plan = importMarkdown(pageToMarkdown(page, source), '单页.md', current);
    const merged = applyOperations(current, plan.ops);
    const added = merged.pages.find(item => item.id === plan.page.id);
    const document = page.kind === 'smartTable' ? merged.resources.find(item => item.id === added.resourceId).smartTable : added.blocks[0].smartTable;
    assertDetached(document, merged);
    assert.ok(plan.warnings.some(warning => /跨文件关联/.test(warning)));
  }
});

test('full project JSON merge remaps included relation sources for standalone, inline and home tables', () => {
  const inlinePage = createPage('嵌入', { id: 'inline_page', blocks: [
    createBlock('smartTable', { id: 'inline_table', smartTable: ownerDocument() }),
  ] });
  const home = createDefaultHome();
  home.modules.push(createHomeModule('content', { id: 'home_table', block: createBlock('smartTable', { smartTable: ownerDocument() }) }));
  const source = project('SOURCE', [owner(), target()], [typedPage, inlinePage], home);
  const current = destination();
  const plan = prepareProjectImport(JSON.stringify({ project: source }), current);
  const merged = applyOperations(current, [...plan.ops, plan.homeOperation]);
  const copiedTarget = plan.resources.find(item => item.name === '真正的来源');
  const copiedOwner = plan.resources.find(item => item.name === '任务表');
  assert.notEqual(copiedTarget.id, resourceId);
  const documents = [
    merged.resources.find(item => item.id === copiedOwner.id).smartTable,
    merged.pages.find(item => item.title === '嵌入').blocks[0].smartTable,
    merged.home.modules.find(item => item.type === 'content' && item.block.type === 'smartTable').block.smartTable,
  ];
  for (const document of documents) {
    assert.equal(relation(document).sourceResourceId, copiedTarget.id);
    assert.deepEqual(document.tables[0].records[0].values.relation, ['row']);
    assert.equal(resolveProjectSmartRelationSource(merged, relation(document).sourceResourceId).tables[0].records[0].values.name, '真正的来源');
  }
  assert.equal(relation(source.resources[0].smartTable).sourceResourceId, resourceId);
  assert.ok(!plan.warnings.some(warning => /跨文件关联/.test(warning)));
});

test('project JSON merge detaches any absent source and cannot adopt the destination resource with the old ID', () => {
  const source = project('SOURCE', [owner()], [typedPage]);
  const current = destination();
  const plan = prepareProjectImport(source, current);
  const merged = applyOperations(current, plan.ops);
  const document = merged.resources.find(item => item.id === plan.resources[0].id).smartTable;
  assertDetached(document, merged);
  assert.ok(plan.warnings.some(warning => /跨文件关联/.test(warning)));
});

test('restoring a full project ZIP keeps its internal relation source IDs', async () => {
  const source = project('SOURCE', [owner(), target()], [typedPage]);
  const backup = await prepareLocalBackup({ project: source, assets: [] });
  const restored = await readProjectBackup(backup.blob);
  const document = restored.project.resources.find(item => item.id === 'owner_file').smartTable;
  assert.deepEqual(relation(document), settings);
  assert.equal(resolveProjectSmartRelationSource(restored.project, resourceId).tables[0].records[0].values.name, '真正的来源');
});

test('standalone imports, project merge, and ZIP restore never rewrite WPS links as local resource IDs', async () => {
  const document = ownerDocument();
  const wpsSource = { driveId: 'sample_drive', fileId: 'sample_file' };
  const sourceResourceId = smartWpsRelationSourceId(wpsSource);
  const cloudSettings = { ...settings, sourceResourceId, wpsSource };
  document.tables[0].fields[1].recordLinkSettings = cloudSettings;
  const linked = createResource('smartTable', { id:'owner_file', name:'云来源任务表', smartTable:document });
  const localCollision = createResource('smartTable', {
    id:sourceResourceId, name:'碰撞 ID 的本地资料', smartTable:sourceDocument('不属于云来源'),
  });
  const assertCloudLink = doc => {
    assert.deepEqual(relation(doc), cloudSettings);
    assert.deepEqual(doc.tables[0].records[0].values.relation, ['row']);
    assert.doesNotMatch(JSON.stringify(doc), /不属于云来源/u);
  };
  const warnings = [];
  const imported = parseStandaloneResourceFile('云来源.json', exportStandaloneResource(linked), { onWarning: warning => warnings.push(warning) });
  assertCloudLink(imported.smartTable);
  assert.ok(warnings.every(warning => !/跨文件关联/u.test(warning)));

  const source = project('WPS_SOURCE', [linked, localCollision], [typedPage]);
  const target = destination();
  const plan = prepareProjectImport(JSON.stringify({ project:source }), target);
  const merged = applyOperations(target, plan.ops);
  const copiedOwner = merged.resources.find(resource => resource.name === linked.name);
  const copiedCollision = merged.resources.find(resource => resource.name === localCollision.name);
  assert.notEqual(copiedCollision.id, sourceResourceId);
  assertCloudLink(copiedOwner.smartTable);
  assert.ok(plan.warnings.every(warning => !/跨文件关联/u.test(warning)));

  const backup = await prepareLocalBackup({ project:source, assets:[] });
  const restored = await readProjectBackup(backup.blob);
  assertCloudLink(restored.project.resources.find(resource => resource.id === linked.id).smartTable);
});

test('flow imports remap page and rendering references and detach missing sources', () => {
  const smartTable = sourceDocument('设计');
  smartTable.tables[0].views = [{ id:'flow', type:'flow', title:'流程图', options:{ flowEmbeds:[
    {recordId:'row', pageId:'art', blockId:'image'}, {recordId:'row',resourceId:'render'}, {recordId:'row',resourceId:'missing'},
  ] } }];
  const resource = createResource('smartTable',{ name:'流程', id:'tasks', smartTable });
  const rendering = createResource('webgl',{ name:'材质', id:'render', content:'void main(){}',language:'glsl' });
  const page = createPage('参考',{ id:'art',blocks:[createBlock('image',{id:'image',url:'/assets/knowledge-overview.png'})] });
  const plan = prepareProjectImport(project('SOURCE',[resource,rendering],[page]), destination());
  const [image,preview,missing] = plan.resources[0].smartTable.tables[0].views[0].options.flowEmbeds;
  assert.deepEqual(image,{recordId:'row',pageId:plan.pages[0].id,blockId:plan.pages[0].blocks[0].id});
  assert.equal(preview.resourceId,plan.resources[1].id);
  assert.match(missing.resourceId,/^-detached-/);
  assert.match(plan.warnings.join(' '),/流程图/);
});
