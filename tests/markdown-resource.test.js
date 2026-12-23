import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalProject} from '../public/wiki-demo.js';
import {createPage,createBlock} from '../public/core/wiki.js';
import {planMarkdownResources} from '../public/core/markdown-resource.js';
import {applyOperations,validateProject} from '../public/core/operations.js';
import {compileAction} from '../public/core/automation-actions.js';
import {collectProjectResources,filterResources} from '../public/core/resource-index.js';
import {prepareResourceEmbedding,resolveResource,resourceURL} from '../public/resource-actions.js';
import {renderWikiSidebar} from '../public/wiki-frame.js';
import {projectToMarkdown} from '../public/wiki-render.js';
import {importMarkdown,prepareProjectImport} from '../public/wiki-import.js';
import {createHomeModule} from '../public/core/home.js';

const source={name:'交接说明.MD',text:'# 交接\n\n## 步骤\n\n按指引领取资料。'};
const example=()=>applyOperations(createLocalProject(),[{kind:'page:add',page:createPage('入口',{id:'entry'})}]);
const library=p=>collectProjectResources(p).filter(r=>r.kind==='markdown');
test('same Markdown source stays one editable document through UI, inline, home, reload, archive and restore',()=>{
  const initial=example();
  const plan=planMarkdownResources([source,source],initial,{targetPageId:'entry'});
  assert.equal(plan.pages.length,1);
  const id=plan.pages[0].id;
  let saved=applyOperations(initial,plan.ops);
  const [item]=library(saved);
  assert.equal(item.pageId,id);
  assert.equal(item.locations.length,1);
  assert.equal(saved.pages[0].blocks[0].type,'pageLink');
  assert.equal(saved.pages[0].blocks[0].pageId,id);
  assert.equal(filterResources(library(saved),{query:'交接说明 领取资料'}).length,1);
  assert.equal(collectProjectResources(saved,{targetId:item.id})[0].pageId,id);
  assert.equal(resourceURL({project:saved,isShared:true},item).endsWith('#/page/'+id),true);
  const embedding=prepareResourceEmbedding(saved,item);
  assert.equal(embedding.block.type,'pageLink');
  assert.equal(embedding.block.pageId,id);
  assert.deepEqual(embedding.operations,[]);
  const home=structuredClone(saved.home);
  home.modules.push(createHomeModule('content',{block:embedding.block}));
  saved=applyOperations(saved,[{kind:'home:replace',home,expected:saved.home},
    {kind:'block:add',pageId:'entry',block:createBlock('markdown',{content:'[['+id+'|参考]]'})},
    {kind:'page:update',pageId:id,patch:{title:'改名后'}},
    {kind:'page:add',page:createPage('保留子页面',{parentId:id,id:'child'})}]);
  saved=validateProject(JSON.parse(JSON.stringify(saved)));
  assert.equal(library(saved)[0].title,'改名后');
  assert.equal(library(saved)[0].locations.length,3);
  const nav=renderWikiSidebar(saved);
  assert.ok(!nav.includes('data-tree-page="'+id+'"'));
  assert.match(nav,/data-tree-page="child"/);
  const repeat=planMarkdownResources([source],saved);
  assert.equal(repeat.references[0].id,id);
  assert.equal(repeat.ops.length,0);
  const archived=applyOperations(saved,[{kind:'page:store',pageId:id}]);
  assert.equal(library(archived).length,0);
  assert.throws(()=>resolveResource(archived,item),/归档/);
  assert.throws(()=>prepareResourceEmbedding(archived,item),/归档/);
  assert.equal(library(applyOperations(archived,[{kind:'page:unstore',pageId:id}]))[0].pageId,id);
});
test('API supports resource imports with explicit conflict handling and legacy ordinary pages',()=>{
  const initial=example(),args={asResource:true,source:source.text,filename:source.name,targetPageId:'entry'};
  const imported=compileAction(initial,'import.markdown',args);
  const saved=applyOperations(initial,imported.ops);
  const [id]=imported.result.pageIds;
  assert.equal(saved.pages[0].blocks[0].pageId,id);
  assert.equal(library(saved)[0].pageId,id);
  const changed={...args,source:'不同内容'};
  assert.throws(()=>compileAction(saved,'import.markdown',changed),/同名/);
  const another=compileAction(saved,'import.markdown',{...changed,confirmSameName:true});
  assert.equal(library(applyOperations(saved,another.ops)).length,2);
  assert.equal(compileAction(saved,'import.markdown',args).ops.length,1);
  assert.throws(()=>planMarkdownResources([source],saved,{targetPageId:id}),/自身/);
  assert.throws(()=>planMarkdownResources([{...source,name:'../readme.md'}],saved),/有效文件名/);
  const regular=importMarkdown(source.text,source.name,initial);
  assert.equal(library(applyOperations(initial,regular.ops)).length,0);
  for(const transfer of [importMarkdown(projectToMarkdown(saved),'项目.md',initial),prepareProjectImport({format:'linkweave-project',version:2,project:saved},initial)]){
    const result=applyOperations(initial,transfer.ops);
    const [record]=library(result);
    assert.ok(record.pageId!==id);
    assert.equal(record.locations.length,1);
    assert.equal(record.location,source.name);
  }
});

