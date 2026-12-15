import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalProject} from '../public/wiki-demo.js';
import {createResource,resourceToBlock} from '../public/core/resources.js';
import {createPage} from '../public/core/wiki.js';
import {createTypedPageOperations,resolveTypedPage} from '../public/core/typed-pages.js';
import {applyOperations,validateProject} from '../public/core/operations.js';
import {collectProjectResources} from '../public/core/resource-index.js';
import {compileAction,getActionCatalog} from '../public/automation-actions.js';
import {prepareProjectImport,importMarkdown} from '../public/wiki-import.js';
import {pageToMarkdown} from '../public/wiki-render.js';
import {prepareLocalBackup,readProjectBackup} from '../public/project-transfer.js';
import {parseStandaloneResourceFile,exportStandaloneResource} from '../public/resource-import.js';
import {applySmartDocumentOperations,normalizeSmartDocument} from '../public/core/smart-document.js';

test('smartTable is a canonical independent resource and dedicated page with shared references',()=>{
 const original=createLocalProject(), resource=createResource('smartTable',{id:'smart',name:'自定义表名'});
 let project=applyOperations(original,[{kind:'resource:add',resource},...createTypedPageOperations('smartTable','自定义页面',{id:'smart_page',resourceId:'smart'}, {...original,resources:[resource]}).operations]);
 project=applyOperations(project,[{kind:'page:add',page:createPage('引用页',{id:'plain',blocks:[resourceToBlock(resource,{id:'embedded'})]})}]);
 assert.equal(resolveTypedPage(project,project.pages[0]).resource.type,'smartTable');
 assert.deepEqual(project.pages[0].blocks,[]);assert.deepEqual(project.pages[1].blocks[0].smartTable,resource.smartTable);
 const entries=collectProjectResources(project).filter(r=>r.kind==='smartTable');assert.equal(entries.length,1);assert.equal(entries[0].locations.length,2);
 assert.throws(()=>applyOperations(project,[{kind:'resource:remove',resourceId:'smart'}]),/引用/);
 const changed=structuredClone(resource.smartTable);changed.tables[0].title='新的数据表';
 const after=applyOperations(project,[{kind:'resource:update',resourceId:'smart',patch:{smartTable:changed},expected:{smartTable:resource.smartTable}}],{actor:'作者'});
 assert.equal(after.pages[0].updatedBy,'作者');assert.equal(after.pages[1].blocks[0].smartTable.tables[0].title,'新的数据表');
 assert.throws(()=>applyOperations(after,[{kind:'resource:update',resourceId:'smart',patch:{smartTable:resource.smartTable},expected:{smartTable:resource.smartTable}}]),/修改|预期|冲突/);
 assert.equal(original.resources,undefined);assert.deepEqual(validateProject(after),after);
});

