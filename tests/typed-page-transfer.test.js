import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOperations, validateProject } from '../public/core/operations.js';
import { createPage, createBlock } from '../public/core/wiki.js';
import { createTypedPageOperations } from '../public/core/typed-pages.js';
import { importMarkdown, prepareProjectImport } from '../public/wiki-import.js';
import * as wikiImport from '../public/wiki-import.js';
import { pageToMarkdown } from '../public/wiki-render.js';
import { prepareLocalBackup, readProjectBackup } from '../public/project-transfer.js';

const DATE='2026-11-01T00:00:00.000Z';
function project(){ return validateProject({id:'source',name:'项目',revision:0,createdAt:DATE,updatedAt:DATE,documents:[{id:'existing_graph',name:'已有图',mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}],pages:[]}); }
function legacyGraphPage(){return createPage('旧图页',{id:'graph',kind:'graph',docId:'existing_graph',summary:'摘要',icon:'📒',createdAt:DATE,updatedAt:DATE});}
function fixture(){let value=project();value=applyOperations(value,createTypedPageOperations('spreadsheet','表格页面',{id:'spreadsheet',summary:'摘要',icon:'📒',createdAt:DATE,updatedAt:DATE},value).operations);value.pages.push(legacyGraphPage());value.resources[0].workbook.sheets[0].cells.A1={value:42};value.resources[0].updatedBy='源作者';value.resources[0].createdAt=DATE;value.resources[0].updatedAt=DATE;value.pages[1].archived=true;value.pages[0].updatedBy='页作者';value.pages[0].updatedAt=DATE;return validateProject(value);}

test('JSON append remaps typed page sources and keeps archived metadata and canonical data',()=>{
 const source=fixture(), target=structuredClone(source), imported=prepareProjectImport(source,target), saved=applyOperations(target,imported.ops);
 for(const old of source.pages){const next=imported.pages.find(p=>p.title===old.title);assert.notEqual(next.id,old.id);assert.equal(next.kind,old.kind);assert.equal(next.archived,old.archived);if(old.resourceId){assert.notEqual(next.resourceId,old.resourceId);assert.deepEqual(saved.resources.find(r=>r.id===next.resourceId).workbook,source.resources[0].workbook);}else{assert.notEqual(next.blocks[0].docId,old.blocks[0].docId);assert.ok(saved.documents.some(d=>d.id===next.blocks[0].docId));}}
 assert.equal(saved.resources.length,2);assert.equal(saved.documents.length,2);
});
for(const kind of ['spreadsheet','graph'])test(`${kind} Markdown contains a portable canonical snapshot and imports atomically`,()=>{
 const source=fixture(), old=kind==='graph'?legacyGraphPage():source.pages.find(p=>p.kind===kind), markdown=pageToMarkdown(old,source), imported=importMarkdown(markdown,'page.md',source);
 assert.match(markdown,/linkweave:source/);assert.equal(imported.page.kind,kind==='graph'?'document':kind);assert.equal(imported.page.blocks.length,kind==='graph'?1:0);assert.equal(imported.page.archived,old.archived);assert.equal(imported.page.summary,old.summary);assert.equal(imported.page.updatedBy,old.updatedBy);
 assert.ok(Array.isArray(imported.ops));const saved=applyOperations(source,imported.ops);assert.equal(saved.pages.length,3);
 if(kind==='spreadsheet'){assert.notEqual(imported.page.resourceId,old.resourceId);assert.deepEqual(imported.resources[0].workbook,source.resources[0].workbook);assert.equal(imported.resources[0].updatedBy,'源作者');assert.equal(imported.resources[0].updatedAt,DATE);}else{assert.notEqual(imported.page.blocks[0].docId,old.docId);assert.deepEqual(imported.documents[0].graph,source.documents.find(d=>d.id===old.docId).graph);}
 const missing=markdown.replace(/^<!-- linkweave:source .*-->\n?/m,'');assert.throws(()=>importMarkdown(missing,'missing.md',source),/快照|资料|来源/);
 const before=structuredClone(source);assert.throws(()=>applyOperations(source,[...imported.ops,imported.ops.at(-1)]));assert.deepEqual(source,before);
});
test('portable ordinary block layout keeps intermediate spans and height without canonical layout pollution',()=>{
 const source=project();source.pages=[createPage('布局',{id:'layout',blocks:[createBlock('markdown',{content:'正文',span:7,height:321})]})];
 const imported=importMarkdown(pageToMarkdown(source.pages[0],source),'layout.md',source);assert.equal(imported.page.blocks[0].span,7);assert.equal(imported.page.blocks[0].height,321);
});
test('complete ZIP roundtrip preserves typed links, source authors and timestamps',async()=>{
 const source=fixture(), {blob}=await prepareLocalBackup({project:source,assets:[]}), restored=await readProjectBackup(blob);assert.deepEqual(restored.project,source);
});

test('workbook import to a new page creates a dedicated page with one canonical copy',async()=>{
 const source=fixture(),before=structuredClone(source);
 const {resource,warnings}=await wikiImport.prepareWorkbookFileImport(new File(['Item,Price\nAlpha,19\n'],'预算.csv'));
 assert.deepEqual(warnings,[]);
 const planned=wikiImport.prepareWorkbookImportPlacement(source,resource,{target:'new'});
 const saved=applyOperations(source,planned.operations),page=saved.pages.find(item=>item.id===planned.pageId);
 assert.equal(page.kind,'spreadsheet');assert.equal(page.title,'预算');assert.deepEqual(page.blocks,[]);
 assert.equal(page.resourceId,resource.id);assert.equal(saved.resources.length,source.resources.length+1);
 assert.equal(saved.resources.find(item=>item.id===page.resourceId).workbook.sheets[0].cells.B2.value,'19');
 assert.deepEqual(source,before);
});

test('workbook import can still stay independent or embed in an ordinary page, with typed destinations rejected',async()=>{
 const source=fixture(),page=createPage('正文',{id:'article'});source.pages.push(page);
 const {resource}=await wikiImport.prepareWorkbookFileImport(new File(['Item,Price\nAlpha,19\n'],'预算.csv'));
 const standalone=wikiImport.prepareWorkbookImportPlacement(source,resource,{target:'resource'});
 assert.equal(standalone.pageId,'');assert.equal(applyOperations(source,standalone.operations).pages.length,source.pages.length);
 const embedded=wikiImport.prepareWorkbookImportPlacement(source,resource,{target:'current',pageId:page.id});
 assert.equal(embedded.pageId,page.id);
 assert.equal(applyOperations(source,embedded.operations).pages.find(item=>item.id===page.id).blocks[0].resourceId,resource.id);
 assert.throws(()=>wikiImport.prepareWorkbookImportPlacement(source,resource,{target:'current',pageId:'spreadsheet'}),/正文页面/);
});
