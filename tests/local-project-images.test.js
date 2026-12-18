import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalProject} from '../public/wiki-demo.js';
import {createBlock,createPage} from '../public/core/wiki.js';
import {createHomeModule,createDefaultHome} from '../public/core/home.js';
import {createResource} from '../public/core/resources.js';
import {prepareLocalSmartTableImport} from '../public/core/resource-import.js';
import {validateProject} from '../public/core/operations.js';
import {collectFolderImages,pendingFolderImages} from '../public/local-project-images.js';
import {prepareLocalBackup,readProjectBackup,migrateServerToLocal} from '../public/project-transfer.js';

const gif=new Blob([Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64')],{type:'image/gif'});
const image='/assets/diagram.gif';
const attachment='/api/projects/local/assets/a_'+'9'.repeat(32);
function tableWithFiles(){
  const resource=createResource('smartTable',{name:'标记'});
  const table=resource.smartTable.tables[0];
  table.fields.push({id:'note',type:'richText',title:'说明'},{id:'files',type:'attachment',title:'附件'});
  table.records.push({id:'note1',values:{
    note:{format:'wenshu-rich-text',nodes:[image,{tag:'img',src:image,alt:image}]},
    files:[{url:attachment,name:'示例.gif',mime:'image/gif',size:gif.size}],
  }});
  return resource;
}

test('bundled, table and home images become portable originals while code and shared definitions stay intact',async()=>{
  const url='https://example.org/source.gif?download=abc';
  const literal='[链接][shared] `![代码]('+url+')`\n\n[shared]: '+url+' "说明"';
  const project=validateProject({...createLocalProject(),resources:[tableWithFiles()],
    home:{...createDefaultHome(),modules:[...createDefaultHome().modules,createHomeModule('content',{block:createBlock('image',{url:image+'?width=20#part'})})]},
    pages:[createPage('图片',{blocks:[createBlock('markdown',{content:'![图][shared] '+literal})]})]});
  const calls=[];
  const result=await collectFolderImages(project,[],{read:async key=>{calls.push(key);return gif;}});
  assert.deepEqual(calls.sort(),[image,attachment,url].sort());
  assert.equal(result.assets.length,3);
  assert.equal(pendingFolderImages(result.project,result.assets),0);
  assert.equal(pendingFolderImages(project),3);
  const first=result.project.pages[0].blocks[0].content;
  assert.equal(first,'![图](<'+result.mapping.get(url)+'> "说明") '+literal);
  const values=result.project.resources[0].smartTable.tables[0].records.at(-1).values;
  assert.equal(values.note.nodes[1].src,result.mapping.get(image));
  assert.equal(values.note.nodes[1].alt,image);
  assert.equal(values.files[0].url,result.mapping.get(attachment));
  assert.equal(result.project.home.modules.at(-1).block.url,result.mapping.get(image)+'?width=20#part');
  const queued=await collectFolderImages(project,result.assets,{read:()=>{calls.push('unexpected');}});
  assert.equal(calls.length,3);
  assert.deepEqual(queued.project,result.project);
  const {blob}=await prepareLocalBackup(result);
  const restored=await readProjectBackup(blob);
  assert.deepEqual(restored.project,result.project);
  assert.equal(restored.assets.length,3);
});

test('a denied or invalid image stays linked without losing valid copies or ignoring integrity checks',async()=>{
  const resource=tableWithFiles();
  resource.smartTable.tables[0].records.at(-1).values.files[0].sha256='0'.repeat(64);
  const project=validateProject({...createLocalProject(),resources:[resource],
    pages:[createPage('未完成',{blocks:[createBlock('image',{url:'https://example.org/bad.gif'}),
      createBlock('image',{url:'https://example.org/private.gif'})]})]});
  const result=await collectFolderImages(project,[],{read:async url=>{
    if(url.endsWith('bad.gif'))return new Blob(['not an image'],{type:'image/gif'});
    if(url.endsWith('private.gif'))throw new Error('denied');
    return gif;
  }});
  assert.equal(result.assets.length,1);
  assert.equal(pendingFolderImages(result.project,result.assets),3);
  assert.deepEqual(result.project.pages,project.pages);
  assert.equal(result.project.resources[0].smartTable.tables[0].records.at(-1).values.files[0].url,attachment);
});

test('standalone smart tables retain the download URL until the directory writer can read the original',async()=>{
  const repository={listAssetMetadata:async()=>[]};
  const result=await prepareLocalSmartTableImport(tableWithFiles(),repository,'folder',{directory:true});
  const id='a_'+'9'.repeat(32);
  assert.deepEqual(result.missingAssetIds,[id]);
  assert.equal(result.resource.smartTable.tables[0].records.at(-1).values.files[0].url,'local-asset:'+id);
  const project=validateProject({...createLocalProject(),id:'folder',resources:[result.resource]});
  const importedSources=new Map(result.imageSources);
  const copies=await collectFolderImages(project,[],{read:async url=>url===attachment?gif:null,importedSources});
  assert.deepEqual(copies.assets.map(x=>x.id),[id]);
  const recovered=await collectFolderImages(project,[],{read:async()=>null,recover:async key=>copies.assets.find(a=>a.id===key)});
  assert.deepEqual(recovered.assets,copies.assets);
});

test('server migration keeps the source until the directory has verified every image',async()=>{
  const project=validateProject({...createLocalProject(),id:'source',
    pages:[createPage('图片',{blocks:[createBlock('image',{url:'https://example.org/file.gif'})]})]});
  const {blob}=await prepareLocalBackup({project,assets:[]});
  let saved,deleted=false,allowed=false;
  const fetchImpl=async(url,options={})=>{
    if(url.endsWith('/export-ticket'))return Response.json({url:'/api/projects/source/export'});
    if(url.endsWith('/export'))return new Response(blob);
    if(options.method==='DELETE'){deleted=true;return Response.json({});}
    throw Error(url);
  };
  const localRepository={
    async createDirectory({project,assets}){
      const result=await collectFolderImages({...project,id:'destination'},assets,{read:async()=>allowed?gif:null});
      saved=result;
      return {id:'destination',directoryOnly:true,pendingImages:pendingFolderImages(result.project,result.assets),
        imageCopies:{mapping:result.mapping,additions:result.additions}};
    },
    async exportBundle(){return saved;},
  };
  const session={isShared:true,writable:true,pending:[],localRepository,room:{projectId:'source'},async openLocalProject(){}};
  const migrate=()=>migrateServerToLocal({session,fetchImpl,folderHandle:{}});
  await assert.rejects(migrate(),/1 张图片未存入文件夹/);
  assert.equal(deleted,false);
  assert.deepEqual(saved.project.pages,project.pages);
  allowed=true;
  await migrate();
  assert.equal(deleted,true);
  assert.equal(saved.assets.length,1);
});