test('positioned automation references keep order and copies do not impersonate the original file', async()=>{
 const {searchPages}=await import('../public/core/wiki.js');
 const initial=applyOperations(example(),['start','end'].map(id=>({kind:'block:add',pageId:'entry',block:createBlock('markdown',{id,content:id})})));
 const args={asResource:true,targetPageId:'entry',afterId:'start',files:[source,{name:'第二份.md',text:'# 检查项\n\n核对内容'},source]};
 const plan=compileAction(initial,'import.markdown',args);
 assert.equal(plan.result.createdPageIds.length,2);
 const project=applyOperations(initial,plan.ops);
 const blocks=project.pages[0].blocks;
 assert.deepEqual(blocks.map(b=>b.id),['start',...plan.result.blockIds,'end']);
 assert.deepEqual(blocks.slice(1,3).map(b=>b.pageId),plan.result.pageIds);
 const [pageId]=plan.result.pageIds;
 const renamed=applyOperations(project,[{kind:'page:update',pageId,patch:{title:'当前标题'}}]);
 const copy=applyOperations(renamed,compileAction(renamed,'page.duplicate',{pageId,id:'copy'}).ops);
 assert.equal(copy.pages.find(p=>p.id==='copy').markdownFile,undefined);
 assert.deepEqual(searchPages(copy,'交接说明.md').map(r=>r.page.id),[pageId]);
 assert.equal(library(copy).length,2);
 assert.throws(()=>compileAction(copy,'import.markdown',{...args,asResource:false}),/asResource/);
 assert.throws(()=>compileAction(copy,'import.markdown',{...args,afterId:'removed'}),/插入位置/);
 assert.throws(()=>compileAction(copy,'import.markdown',{files:args.files,asResource:true,afterId:'start'}),/targetPageId/);
 const repeat=compileAction(copy,'import.markdown',args);
 assert.deepEqual(repeat.result.createdPageIds,[]);
 assert.deepEqual(repeat.result.pageIds,plan.result.pageIds);
 assert.equal(repeat.ops.length,2);
});

