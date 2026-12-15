import assert from 'node:assert/strict';
import test from 'node:test';
import { projectForRenderPage, archivedRenderingAssetIds, rewriteArchivedRenderingIds } from '../public/core/render-archive.js';
import { createPage } from '../public/core/wiki.js';
import { createWorkbook } from '../public/core/spreadsheet.js';
import { createNode, emptyGraph } from '../public/core/graph.js';
import { createPortableZip, openPortableZip } from '../public/core/portable-archive.js';
import { legacyArchive } from '../public/material-workspace.js';

const bundle = 'a_' + '1'.repeat(32);
const recording = 'a_' + '2'.repeat(32);
const digest = '3'.repeat(64);
const sample = { version: 1, title: '案例', template: 'water', files: { 'Shaders/Waves.usf': '// HLSL' } };

test('legacy draft reconstruction and published ZIP retain distinct source and asset bytes', async () => {
  const draftBundle = (await createPortableZip([
    { path:'Content/Draft.bin', blob:'draft asset' }, { path:'shaders/waves.usf', blob:'older shader' },
  ])).blob;
  const publishedBundle = (await createPortableZip([{ path:'Shaders/Waves.usf',blob:'published shader' }])).blob;
  const published = 'a_' + '4'.repeat(32);
  const record = { ...sample, assetBundle:{assetId:bundle}, published:{assetId:published,digest,recordingAssetId:recording} };
  const assets = new Map([[bundle,draftBundle],[published,publishedBundle]]);
  const access = { loadAsset:async id => assets.get(id) };
  const draft = await openPortableZip(await legacyArchive(record,access,{kind:'draft'}));
  assert.equal(await (await draft.read('Shaders/Waves.usf')).text(),'// HLSL');
  assert.equal(await (await draft.read('Content/Draft.bin')).text(),'draft asset');
  assert.equal(draft.entries.has('shaders/waves.usf'),false);
  assert.deepEqual(await (await legacyArchive(record,access,{kind:'published'})).arrayBuffer(),await publishedBundle.arrayBuffer());
  const both = await openPortableZip(await legacyArchive(record,access));
  assert.deepEqual([...both.entries.keys()],['draft.zip','published.zip']);
  assert.deepEqual(await (await both.read('published.zip')).arrayBuffer(),await publishedBundle.arrayBuffer());
});

test('archived rendering only rewrites structured attachment IDs', () => {
  const data = JSON.stringify({ ...sample, files: { 'Shaders/Waves.usf': `// ${bundle}` }, published: { assetId: bundle, digest, recordingAssetId: recording } });
  const entry = { type: 'webgl', language: 'unreal-prototype', content: data };
  const project = { resources: [entry], pages: [] };
  assert.deepEqual([...archivedRenderingAssetIds(project)], [bundle, recording]);
  const newId = 'a_' + '4'.repeat(32);
  rewriteArchivedRenderingIds(project, new Map([[bundle, newId]]));
  assert.equal(JSON.parse(entry.content).files['Shaders/Waves.usf'], `// ${bundle}`);
  assert.equal(JSON.parse(entry.content).published.assetId, newId);
});

test('page ZIP keeps embedded diagrams and their NameRouter destinations without unrelated diagrams', () => {
  const document = (id, nodes=[]) => ({ id, name: id, mode: 'graph', source: '', graph: { ...emptyGraph(), nodes } });
  const anchor = createNode('进入明细', 0, 0, { id: 'anchor', nameRouter: { kind: 'anchor', name: '明细', docId: 'destination', nodeId: 'alias' } });
  const alias = createNode('返回', 0, 0, { id: 'alias', nameRouter: { kind: 'alias', docId: 'embedded', nodeId: 'anchor' } });
  const page = createPage('带图表的案例页', { id: 'preview_page', parentId: 'other_page', blocks: [{ type: 'diagram', docId: 'embedded' }] });
  const project = { documents: [document('embedded', [anchor]), document('unrelated'), document('destination', [alias])] };
  const exported = projectForRenderPage(project, page);
  assert.deepEqual(exported.documents.map(item => item.id), ['embedded', 'destination']);
  assert.equal(exported.pages[0].parentId, null);
  assert.deepEqual(project.documents.map(item => item.id), ['embedded', 'unrelated', 'destination']);
});

test('single-page archive includes the complete chain of spreadsheet floating view sources', () => {
  const sheet = (id, resourceId) => {
    const workbook = createWorkbook();
    if (resourceId) workbook.extensions = {version:1,views:[],smartTables:[],floating:[{
      id:'view_on_page', sheetId:workbook.activeSheetId, viewId:'remote_view', resourceId, x:0, y:0, width:200, height:140,
    }]};
    return {id, type:'spreadsheet', name:id, workbook};
  };
  const cover = sheet('cover', 'details');
  const details = sheet('details','underlying');
  const underlying = sheet('underlying','cover');
  const project = {documents:[],resources:[cover,details,sheet('unrelated'),underlying]};
  const page = createPage('表格页',{kind:'spreadsheet',resourceId:cover.id});
  assert.deepEqual(projectForRenderPage(project,page).resources.map(item=>item.id),['cover','details','underlying']);
});