test('smartTable action schemas and JSON, Markdown and ZIP transfers preserve canonical documents and remap sources',async()=>{
 const original=createLocalProject(),created=compileAction(original,'page.create',{id:'smart_page',kind:'smartTable',title:'用户标题'});
 assert.deepEqual(created.ops.map(op=>op.kind),['resource:add','page:add']);
 const resource=created.ops[0].resource;
 const [table]=resource.smartTable.tables,[view]=table.views;
 resource.smartTable=applySmartDocumentOperations(resource.smartTable,[
  {type:'field:add',tableId:table.id,field:{id:'review',title:'复核',type:'text'}},
  {type:'field:add',tableId:table.id,field:{id:'archived_on',title:'存档日期',type:'date'}},
  {type:'field:add',tableId:table.id,field:{id:'identity',title:'身份证号',type:'idCard'}},
  {type:'table:add',table:{id:'archive',title:'归档',fields:[{id:'stamp',title:'日期',type:'date'},{id:'note',title:'备注',type:'text'},
   {id:'repeat',title:'标记重复值',type:'duplicateMark',duplicateMarkSettings:{sourceFieldId:'note',mode:'exceptLast',indexFieldId:'stamp'}},
   {id:'amount',title:'金额',type:'currency'},
   {id:'running',title:'数据累加',type:'accumulation',accumulationSettings:{valueFieldId:'amount',indexFieldId:'stamp',groupFieldId:'note'}}],
   records:[],views:[{id:'grid',title:'归档',type:'grid'}]}},
  {type:'field:add',tableId:table.id,field:{id:'archive_flow',title:'存档',type:'button',buttonSettings:{
   label:'存档',color:'teal',successMessage:'',enabled:false,
   conditions:[{fieldId:'review',operator:'notEmpty'}],
   action:{type:'sequence',steps:[
    {type:'addRecord',tableId:'archive',updates:[{fieldId:'stamp',currentTime:true}]},
    {type:'updateRecord',updates:[{fieldId:'archived_on',sourceFieldId:'stamp',sourceStep:2}]},
    {type:'updateRecord',tableId:'archive',scope:{type:'matching',conditions:[{fieldId:'stamp',operator:'notEmpty'}]},
     updates:[{fieldId:'note',value:'已归档'}]},
    {type:'findRecords',tableId:'archive',scope:{type:'matching',conditions:[{fieldId:'stamp',operator:'eq',sourceFieldId:'stamp',sourceStep:2}]},
     fieldIds:['stamp','note'],onEmpty:'stop'},
    {type:'updateRecord',tableId:'archive',scope:{type:'step',sourceStep:5},updates:[{fieldId:'note',value:'已复核'}]},
   ]},
  }}},
  {type:'view:update',tableId:table.id,viewId:view.id,patch:{options:{...view.options,
   fieldGroups:[{id:'tracking',title:'追踪',fieldIds:['review'],collapsed:true,headerColor:'#F4D96A'}],
  }}},
 ]);
 const [main,archive]=resource.smartTable.tables;
 main.fields.push(
  {id:'age',title:'年龄',type:'idCardExtract',idCardExtractSettings:{sourceFieldId:'identity',part:'age'}},
  {id:'review_note',title:'复核建议',type:'aiGenerated',aiGeneratedSettings:{outputType:'text',
   prompt:[{type:'text',text:'总结 '},{type:'field',fieldId:'review'}],autoUpdate:true}},
 );
 main.records.push({id:'old_review',values:{review:'待确认',review_note:'已保存的建议'}});
 archive.fields.push({id:'elapsed',title:'工龄',type:'tenure',tenureSettings:{dateFieldId:'stamp'}});
 resource.smartTable=normalizeSmartDocument(resource.smartTable);
 const migratedTable=resource.smartTable.tables[0];
 assert.equal(migratedTable.fields.find(field=>field.id==='review_note').type,'longText');
 assert.equal(migratedTable.records.find(record=>record.id==='old_review').values.review_note,'已保存的建议');
 const source=applyOperations(original,created.ops);
 assert.ok(getActionCatalog().find(action=>action.name==='resource.create').parameters.properties.type.enum.includes('smartTable'));
 const imported=prepareProjectImport(source,source),destination=applyOperations(source,imported.operations??imported.ops);
 assert.equal(destination.resources.length,2);assert.notEqual(destination.pages.at(-1).resourceId,source.pages[0].resourceId);
 assert.deepEqual(destination.resources.at(-1).smartTable,source.resources[0].smartTable);
 const markdown=importMarkdown(pageToMarkdown(source.pages[0],source),'smart.md',original),roundtrip=applyOperations(original,markdown.operations??markdown.ops);
 assert.equal(roundtrip.pages[0].kind,'smartTable');assert.deepEqual(roundtrip.resources[0].smartTable,source.resources[0].smartTable);
 const standalone=parseStandaloneResourceFile('存档.wenshu-resource.json',exportStandaloneResource(source.resources[0]));
 assert.deepEqual(standalone.smartTable,source.resources[0].smartTable);
 const restored=await readProjectBackup((await prepareLocalBackup({project:source,assets:[]})).blob);assert.deepEqual(restored.project,source);
});

test('smartTable standalone and editor JSON imports preserve complete data and reject unreconciled draft inputs',()=>{
 const source=createResource('smartTable',{id:'original_smart',name:'原资料名'});
 const imported=parseStandaloneResourceFile('记录.json',JSON.stringify(source.smartTable));assert.equal(imported.type,'smartTable');assert.deepEqual(imported.smartTable,source.smartTable);assert.notEqual(imported.id,source.id);
 const restored=parseStandaloneResourceFile('记录.wenshu-resource.json',exportStandaloneResource(source));assert.equal(restored.name,'原资料名');assert.deepEqual(restored.smartTable,source.smartTable);
 assert.throws(()=>parseStandaloneResourceFile('草稿.json',JSON.stringify({format:'wenshu-smart-draft',document:source.smartTable,pending:[{raw:'未通过的输入'}]})),/未提交|草稿/);
 assert.throws(()=>parseStandaloneResourceFile('配置草稿.json',JSON.stringify({format:'wenshu-smart-draft',document:source.smartTable,pending:[],drafts:{panel:{kind:'field',inputs:[{value:'还没确定的字段名称'}]}}})),/未提交|草稿/);
 assert.throws(()=>parseStandaloneResourceFile('缺少文档.json',JSON.stringify({format:'wenshu-smart-draft',pending:[]})),/文档|缺少/);
 assert.throws(()=>parseStandaloneResourceFile('损坏.json',JSON.stringify({...source.smartTable,tables:[]})),/表|列表|项|数组|数量/);
});