test('same-name conflict preview distinguishes renamed, archived, trashed and proposed documents',()=>{
 const initial=example();
 const first=planMarkdownResources([source],initial);
 const pageId=first.pages[0].id;
 const saved=applyOperations(initial,[...first.ops,{kind:'page:update',pageId,patch:{title:'编辑后的标题'}}]);
 const different={name:'交接说明.md',text:'# 新标题\n\n改写的内容'};
 const pending=planMarkdownResources([different,{...different,text:'第三份'}],saved);
 const [a,b]=pending.pages;
 assert.deepEqual(pending.conflictDetails.get(a.id).map(p=>p.title),['编辑后的标题']);
 assert.deepEqual(pending.conflictDetails.get(b.id).map(p=>p.title),['编辑后的标题','新标题']);
 for(const op of [{kind:'page:store',pageId},{kind:'page:archive',pageId,archived:true}]){
  const project=applyOperations(saved,[op]);
  const again=planMarkdownResources([source],project);
  const [prior]=again.conflictDetails.get(again.pages[0].id);
  assert.equal(prior.archived,true);
  assert.equal(prior.vault,op.kind==='page:store');
  assert.notEqual(prior.id,again.pages[0].id);
 }
});

test('automatic Markdown routing distinguishes diagram markers, raw declarations and ordinary examples',()=>{
 const initial=example();
 const fence=(lang,content)=>'~~~'+lang+'\n'+content+'\n~~~';
 const flow='flowchart LR\nA-->B';
 for(const source of [flow,'graph TD\nA-->B',...['mermaid','Mermaid','mmd','diagram','{.mermaid}'].map(tag=>fence(tag,flow)),fence('flowchart LR','A-->B'),fence('graph','A-->B')]){
  const plan=planMarkdownResources([{name:'流程.md',text:source}],initial);
  assert.equal(plan.documents.length,1,source);
  assert.equal(plan.pages.length,0,source);
  assert.equal(plan.documents[0].graph.edges.length,1,source);
  assert.equal(plan.firstDocumentId,plan.documents[0].id);
 }
 for(const text of ['# Mermaid 示例\n\n- graph\n- flowchart LR','graph theory\n\nA sentence','pie recipes','序列图 mermaid',fence('js',flow),'~~~markdown\n```mermaid\n'+flow+'\n```\n~~~','~~~mermaid\n'+flow,'> ~~~mermaid\n> A-->B\n> ~~~']){
  const plan=planMarkdownResources([{name:'图表.md',text}],initial);
  assert.equal(plan.documents.length,0,text);
  assert.equal(plan.pages.length,1,text);
  assert.equal(plan.firstDocumentId,undefined);
 }
 const sequence=planMarkdownResources([{name:'时序.md',text:fence('sequenceDiagram','A->>B: hi')}],initial);
 assert.equal(sequence.documents[0].mode,'text');
 assert.equal(sequence.documents[0].source,'sequenceDiagram\nA->>B: hi');
});

test('Markdown graph files are reused without replacing edits and batch actions preserve page and graph order',()=>{
 const base=example(),file={name:'提审.md',text:'# 提审\n\n~~~mermaid\nflowchart LR\nA-->B\n~~~'};
 const args={asResource:true,targetPageId:'entry',files:[source,file]};
 const first=compileAction(base,'import.markdown',args);
 const project=applyOperations(base,first.ops);
 const id=first.result.documentIds[0];
 assert.deepEqual(first.result.createdDocumentIds,[id]);
 assert.equal(first.result.pageIds.length,1);
 assert.deepEqual(project.pages[0].blocks.map(b=>b.type),['pageLink','diagram']);
 assert.equal(project.pages[0].blocks[1].docId,id);
 const edited=applyOperations(project,[{kind:'doc:update',docId:id,patch:{name:'后续修订'}}]);
 const saved=validateProject(JSON.parse(JSON.stringify(edited)));
 const repeat=planMarkdownResources([file],saved);
 assert.equal(repeat.ops.length,0);
 assert.equal(repeat.references[0].name,'后续修订');
 assert.equal(filterResources(collectProjectResources(saved),{query:'提审.md'}).some(r=>r.docId===id),true);
 assert.equal(planMarkdownResources([{...file,text:'普通正文'}],saved).conflicts.length,1);
 const duplicate=compileAction(saved,'document.duplicate',{documentId:id,id:'copy'}).ops;
 assert.equal(applyOperations(saved,duplicate).documents.find(d=>d.id==='copy').markdownFile,undefined);
});
