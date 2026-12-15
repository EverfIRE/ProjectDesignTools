import test from 'node:test';
import assert from 'node:assert/strict';
import {applyOperations, validateProject} from '../public/core/operations.js';
import {createResource, resourceReferenceBlock} from '../public/core/resources.js';
import {normalizeMaterialGraph} from '../public/core/material-graph.js';
import {createBlock, createPage} from '../public/core/wiki.js';
import {createDefaultHome, createHomeModule} from '../public/core/home.js';
import {compileAction} from '../public/automation-actions.js';
import {createPortableZip} from '../public/core/portable-archive.js';
import {prepareLocalBackup, readProjectBackup} from '../public/project-transfer.js';

const ARCHIVE_ID = 'a_0123456789abcdef0123456789abcdef';

function project() {
  const now = '2026-12-06T00:00:00.000Z';
  return {
    id:'project_material', name:'材质测试', revision:0, createdAt:now, updatedAt:now,
    documents:[{id:'graph', name:'流程', source:'', mode:'graph', graph:{direction:'LR',nodes:[],edges:[],groups:[]}}],
    pages:[], home:createDefaultHome(), resources:[],
  };
}

function materialContent(char) {
  const graph = normalizeMaterialGraph({
    blend:'translucent',
    nodes:Array.from({length:150}, (_, i) => ({id:'value_'+i, type:'scalar', value:i})),
    outputs:{opacity:{node:'value_0'}},
  });
  const catalog = Array.from({length:200}, (_, i) => ({
    path:`TestPlugin/Content/${Array(4).fill(char.repeat(125)).join('/')}/M_${i}.uasset`, kind:'material', title:`M_${i}`,
  }));
  return JSON.stringify({version:1,graph,report:{pendingImport:{
    original:{archiveAssetId:ARCHIVE_ID},
    report:{catalog,issues:[{message:'缺少材质依赖'}]},
  }}});
}

test('large material drafts update through shared resources and restore from ZIP with their pending import archive', async () => {
  const content = materialContent('材'), nextContent = materialContent('质');
  assert.ok(new TextEncoder().encode(content).byteLength > 200_000);
  const material = createResource('webgl',{id:'material_one', content, language:'material'});
  const origin = project();
  origin.resources.push(material);
  origin.home.modules.push(createHomeModule('content',{block:resourceReferenceBlock(material,{id:'home_preview'})}));
  const state = applyOperations(origin,[
    {kind:'page:add', page:createPage('文档',{blocks:[resourceReferenceBlock(material,{id:'page_preview'})]})},
  ]);
  const update = compileAction(state,'resource.update',{resourceId:material.id,patch:{content:nextContent}});
  const saved=applyOperations(state,update.ops);
  const original=(await createPortableZip([{path:'Content/M_Test.uasset',blob:'fixture asset'}])).blob;
  const {blob}=await prepareLocalBackup({project:saved,assets:[{
    id:ARCHIVE_ID,name:'original.zip',mime:'application/zip',size:original.size,blob:original,
  }]});
  const {project:restored,assets}=await readProjectBackup(blob);
  assert.equal(restored.resources[0].content,nextContent);
  assert.equal(restored.pages[0].blocks[0].content,nextContent);
  assert.equal(restored.home.modules.at(-1).block.content,nextContent);
  assert.equal(assets[0].id,ARCHIVE_ID);
  assert.deepEqual(await assets[0].blob.arrayBuffer(),await original.arrayBuffer());
});

test('large material data survives edits to an independent preview block and a home draft', () => {
  const content = materialContent('材'), nextContent = materialContent('质');
  assert.ok(content.length>100_000);
  const origin = project();
  origin.pages.push(createPage('独立材质',{id:'page',blocks:[createBlock('webgl',{id:'preview',content,language:'material'})]}));
  origin.home.modules.push(createHomeModule('content',{block:{type:'webgl',id:'home_preview',content,language:'material'}}));
  const state = validateProject(origin);
  const home = structuredClone(state.home);
  home.modules.at(-1).block.content = nextContent;
  const result = applyOperations(state,[
    {kind:'block:update',pageId:'page',id:'preview',patch:{content:nextContent},expected:{content}},
    {kind:'home:replace',home,expected:state.home},
  ]);
  assert.equal(result.pages[0].blocks[0].content,nextContent);
  assert.equal(result.home.modules.at(-1).block.content,nextContent);
});

test('oversized code still fails and the material budget counts UTF-8 bytes', () => {
  const code = 'x'.repeat(100_001);
  assert.throws(() => createResource('webgl',{content:code,language:'javascript'}),/100000/);
  const origin = project();
  origin.pages.push(createPage('代码',{blocks:[createBlock('code',{content:code,language:'material'})]}));
  assert.throws(() => validateProject(origin),/100000/);
  const existing = project();
  existing.resources.push(createResource('webgl',{id:'plain_preview',content:'',language:'javascript'}));
  assert.throws(() => compileAction(existing,'resource.update',{resourceId:'plain_preview',patch:{content:code}}),/100000/);
  const tooLarge = JSON.stringify({version:1,graph:null,report:{reason:'材'.repeat(160_000)}});
  assert.throws(() => createResource('webgl',{content:tooLarge,language:'material'}),/UTF-8/);
});
