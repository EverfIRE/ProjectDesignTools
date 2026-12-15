import test from 'node:test';
import assert from 'node:assert/strict';
import {createResource,resourceToBlock} from '../public/core/resources.js';
import {createPage} from '../public/core/wiki.js';
import {createLocalProject} from '../public/wiki-demo.js';
import {validateProject} from '../public/core/operations.js';
import {prepareLocalBackup,readProjectBackup,migrateServerToLocal,migrateLocalToServer} from '../public/project-transfer.js';

function bundle({references=false}={}){
 const resource=createResource('spreadsheet',{id:'canonical_table',name:'独立工作簿'});
 resource.workbook.sheets[0].cells.A1={value:null,formula:'=2+3',cachedValue:5};
 const project=validateProject({...createLocalProject(),id:'SOURCE',name:'迁移源',resources:[resource],
  pages:references?[createPage('引用页面',{id:'page',blocks:[resourceToBlock(resource,{id:'block',span:6,caption:'实例说明'})]})]:[]});
 return {project,assets:[]};
}

test('complete project ZIP roundtrip preserves independent resources and shared references',async()=>{
 const source=bundle({references:true}),restored=await readProjectBackup((await prepareLocalBackup(source)).blob);
 assert.deepEqual(restored.project,source.project);assert.equal(restored.project.pages[0].blocks[0].resourceId,'canonical_table');
});
test('server-to-local verification refuses to delete the source if an unreferenced resource was dropped',async()=>{
 const source=bundle(),archive=(await prepareLocalBackup(source)).blob;let deleted=0,stored;
 const repository={async importBundle(input){stored=structuredClone(input);stored.project.id='local_target';stored.project.resources=[];return {id:'local_target'};},async exportBundle(){return structuredClone(stored);}};
 const session={isShared:true,writable:true,pending:[],project:source.project,room:{projectId:'SOURCE',token:'test'},localRepository:repository,async openLocalProject(){assert.fail('must not switch after failed verification');}};
 const fetchImpl=async(url,options={})=>{
  if(options.method==='DELETE'){deleted++;return Response.json({deleted:true});}
  if(String(url).endsWith('/export-ticket'))return Response.json({url:'/api/projects/SOURCE/export?ticket=test'});
  return new Response(archive);
 };
 await assert.rejects(migrateServerToLocal({session,fetchImpl}),/校验失败.*源工程/);assert.equal(deleted,0);assert.ok(stored,'destination remains available for inspection');
});
test('local-to-server verification includes independent resources before removing the local source',async()=>{
 const source=bundle(),damaged=structuredClone(source);damaged.project.id='TARGET';damaged.project.resources=[];
 const targetArchive=(await prepareLocalBackup(damaged)).blob;let removed=0;
 const repository={async read(){return {version:1,project:source.project};},async exportBundle(){return structuredClone(source);},async remove(){removed++;}};
 const session={isShared:false,writable:true,status:'local',activeLocalProjectId:'SOURCE',project:source.project,localRepository:repository,async flushLocalWrites(){},enter(){assert.fail('must not switch after failed verification');}};
 const transport={async upload(){return {importId:'ticket'};},async commit(){return {project:damaged.project,token:'test'};}};
 const fetchImpl=async url=>String(url).endsWith('/export-ticket')?Response.json({url:'/api/projects/TARGET/export?ticket=test'}):new Response(targetArchive);
 await assert.rejects(migrateLocalToServer({session,fields:{name:'目标'},transport,fetchImpl}),/校验失败.*原本地工程仍保留/);assert.equal(removed,0);
});
