import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {projectRecordPath} from '../server/project-paths.js';
import {createApp} from '../server/app.js';
import {createPage} from '../public/core/wiki.js';
import {createResource,resourceReferenceBlock} from '../public/core/resources.js';
import {createWorkbook} from '../public/core/spreadsheet.js';
import {workbookToNative,nativeToWorkbook} from '../public/core/spreadsheet-adapter.js';
import {setCellInputs} from '../public/core/spreadsheet-edit.js';

// A generated 4x4 RGBA PNG; fixture has independently computed PNG chunk CRCs.
const icon='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAEklEQVR4nGMwrEj6j4wZSBcAAEMgIKEfVqO2AAAAAElFTkSuQmCC';
function workbookFixture(){
 const source=createWorkbook();
 source.sheets[0].cells={A1:{value:'文枢'},A2:{value:4},B2:{value:null,formula:'=SUM(A2:A2)',cachedValue:4}};
 const snapshot=workbookToNative(source);
 snapshot.styles.special={ff:'Noto Sans SC',fs:16,bd:{b:{s:1,cl:{rgb:'#317862'}}}};
 snapshot.sheets.sheet1.cellData[0][0].s='special';
 snapshot.sheets.sheet1.freeze={startRow:1,startColumn:-1,xSplit:0,ySplit:1};
 snapshot.resources=[
  {name:'SHEET_DEFINED_NAME_PLUGIN',data:''},
  {name:'SHEET_CONDITIONAL_FORMATTING_PLUGIN',data:''},
  {name:'SHEET_FILTER_PLUGIN',data:JSON.stringify({sheet1:{ref:{startRow:0,startColumn:0,endRow:1,endColumn:1},filterColumns:[]}})},
  {name:'CUSTOM_UNLOADED_RESOURCE',data:'{"keep":"原样保留"}'},
 ];
 return nativeToWorkbook(snapshot,'sheet1');
}

test('image icons and native workbooks survive real API edits, portable restoration, policy selection and server restart',async t=>{
 const directory=await mkdtemp(path.join(tmpdir(),'wenshu-v114-roundtrip-'));
 let app=await createApp({dataDir:directory});
 t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
 const request=async(route,{body,raw,token,method=body===undefined&&raw===undefined?'GET':'POST'}={})=>fetch(`http://127.0.0.1:${app.port}${route}`,{
  method,headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body!==undefined?{'Content-Type':'application/json'}:raw!==undefined?{'Content-Type':'application/zip'}:{})},
  ...(body!==undefined?{body:JSON.stringify(body)}:raw!==undefined?{body:raw}:{}),
 });
 async function json(route,options,status=200){const response=await request(route,options),body=await response.json();assert.equal(response.status,status,JSON.stringify(body));return body;}
 const workbook=workbookFixture();
 const resource=createResource('spreadsheet',{id:'resource_sheet',name:'高级表格',workbook});
 const page=createPage('图标与表格',{id:'page_icons',icon,blocks:[resourceReferenceBlock(resource,{id:'block_sheet'})]});
 const source=await json('/api/projects',{body:{name:'跨模块保存',nickname:'测试者',accessMode:'open',pages:[page],resources:[resource]}},201);
 assert.equal(source.project.pages[0].icon,icon);
 const changed=setCellInputs(workbook,'sheet1',[['A2','7']]);
 await json(`/api/v1/projects/${source.project.id}/operations`,{token:source.token,body:{requestId:'native-save',expectedRevision:0,ops:[{kind:'resource:update',resourceId:resource.id,patch:{workbook:changed},expected:{workbook}}]}});
 const saved=await json(`/api/projects/${source.project.id}`,{token:source.token});
 assert.deepEqual(saved.project.resources[0].workbook,changed);
 assert.deepEqual(saved.project.pages[0].blocks[0].workbook,changed);
 assert.equal(saved.project.pages[0].icon,icon);
 await json(`/api/v1/projects/${source.project.id}/actions`,{token:source.token,body:{requestId:'image-icon-action',expectedRevision:saved.project.revision,action:'page.update',args:{pageId:page.id,patch:{icon}}}});
 const backup=await request(`/api/projects/${source.project.id}/export`,{token:source.token});
 assert.equal(backup.status,200);assert.equal(backup.headers.get('content-type'),'application/zip');
 const prepared=await json('/api/project-imports',{raw:Buffer.from(await backup.arrayBuffer())},201);
 const restored=await json(`/api/project-imports/${prepared.importId}/commit`,{token:prepared.token,body:{name:'恢复的工程',nickname:'恢复者',accessMode:'public-read',password:'new-editor-secret'}},201);
 assert.notEqual(restored.project.id,source.project.id);
 assert.equal(restored.access.mode,'public-read');
 assert.equal(restored.project.pages[0].icon,icon);
 assert.deepEqual(restored.project.resources[0].workbook,changed);
 assert.deepEqual(restored.project.pages[0].blocks[0].workbook,changed);
 await app.close();app=await createApp({dataDir:directory});
 const reader=await json(`/api/projects/${restored.project.id}/join`,{body:{nickname:'免密访客',role:'reader'}});
 assert.equal(reader.role,'reader');
 assert.deepEqual(workbookToNative(reader.project.resources[0].workbook),workbookToNative(changed));
 assert.equal(reader.project.pages[0].icon,icon);
 const denied=await request(`/api/v1/projects/${restored.project.id}/operations`,{token:reader.token,body:{requestId:'reader-edit',expectedRevision:0,ops:[{kind:'page:update',pageId:page.id,patch:{icon:'❌'}}]}});
 assert.equal(denied.status,403);await denied.arrayBuffer();
 const original=await json(`/api/projects/${source.project.id}/join`,{body:{nickname:'原工程',role:'editor'}});
 assert.deepEqual(original.project.resources[0].workbook,changed);
 const record=JSON.parse(await readFile(projectRecordPath(directory, restored.project.id),'utf8'));
 assert.equal(record.accessMode,'public-read');assert.equal(record.readerPassword,null);
 assert.equal(record.project.pages[0].icon,icon);assert.deepEqual(record.project.resources[0].workbook.native,changed.native);
});
