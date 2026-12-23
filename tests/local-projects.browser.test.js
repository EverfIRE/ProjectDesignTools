import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChromium, connectCDP } from '../server/render-cdp.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
async function localProjectBrowser(t) {
  const root = fileURLToPath(new URL('../public/', import.meta.url));
  const address = '127.0.0.1';
  const server = http.createServer(async (request, response) => {
    if (request.url === '/local-test.html') { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><title>Local repository test</title>'); return; }
    const filename = path.resolve(root, '.' + new URL(request.url, 'http://localhost').pathname);
    if (!filename.startsWith(root)) { response.writeHead(403).end(); return; }
    try { response.setHeader('Content-Type', 'text/javascript'); response.end(await readFile(filename)); }
    catch { response.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '0.0.0.0', resolve));
  let child, cdp;
  t.after(async () => { cdp?.close(); await child?.dispose(); await new Promise(resolve => server.close(resolve)); });
  child = await launchChromium({ executable, selfHost: address, noSandbox: process.env.WENSHU_RENDER_NO_SANDBOX === '1' });
  cdp = await connectCDP(child.webSocketUrl, { timeoutMs: 20000 });
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url: `http://${address}:${server.address().port}/local-test.html` });
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  await evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function poll(){if(location.pathname==='/local-test.html'&&document.readyState==='complete')resolve();else if(Date.now()-start>5000)reject(new Error('Local fixture navigation failed'));else setTimeout(poll,20);}poll();})`);
  return evaluate;
}

test('creating with a directory persists its first version and auto-saves subsequent field changes', {skip:!executable,timeout:60000},async t=>{
  const evaluate=await localProjectBrowser(t);
  const result=await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const {ProjectSession}=await import('/session.js');
    const {createPage}=await import('/core/wiki.js');
    const root=await navigator.storage.getDirectory();
    const folder=await root.getDirectoryHandle('created-project',{create:true});
    const workspaceId='ws_'+'9'.repeat(64);
    const repository=await createLocalProjectRepository({workspaceId});
    const session=new ProjectSession({onLocalFolderStatus(){},onStatus(){}});
    session.workspace={workspaceId};session.localRepository=repository;
    const created=await session.createLocalProject({name:'Selected folder',folder});
    const read=async()=>JSON.parse(await (await (await folder.getFileHandle('manifest.json')).getFile()).text());
    const first=await read();
    let conflict;
    try{await repository.create({name:'Duplicate',folder});}catch(error){conflict=error.code;}
    const records=(await repository.list()).length;
    const applied=await session.commit([{kind:'page:add',page:createPage('Auto-saved folder',{id:'saved_page'})}]);
    if(!applied)throw Error('Project change was rejected');
    await session.flushLocalWrites();await session.localWriteStates.get(created.id).folderTail;
    const next=await read();
    const document=await (await folder.getDirectoryHandle('manifest')).getDirectoryHandle(next.generation);
    const project=JSON.parse(await (await (await document.getFileHandle('project.json')).getFile()).text());
    return {created:created.folderBound,first:first.name,next:project.pages[0]?.title,conflict,records};
  })()`);
  assert.deepEqual(result,{created:true,first:'Selected folder',next:'Auto-saved folder',conflict:'LOCAL_FOLDER_OCCUPIED',records:1});
});

test('a Markdown resource reopens from the directory with its edited content and original page reference', {skip:!executable,timeout:60000},async t=>{
  const evaluate=await localProjectBrowser(t);
  const result=await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const {createPage}=await import('/core/wiki.js');
    const {applyOperations}=await import('/core/operations.js');
    const {planMarkdownResources}=await import('/core/markdown-resource.js');
    const {collectProjectResources}=await import('/core/resource-index.js');
    const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('markdown',{create:true});
    const repo=await createLocalProjectRepository({workspaceId:'ws_'+'6'.repeat(64)});
    const created=await repo.createDirectory({name:'本地文档',folder});
    const base=applyOperations(created.project,[{kind:'page:add',page:createPage('入口',{id:'entry'})}]);
    const file={name:'说明.md',text:'# 说明\\n\\n导入的文字'};
    const plan=planMarkdownResources([file],base,{targetPageId:'entry'});
    const [page]=plan.pages;
    const edited=applyOperations(base,[...plan.ops,{kind:'block:update',pageId:page.id,id:page.blocks[0].id,patch:{content:'编辑后保存'}}]);
    await repo.save(created.id,edited,{expectedVersion:created.version});
    const other=await createLocalProjectRepository({workspaceId:'ws_'+'7'.repeat(64)});
    const copy=await other.openFolder(folder,{diskOnly:true});
    const {project}=await other.read(copy.id);
    const entries=collectProjectResources(project).filter(r=>r.kind==='markdown');
    const redo=planMarkdownResources([file],project);
    return {count:entries.length,name:entries[0].location,links:entries[0].locations.length,
      same:entries[0].pageId===page.id&&redo.references[0].id===page.id,
      saved:project.pages.find(p=>p.id===page.id).blocks[0].content,ops:redo.ops.length};
  })()`);
  assert.deepEqual(result,{count:1,name:'说明.md',links:1,same:true,saved:'编辑后保存',ops:0});
});

test('a bound directory reuses the same attachment bytes for twenty saves', {skip:!executable,timeout:60000},async t=>{
  const evaluate = await localProjectBrowser(t);
  const result = await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const root=await navigator.storage.getDirectory();
    const folder=await root.getDirectoryHandle('reuse',{create:true});
    const repository=await createLocalProjectRepository({workspaceId:'ws_'+'8'.repeat(64)});
    let record=await repository.create({name:'Initial',folder,assets:[{name:'source.txt',mime:'text/plain',blob:new Blob(['file'],{type:'text/plain'})}]});
    for(let index=0;index<20;index++){
      record=await repository.save(record.id,{...record.project,name:'Version '+index},{expectedVersion:record.version});
      await repository.flushFolder(record.id);
    }
    const assets=await (await folder.getDirectoryHandle('assets')).getDirectoryHandle('objects');
    const manifests=await folder.getDirectoryHandle('manifest');
    const keys=async directory=>{const values=[];for await(const key of directory.keys())values.push(key);return values;};
    return {objects:(await keys(assets)).length,revisions:(await keys(manifests)).length};
  })()`);
  assert.deepEqual(result,{objects:1,revisions:2});
});

test('directory recovery restores the verified previous generation and its attachment map', {skip:!executable,timeout:60000},async t=>{
  const evaluate = await localProjectBrowser(t);
  const result = await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const root=await navigator.storage.getDirectory();
    const folder=await root.getDirectoryHandle('recover-generation',{create:true});
    const repository=await createLocalProjectRepository({workspaceId:'ws_'+'7'.repeat(64)});
    let record=await repository.create({name:'上一完整代',folder,assets:[{
      name:'older.txt',mime:'text/plain',blob:new Blob(['older bytes'],{type:'text/plain'}),
    }]});
    record=await repository.save(record.id,{...record.project,name:'当前代'},{expectedVersion:record.version,assets:[{
      name:'latest.txt',mime:'text/plain',blob:new Blob(['latest bytes'],{type:'text/plain'}),
    }]});
    await repository.flushFolder(record.id);
    const head=await folder.getFileHandle('manifest.json');
    const manifest=JSON.parse(await (await head.getFile()).text());
    const objects=await (await folder.getDirectoryHandle('assets')).getDirectoryHandle('objects');
    await objects.removeEntry(manifest.assets[0].sha256+'.bin');
    const reopen=async()=>{
      const recovered=await repository.openFolder(folder,{diskOnly:false});
      const bundle=await repository.exportBundle(recovered.id);
      return {name:recovered.name,bound:recovered.folderBound,recovered:!!recovered.folderRecoveredFrom,
        body:await bundle.assets[0].blob.text(),attachment:bundle.assets[0].name};
    };
    const missingAsset=await reopen();
    const brokenPointer=await head.createWritable();
    await brokenPointer.write('{');await brokenPointer.close();
    const invalidManifest=await reopen();
    return {missingAsset,invalidManifest,head:await (await head.getFile()).text()};
  })()`);
  const previous={name:'上一完整代',bound:false,recovered:true,body:'older bytes',attachment:'older.txt'};
  assert.deepEqual(result,{missingAsset:previous,invalidManifest:previous,head:'{'});
});

test('a folder-bound project saves text, opens available media and preserves missing attachments on standalone import', {skip:!executable,timeout:60000},async t=>{
  const evaluate=await localProjectBrowser(t);
  const result=await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const {ProjectSession}=await import('/session.js');
    const {createSmartAttachmentSource}=await import('/smart-document-attachment-source.js');
    const {createBlock,createPage}=await import('/core/wiki.js');
    const {createResource}=await import('/core/resources.js');
    const {activateLocalMedia,renderedMediaURL}=await import('/local-media.js');
    const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('media-project',{create:true});
    const workspaceId='ws_'+'5'.repeat(64),repository=await createLocalProjectRepository({workspaceId});
    const session=new ProjectSession();
    session.workspace={workspaceId};session.localRepository=repository;
    const created=await repository.create({name:'Media project',folder});
    await session.openLocalProject(created.id);
    const missingId='a_'+'0'.repeat(32),unknownId='a_'+'1'.repeat(32);
    const literal='Use \`local-asset:'+unknownId+'\` in this example.';
    const page=createPage('Doc',{blocks:[createBlock('markdown',{content:literal})]});
    await session.commit([{kind:'page:add',page}]);
    const source=createSmartAttachmentSource(session,{projectId:created.id,localId:created.id},()=>{},()=>{});
    const original=new File(['%PDF-1.7\\n%%EOF\\n'],'existing.pdf',{type:'application/pdf'});
    const uploaded=await source.upload(original,()=>{});
    const resource=createResource('smartTable',{name:'Imported'});
    const table=resource.smartTable.tables[0];
    table.fields.push({id:'asset',title:'附件',type:'attachment'});
    table.records.push({id:'row',values:{asset:[
      uploaded,
      {url:'/api/projects/another_project/assets/'+missingId,name:'unavailable.pdf',mime:'application/pdf'},
    ]}});
    const {prepareLocalSmartTableImport}=await import('/resource-import.js');
    const prepared=await prepareLocalSmartTableImport(resource,repository,created.id);
    await session.commit([{kind:'resource:add',resource:prepared.resource}],{importedMissingAssetIds:prepared.missingAssetIds});
    await activateLocalMedia(repository,created.id,{lazy:session.isDirectoryProject});
    const link=document.createElement('a');link.href=renderedMediaURL(uploaded.url);document.body.append(link);
    const readOriginal=await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('attachment not resolved')),2000);
      link.onclick=event=>{
        event.preventDefault();
        if(!link.href.startsWith('blob:'))return;
        clearTimeout(timeout);fetch(link.href).then(response=>response.text()).then(resolve,reject);
      };
      link.click();
    });
    const listed=await source.listAssets(()=>{});
    const more=await source.upload(new File([original],'next.pdf',{type:'application/pdf'}),()=>{});
    const current=session.project.resources[0];
    const edited=structuredClone(current.smartTable);
    edited.tables[0].records[0].values.asset.push(more);
    await session.commit([{kind:'resource:update',resourceId:current.id,patch:{smartTable:edited},expected:{smartTable:current.smartTable}}]);
    await session.localWriteStates.get(created.id).folderTail;
    const copy=await repository.openFolder(folder);
    let strictExport,missingRef;
    try { await repository.exportBundle(copy.id); } catch(error) { strictExport=error.code; }
    const invalid=structuredClone((await repository.read(copy.id)).project);
    invalid.pages[0].blocks[0].content='![invalid](local-asset:'+unknownId+')';
    try { await repository.save(copy.id,invalid,{expectedVersion:copy.version}); } catch(error) { missingRef=error.code; }
    return {
      warning:prepared.warning,missing:prepared.missingAssetIds,
      text:copy.project.pages[0].blocks[0].content,
      readOriginal,listed:listed.map(asset=>asset.name),assets:await repository.listAssetMetadata(copy.id).then(list=>list.map(asset=>asset.name).sort()),
      imported:copy.project.resources[0].smartTable.tables[0].records[0].values.asset.map(asset=>[asset.name,asset.url]),
      folderStatus:session.localFolderStatus,strictExport,missingRef,
    };
  })()`);
  assert.match(result.warning,/1.+附件/);
  assert.deepEqual(result.missing,['a_'+'0'.repeat(32)]);
  assert.equal(result.text,'Use `local-asset:a_'+'1'.repeat(32)+'` in this example.');
  assert.equal(result.readOriginal,'%PDF-1.7\n%%EOF\n');
  assert.deepEqual(result.listed,['existing.pdf']);
  assert.deepEqual(result.assets,['existing.pdf','next.pdf']);
  assert.deepEqual(result.imported.map(([name])=>name),['existing.pdf','unavailable.pdf','next.pdf']);
  assert.equal(result.imported[1][1],'local-asset:a_'+'0'.repeat(32));
  assert.equal(result.folderStatus,'saved');
  assert.equal(result.strictExport,'LOCAL_ASSET_MISSING');
  assert.equal(result.missingRef,'LOCAL_ASSET_MISSING');
});

test('reopening a project resumes a pending folder write and preserves externally changed manifests', {skip:!executable,timeout:60000},async t=>{
  const evaluate=await localProjectBrowser(t);
  const result=await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const {ProjectSession}=await import('/session.js');
    const {createPage}=await import('/core/wiki.js');
    const {applyOperations}=await import('/core/operations.js');
    const root=await navigator.storage.getDirectory();
    const workspaceId='ws_'+'7'.repeat(64);
    const repository=await createLocalProjectRepository({workspaceId});
    async function reopenCase(name,externalChange=false) {
      const folder=await root.getDirectoryHandle(name,{create:true});
      const initial=await repository.create({name,folder});
      const file=await folder.getFileHandle('manifest.json');
      const read=async()=>JSON.parse(await (await file.getFile()).text());
      const before=await read();
      const draft=applyOperations(initial.project,[{kind:'page:add',page:createPage('待同步到文件夹',{id:'pending_page'})}]);
      // Leave the browser's committed version ahead of the folder, as when a tab closes mid-write.
      await repository.save(initial.id,draft,{expectedVersion:initial.version});
      let external;
      if(externalChange) {
        external={...before,name:'目录已在外部更新'};
        const writer=await file.createWritable();
        await writer.write(JSON.stringify(external));
        await writer.close();
      }
      const session=new ProjectSession();
      session.workspace={workspaceId};session.localRepository=repository;
      if(externalChange){
        let conflict;
        try{await session.openLocalProject(initial.id);}catch(error){conflict=error;}
        if(conflict?.code!=='LOCAL_FOLDER_DIVERGED'||session.project)throw Error('silently selected a conflicting project');
        await session.openLocalProject(initial.id,{choice:conflict.choice});
        const backup=await repository.exportBrowserBackup(initial.id);
        return {browserPage:backup.project.pages[0]?.id,status:session.localFolderStatus,
          diskPages:session.project.pages.length,externalPreserved:JSON.stringify(external)===JSON.stringify(await read())};
      }
      await session.openLocalProject(initial.id);
      await session.localWriteStates.get(initial.id).folderTail?.catch(()=>{});
      const after=await read();
      const projectDir=await (await folder.getDirectoryHandle('manifest')).getDirectoryHandle(after.generation);
      const snapshot=JSON.parse(await (await (await projectDir.getFileHandle('project.json')).getFile()).text());
      return {browserPage:session.project.pages[0]?.id,folderPage:snapshot.pages[0]?.id,
        status:session.localFolderStatus,externalPreserved:externalChange&&JSON.stringify(external)===JSON.stringify(after)};
    }
    async function reopenAfterPublishedManifest() {
      const folder=await root.getDirectoryHandle('published',{create:true});
      const initial=await repository.create({name:'发布后重开',folder});
      const committed=await repository.save(initial.id,{...initial.project,name:'文件夹已写入'},{expectedVersion:initial.version});
      const original=FileSystemFileHandle.prototype.createWritable;
      FileSystemFileHandle.prototype.createWritable=async function(...args) {
        const writer=await original.apply(this,args);
        return this.name==='manifest.json' ? {write:writer.write.bind(writer),abort:writer.abort.bind(writer),async close(){
          await writer.close();throw Error('页面在浏览器确认前关闭');
        }} : writer;
      };
      let interrupted;
      try{await repository.flushFolder(initial.id);}catch(error){interrupted=error.code;}
      finally{FileSystemFileHandle.prototype.createWritable=original;}
      const file=await folder.getFileHandle('manifest.json');
      const written=await (await file.getFile()).text();
      const session=new ProjectSession();
      session.workspace={workspaceId};session.localRepository=repository;
      await session.openLocalProject(initial.id);
      await session.localWriteStates.get(initial.id).folderTail;
      const after=await repository.read(initial.id);
      return {interrupted,writtenName:JSON.parse(written).name,unchanged:written===await (await file.getFile()).text(),
        versionConfirmed:after.folderSavedVersion===committed.version,status:session.localFolderStatus};
    }
    return {resumed:await reopenCase('interrupted'),conflict:await reopenCase('externally changed',true),
      confirmed:await reopenAfterPublishedManifest()};
  })()`);
  assert.deepEqual(result.resumed,{browserPage:'pending_page',folderPage:'pending_page',status:'saved',externalPreserved:false});
  assert.deepEqual(result.conflict,{browserPage:'pending_page',status:'saved',diskPages:0,externalPreserved:true});
  assert.deepEqual(result.confirmed,{interrupted:'LOCAL_FOLDER_WRITE_FAILED',writtenName:'文件夹已写入',unchanged:true,
    versionConfirmed:true,status:'saved'});
});

test('named local projects persist atomically with scoped media, demo tombstones and version guards without secure-context APIs', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await localProjectBrowser(t);
  const result = await evaluate(`(async()=>{
    // Loopback is trusted by Chromium. Remove the APIs absent on LAN HTTP to
    // exercise exactly the fallback used on an ordinary remote HTTP origin.
    Object.defineProperty(crypto,'subtle',{value:undefined});
    Object.defineProperty(crypto,'randomUUID',{value:undefined});
    Object.defineProperty(window,'showDirectoryPicker',{value:undefined});
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const {ProjectSession}=await import('/session.js');
    const scope='ws_'+ 'a'.repeat(64), otherScope='ws_'+ 'b'.repeat(64);
    const repo=await createLocalProjectRepository({workspaceId:scope});
    const other=await createLocalProjectRepository({workspaceId:otherScope});
    const time=new Date().toISOString();
    const seed={id:'seed',name:'示例',revision:0,createdAt:time,updatedAt:time,pages:[],documents:[{id:'doc',name:'图表',mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}]};
    const assetId='a_'+'1'.repeat(32);
    const png=text=>new Blob([new Uint8Array([137,80,78,71,13,10,26,10]),text],{type:'image/png'});
    const asset=(text,id=assetId)=>({id,name:'图片.png',mime:'image/png',blob:png(text)});
    const unreferenced='local-asset:a_'+'2'.repeat(32);
    const reference='local-asset:'+assetId+'#preview';
    const richSeed={...seed,resources:[{id:'rich',type:'smartTable',name:'富文本',smartTable:{version:1,activeTableId:'data',tables:[{
      id:'data',title:'资料',fields:[{id:'description',title:'说明',type:'richText'}],
      records:[{id:'row',values:{description:{format:'wenshu-rich-text',nodes:[unreferenced,{tag:'img',src:reference,alt:unreferenced}]}}}],
      views:[{id:'grid',title:'表格',type:'grid'}],
    }]}}]};
    const first=await repo.create({name:'本机甲',project:richSeed,assets:[asset('first')]});
    const invalidRich=structuredClone(first.project);
    invalidRich.resources[0].smartTable.tables[0].records[0].values.description.nodes[1].src=unreferenced;
    let missingRichMedia;
    try{await repo.save(first.id,invalidRich,{expectedVersion:first.version});}catch(error){missingRichMedia=error.code;}
    const second=await repo.create({name:'本机乙',project:seed,assets:[asset('second')]});
    const pdfText='%PDF-1.7\\n%%EOF\\n';
    const pdf=await repo.putAsset(second.id,{name:'工程合同.pdf',blob:new Blob([pdfText],{type:'application/pdf'})});
    const secondDraft=await repo.read(second.id);
    secondDraft.project.resources=[{id:'attachments',type:'smartTable',name:'附件',smartTable:{version:1,activeTableId:'data',tables:[{
      id:'data',title:'合同',fields:[{id:'asset',title:'附件',type:'attachment'}],
      records:[{id:'row',values:{asset:[{url:pdf.url,name:pdf.name,mime:pdf.mime,size:pdf.size}]}}],
      views:[{id:'grid',title:'表格',type:'grid'}],
    }]}}];
    await repo.save(second.id,secondDraft.project,{expectedVersion:secondDraft.version});
    let rejectedAttachment;
    try{await repo.putAsset(second.id,{name:'伪造.pdf',blob:new Blob(['not a PDF'],{type:'application/pdf'})});}catch(error){rejectedAttachment=error.code;}
    const foreign=await other.create({name:'另一个服务器目录',project:seed});
    const demo=await repo.ensureDemo(seed);
    const demoId=demo.id;
    await repo.remove(demo.id);
    repo.close();
    const reopened=await createLocalProjectRepository({workspaceId:scope});
    const noResurrection=await reopened.ensureDemo(seed)===null;
    const aURL=await reopened.resolveAssetURL(first.id,assetId),bURL=await reopened.resolveAssetURL(second.id,'local-asset:'+assetId);
    const aBytes=Array.from(new Uint8Array(await (await fetch(aURL)).arrayBuffer()));
    const bBytes=Array.from(new Uint8Array(await (await fetch(bURL)).arrayBuffer()));
    const pdfBlobURL=await reopened.resolveAssetURL(second.id,pdf.url);
    const localPdf=await fetch(pdfBlobURL).then(response=>response.text());
    const localPdfAttachment=(await reopened.read(second.id)).project.resources[0].smartTable.tables[0].records[0].values.asset[0];
    const {activateLocalMedia,clearLocalMedia,renderedMediaURL}=await import('/local-media.js');
    const originalStream=Blob.prototype.stream;
    let previewStreams=0,backupStreams=0,previewPdf;
    Blob.prototype.stream=function(){previewStreams++;return originalStream.call(this);};
    try {
      await activateLocalMedia(reopened,second.id);
      const previewURL=renderedMediaURL(pdf.url);
      previewPdf=await fetch(previewURL).then(response=>response.text());
      const afterPreview=previewStreams;
      await reopened.exportBundle(second.id);
      backupStreams=previewStreams-afterPreview;
      previewStreams=afterPreview;
    } finally {Blob.prototype.stream=originalStream;clearLocalMedia();}
    const exported=await reopened.exportBundle(first.id);
    const imported=await reopened.importBundle(exported,{name:'独立副本'});
    const copied=await reopened.exportBundle(imported.id);
    let conflict,atomicFailure;
    const updated=await reopened.save(first.id,{...first.project,name:'已修改'},{expectedVersion:first.version});
    try{await reopened.remove(first.id,{expectedVersion:first.version});}catch(error){conflict=error.code;}
    // Simulate the browser aborting the actual IDB transaction after a Blob put.
    const originalPut=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,...args){const result=originalPut.call(this,value,...args);if(this.name==='assets')this.transaction.abort();return result;};
    try{await reopened.save(first.id,{...updated.project,name:'不能部分保存'},{expectedVersion:updated.version,assets:[asset('replacement')]});}catch(error){atomicFailure=error.code;}
    finally{IDBObjectStore.prototype.put=originalPut;}
    const preserved=await reopened.exportBundle(first.id);
    let folderFallback;
    try{await reopened.bindFolder(first.id,null);}catch(error){folderFallback={code:error.code,fallback:error.fallback};}
    const legacyKey='linkweave:workspace:'+scope+':linkweave:local:v1';
    localStorage.setItem(legacyKey,JSON.stringify({...seed,name:'旧版有用资料'}));
    localStorage.setItem('linkweave:workspace:'+otherScope+':linkweave:demo:v1',JSON.stringify({...seed,name:'其他目录旧示例'}));
    const legacy=await reopened.listLegacyProjects();
    const recovered=await reopened.recoverLegacyProject(legacyKey);
    const reset=await reopened.ensureDemo(seed,{reset:true});
    // OPFS supplies a real directory handle for this test without opening a
    // picker. Production receives only the handle from the user's picker.
    const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('selected-folder',{create:true});
    await reopened.bindFolder(first.id,folder);
    const folderSaved=await reopened.flushFolder(first.id);
    const manifestFile=await folder.getFileHandle('manifest.json');
    const previousManifest=await (await manifestFile.getFile()).text();
    const folderCopy=await reopened.openFolder(folder,{diskOnly:false});
    const folderBundle=await reopened.exportBundle(folderCopy.id);
    // Simulate an old writer that hasn't reopened the project in directory mode.
    const beforeFolderFailure=folderCopy;
    await reopened.save(first.id,{...beforeFolderFailure.project,name:'浏览器已保存但文件夹失败'},{expectedVersion:beforeFolderFailure.version});
    const originalCreateWritable=FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable=function(...args){if(this.name==='project.json')throw new DOMException('disk permission denied','NotAllowedError');return originalCreateWritable.apply(this,args);};
    let folderWriteFailure;
    try{await reopened.flushFolder(first.id);}catch(error){folderWriteFailure={code:error.code,fallback:error.fallback};}
    finally{FileSystemFileHandle.prototype.createWritable=originalCreateWritable;}
    const manifestPreserved=previousManifest===await (await manifestFile.getFile()).text();
    const originalManifest=JSON.parse(previousManifest),malicious={...originalManifest,generation:'../../outside'};
    let writer=await manifestFile.createWritable();await writer.write(JSON.stringify(malicious));await writer.close();
    let traversalRejected;
    try{await reopened.openFolder(folder);}catch(error){traversalRejected=error.code;}
    writer=await manifestFile.createWritable();await writer.write(previousManifest);await writer.close();
    const folderCopyBytes=Array.from(new Uint8Array(await folderBundle.assets[0].blob.arrayBuffer()));
    reopened.revokeAssetURLs(first.id);
    const revoked=await fetch(aURL).then(()=>false,()=>true);
    const output={secure:isSecureContext,subtle:typeof crypto.subtle,ids:[first.id,first.project.id,second.id,imported.id],names:(await reopened.list()).map(item=>item.name),
      otherNames:(await other.list()).map(item=>item.name),noResurrection,resetId:reset.id,demoId,aBytes,bBytes,
      copiedBytes:Array.from(new Uint8Array(await copied.assets[0].blob.arrayBuffer())),copiedDocId:copied.project.documents[0].id,
      conflict,atomicFailure,preservedName:preserved.project.name,preservedBytes:Array.from(new Uint8Array(await preserved.assets[0].blob.arrayBuffer())),
      folderFallback,legacyNames:legacy.map(item=>item.name),legacyPreserved:localStorage.getItem(legacyKey)!==null,recoveredName:recovered.name,
      folderSaved,folderCopyBytes,folderWriteFailure,manifestPreserved,traversalRejected,revoked,missingRichMedia,
      richContent:preserved.project.resources[0].smartTable.tables[0].records[0].values.description.nodes,localPdf,localPdfAttachment,
      rejectedAttachment,previewStreams,backupStreams,previewPdf};
    reopened.revokeAssetURLs();reopened.close();other.close();return output;
  })()`);
  assert.equal(result.subtle, 'undefined');
  assert.equal(result.ids[0], result.ids[1]);
  assert.equal(new Set([result.ids[0], result.ids[2], result.ids[3]]).size, 3);
  assert.equal(result.noResurrection, true);
  assert.notEqual(result.resetId, result.demoId);
  assert.ok(!result.names.includes('另一个服务器目录'));
  assert.deepEqual(new Set(result.otherNames), new Set(['另一个服务器目录','浏览器已保存但文件夹失败']));
  assert.notDeepEqual(result.aBytes, result.bBytes);
  assert.deepEqual(result.copiedBytes, result.aBytes);
  assert.equal(result.copiedDocId, 'doc');
  assert.equal(result.conflict, 'LOCAL_CONFLICT');
  assert.ok(result.atomicFailure);
  assert.equal(result.preservedName, '已修改');
  assert.deepEqual(result.preservedBytes, result.aBytes);
  assert.deepEqual(result.folderFallback, { code: 'LOCAL_FOLDER_UNAVAILABLE', fallback: 'browser-local' });
  assert.ok(result.legacyNames.includes('旧版有用资料'));
  assert.ok(!result.legacyNames.includes('其他目录旧示例'));
  assert.equal(result.legacyPreserved, true);
  assert.equal(result.recoveredName, '旧版有用资料');
  assert.equal(result.folderSaved.savedTo, 'folder');
  assert.deepEqual(result.folderCopyBytes, result.aBytes);
  assert.deepEqual(result.folderWriteFailure, { code: 'LOCAL_FOLDER_WRITE_FAILED', fallback: 'browser-local' });
  assert.equal(result.manifestPreserved, true);
  assert.equal(result.traversalRejected, 'LOCAL_FOLDER_INVALID');
  assert.equal(result.revoked, true);
  assert.equal(result.missingRichMedia, 'LOCAL_ASSET_MISSING');
  assert.equal(result.localPdf, '%PDF-1.7\n%%EOF\n');
  assert.equal(result.previewPdf, result.localPdf);
  assert.equal(result.previewStreams, 0, 'opening a local preview should not read the entire project media');
  assert.equal(result.backupStreams, 2, 'a backup still verifies original bytes for both assets');
  assert.equal(result.localPdfAttachment.name, '工程合同.pdf');
  assert.equal(result.localPdfAttachment.mime, 'application/pdf');
  assert.match(result.localPdfAttachment.url, /^local-asset:a_[a-f0-9]{32}$/);
  assert.equal(result.rejectedAttachment, 'LOCAL_INVALID_ASSET');
  assert.deepEqual(result.richContent, [
    `local-asset:a_${'2'.repeat(32)}`,
    { tag: 'img', src: `local-asset:a_${'1'.repeat(32)}#preview`, alt: `local-asset:a_${'2'.repeat(32)}` },
  ]);
});

test('an updated server directory keeps folder projects linked to the original browser records', {skip:!executable,timeout:60000},async t=>{
  const evaluate=await localProjectBrowser(t);
  const result=await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const {ProjectSession}=await import('/session.js');
    const oldWorkspace='ws_'+'1'.repeat(64),newWorkspace='ws_'+'2'.repeat(64);
    const old=await createLocalProjectRepository({workspaceId:oldWorkspace});
    const root=await navigator.storage.getDirectory();
    const folder=await root.getDirectoryHandle('bound-project',{create:true});
    const bound=await old.create({name:'已绑定',folder});
    const unbound=await old.create({name:'仅浏览器'});
    const saved=await old.save(bound.id,{...bound.project,name:'浏览器较新版本'},{expectedVersion:bound.version});
    const manifestFile=await folder.getFileHandle('manifest.json');
    const before=await (await manifestFile.getFile()).text();
    old.close();

    const current=await createLocalProjectRepository({workspaceId:newWorkspace});
    const bookmark=await current.read(bound.id);
    const names=(await current.list()).map(row=>row.name);
    const isolated=await current.read(unbound.id)===null;
    const draftKey='linkweave:workspace:'+oldWorkspace+':linkweave:local-draft:v1:'+bound.id;
    localStorage.setItem(draftKey,JSON.stringify({project:{...saved.project,name:'未保存草稿'},baseProject:saved.project,baseVersion:saved.version}));
    const session=new ProjectSession();
    session.workspace={workspaceId:newWorkspace}; session.localRepository=current;
    await session.openLocalProject(bound.id);
    const draft=[session.project.name,session.status,session.localRecoveryKey(bound.id)===draftKey];
    localStorage.removeItem(draftKey);
    const picked=await current.openFolder(folder);
    const notRewritten=before===await (await manifestFile.getFile()).text();
    const pdf=await current.putAsset(bound.id,{name:'说明.pdf',blob:new Blob(['%PDF-1.7\\n%%EOF\\n'],{type:'application/pdf'})});
    const edited=await current.save(bound.id,{...bookmark.project,name:'升级后更新'},{expectedVersion:saved.version+1});
    await current.flushFolder(bound.id);
    const manifest=JSON.parse(await (await manifestFile.getFile()).text());
    const previous=await createLocalProjectRepository({workspaceId:oldWorkspace});
    const after=await previous.read(bound.id);
    const media=await (await previous.readAssetBlob(bound.id,pdf.id)).blob.text();
    await current.remove(bound.id,{expectedVersion:edited.version});
    const removed=!(await previous.read(bound.id))&&!(await current.list()).length;
    const directoryPreserved=manifest.generation===JSON.parse(await (await manifestFile.getFile()).text()).generation;
    const reimported=await Promise.all([current.openFolder(folder),previous.openFolder(folder)]);
    current.close();previous.close();
    return {id:bound.id,picked:picked.id,names,isolated,draft,notRewritten,after:after.project.name,manifestId:manifest.projectId,media,removed,directoryPreserved,
      reimportedIds:reimported.map(record=>record.id)};
  })()`);
  assert.equal(result.picked,result.id);
  assert.deepEqual(result.names,['浏览器较新版本']);
  assert.equal(result.isolated,true);
  assert.deepEqual(result.draft,['未保存草稿','local-unsaved',true]);
  assert.equal(result.notRewritten,true);
  assert.equal(result.after,'升级后更新');
  assert.equal(result.manifestId,result.id);
  assert.equal(result.media,'%PDF-1.7\n%%EOF\n');
  assert.equal(result.removed,true);
  assert.equal(result.directoryPreserved,true);
  assert.equal(result.reimportedIds[0],result.reimportedIds[1]);
});

test('a read-only directory selection reuses the project ID without requiring a directory handle', {skip:!executable,timeout:60000},async t=>{
  const evaluate=await localProjectBrowser(t);
  const result=await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const repository=await createLocalProjectRepository({workspaceId:'ws_'+'4'.repeat(64)});
    const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('read-only-project',{create:true});
    const source=await repository.create({name:'目录副本',folder});
    const selected={kind:'directory',getFileHandle:name=>folder.getFileHandle(name),getDirectoryHandle:name=>{
      if(name==='assets')throw new DOMException('empty directories not reported','NotFoundError');
      return folder.getDirectoryHandle(name);
    }};
    await repository.remove(source.id,{expectedVersion:source.version});
    const imported=await repository.openFolder(selected,{bind:false,diskOnly:false});
    const repeat=await repository.openFolder(selected,{bind:false,diskOnly:false});
    const writable=await repository.openFolder(folder);
    const record=await repository.read(writable.id);
    const count=(await repository.list()).length;
    repository.close();
    return {name:record.name,same:repeat.id===imported.id&&writable.id===imported.id,
      firstUnbound:!imported.folderBound,bound:record.folderBound,count};
  })()`);
  assert.deepEqual(result,{name:'目录副本',same:true,firstUnbound:true,bound:true,count:1});
});

test('unlink of folded imports is atomic and cannot remove an independently rebound record', {skip:!executable,timeout:60000},async t=>{
  const evaluate=await localProjectBrowser(t);
  const result=await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const workspaceId='ws_'+'b'.repeat(64), repo=await createLocalProjectRepository({workspaceId});
    const root=await navigator.storage.getDirectory(), folder=await root.getDirectoryHandle('old-dir',{create:true});
    const name='资料', primary=await repo.create({name,folder}), duplicate=await repo.create({name});
    const db=await new Promise((resolve,reject)=>{
      const req=indexedDB.open('linkweave:local-projects:v1:'+workspaceId,1);
      req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
    const bind=(handle,bindingId,sourceProjectId)=>new Promise((resolve,reject)=>{
      const tx=db.transaction('folders','readwrite');
      tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
      tx.objectStore('folders').put({id:duplicate.id,handle,bindingId,sourceProjectId});
    });
    await bind(folder,'old',primary.id);
    const [snapshot]=await repo.list({preferredId:primary.id});
    await root.removeEntry('old-dir',{recursive:true});
    const rebound=await root.getDirectoryHandle('rebound',{create:true});
    await bind(rebound,'new',duplicate.id);
    db.close();
    const remove=entry=>repo.remove(entry.id,{expectedVersion:entry.version,bindingId:entry.bindingId,
      confirmName:name,recordOnly:true,storageWorkspaceId:entry.storageWorkspaceId,linkedBindings:entry.linkedBindings});
    let failure;
    try{await remove(snapshot);}catch(error){failure=error.code;}
    const preserved=await repo.list();
    const backup=await repo.exportBrowserBackup(primary.id);
    const current=preserved.find(entry=>entry.id===primary.id);
    await remove(current);
    const after=await repo.list();
    repo.close();
    return {failure,count:preserved.length,backup:backup.project.name,kept:after.length===1&&after[0].id===duplicate.id};
  })()`);
  assert.deepEqual(result,{failure:'LOCAL_CONFLICT',count:2,backup:'资料',kept:true});
});

test('legacy directory duplicates share one entry and changed manifests reopen without overwriting any record', {skip:!executable,timeout:60000},async t=>{
  const evaluate=await localProjectBrowser(t);
  const result=await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const workspaceId='ws_'+'3'.repeat(64);
    const repo=await createLocalProjectRepository({workspaceId});
    const root=await navigator.storage.getDirectory(), folder=await root.getDirectoryHandle('legacy-duplicates',{create:true});
    const original=await repo.create({name:'同名工程',folder});
    const duplicate=await repo.create({name:'旧导入副本'});
    const unrelated=await repo.create({name:'同名工程'});
    // Reproduce a legacy database in which two independent browser records
    // had already been bound to one physical directory.
    const db=await new Promise((resolve,reject)=>{
      const req=indexedDB.open('linkweave:local-projects:v1:'+workspaceId,1);
      req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('folders','readwrite');
      tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
      tx.objectStore('folders').add({id:duplicate.id,handle:folder,bindingId:'old',sourceProjectId:duplicate.id});
    });
    db.close();
    const otherDir=await root.getDirectoryHandle('external-update',{create:true});
    const externalRepo=await createLocalProjectRepository({workspaceId:'ws_'+'5'.repeat(64)});
    const external=await externalRepo.create({name:'磁盘新版本',folder:otherDir});
    const head=await otherDir.getFileHandle('manifest.json');
    const manifest=JSON.parse(await (await head.getFile()).text());
    const document=await (await otherDir.getDirectoryHandle('manifest')).getDirectoryHandle(manifest.generation);
    const target=await (await folder.getDirectoryHandle('manifest')).getDirectoryHandle(manifest.generation,{create:true});
    const write=async(dir,name,contents)=>{
      const writer=await (await dir.getFileHandle(name,{create:true})).createWritable();
      await writer.write(contents);await writer.close();
    };
    const contents=await (await head.getFile()).text();
    await write(target,'project.json',await (await (await document.getFileHandle('project.json')).getFile()).text());
    await write(folder,'manifest.json',contents);
    const reopened=await repo.openFolder(await root.getDirectoryHandle('legacy-duplicates'),{preferredId:original.id,diskOnly:false});
    let zip,wrongId;
    try{await repo.openBundle({project:external.project,assets:[]},{preferredId:original.id});}catch(error){zip=error.code;}
    try{await repo.read(original.id);}catch(error){wrongId=error.code;}
    const rows=await repo.list({preferredId:original.id});
    return {reopened:reopened.id===original.id&&reopened.reopened&&reopened.folderChanged,
      wrongId,zip,visible:rows.length, keptIds:[original.id,unrelated.id].every(id=>rows.some(row=>row.id===id)),
      preserved:(await repo.exportBrowserBackup(duplicate.id)).project.name==='旧导入副本' && (await repo.exportBrowserBackup(original.id)).project.name==='同名工程',
      diskUnchanged:contents===await (await (await folder.getFileHandle('manifest.json')).getFile()).text()};
  })()`);
  assert.deepEqual(result,{reopened:true,wrongId:'LOCAL_FOLDER_IDENTITY',zip:'LOCAL_FOLDER_IDENTITY',visible:2,keptIds:true,preserved:true,diskUnchanged:true});
});

test('concurrent ZIP imports of one source ID share one record and preserve subsequent edits', {skip:!executable,timeout:60000},async t=>{
  const evaluate=await localProjectBrowser(t);
  const result=await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const {createLocalProject}=await import('/wiki-demo.js');
    const options={workspaceId:'ws_'+'9'.repeat(64)};
    const [one,two]=await Promise.all([createLocalProjectRepository(options),createLocalProjectRepository(options)]);
    const bundle={project:{...createLocalProject(),id:'archive_source',name:'ZIP 初版'},assets:[]};
    const [first,duplicate]=await Promise.all([one.openBundle(bundle),two.openBundle(bundle)]);
    const saved=await one.save(first.id,{...first.project,name:'保留浏览器编辑'},{expectedVersion:first.version});
    const reopened=await two.openBundle({...bundle,project:{...bundle.project,name:'ZIP 新版',revision:12}});
    const entries=await one.list();
    return {same:first.id===duplicate.id&&duplicate.id===reopened.id,reopened:reopened.reopened,
      count:entries.length,name:reopened.name,version:reopened.version===saved.version};
  })()`);
  assert.deepEqual(result,{same:true,reopened:true,count:1,name:'保留浏览器编辑',version:true});
});

test('directory projects save the only project and media copy on disk and reopen a later generation by the same ID', {skip:!executable,timeout:60000},async t=>{
  const evaluate=await localProjectBrowser(t);
  const result=await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const {activateLocalMedia,renderedMediaURL,clearLocalMedia}=await import('/local-media.js');
    const workspaceId='ws_'+'6'.repeat(64);
    const repository=await createLocalProjectRepository({workspaceId});
    const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('required-project-directory',{create:true});
    let missing;
    try{await repository.createDirectory({name:'不能仅在浏览器中创建'});}catch(error){missing=error.code;}
    const created=await repository.createDirectory({name:'磁盘初版',folder});
    const bitmap='R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    const gif=new Blob([Uint8Array.from(atob(bitmap),ch=>ch.charCodeAt(0))],{type:'image/gif'});
    const asset=await repository.putAsset(created.id,{name:'图片.gif',blob:gif});
    const read=await repository.read(created.id);
    const storage=await new Promise(resolve=>{
      const req=indexedDB.open('linkweave:local-projects:v1:'+workspaceId,1);req.onsuccess=()=>resolve(req.result);
    });
    async function rows(name){return new Promise(resolve=>{const req=storage.transaction(name).objectStore(name).getAll();req.onsuccess=()=>resolve(req.result);});}
    const storedProject=await rows('projects'), storedAssets=await rows('assets');
    storage.close();
    let imageReads=0;
    const mediaRepository={readAssetBlob(...args){imageReads++;return repository.readAssetBlob(...args);}};
    await activateLocalMedia(mediaRepository,created.id,{lazy:true});
    const img=document.createElement('img');img.width=40;img.height=40;img.src=renderedMediaURL(asset.url);
    const readsBeforeMount=imageReads;
    document.body.append(img);
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('媒体未按需载入')),2500);
      img.onload=()=>{clearTimeout(timer);resolve();};});
    const visible=img.naturalWidth===1;
    clearLocalMedia();
    const other=await createLocalProjectRepository({workspaceId});
    const latest=await other.save(read.id,{...read.project,name:'另一个标签写到磁盘的新版本'},{expectedVersion:read.version});
    let conflict;
    try{await repository.save(read.id,{...read.project,name:'旧快照'},{expectedVersion:read.version});}catch(error){conflict=error.code;}
    const reopened=await repository.read(read.id);
    const index=(await repository.list()).length;
    const backup=await repository.exportBundle(read.id);
    await repository.remove(read.id,{expectedVersion:reopened.version});
    const reindexed=await repository.openFolder(folder,{diskOnly:true});
    return {missing,browserBody:storedProject.some(row=>!!row.project),browserFiles:storedAssets.length,
      visible,readsBeforeMount,imageReads,newContent:reopened.name,durable:reopened.folderSavedVersion===latest.version,
      conflict,index,backupCount:backup.assets.length,sameId:reindexed.id===created.id};
  })()`);
  assert.deepEqual(result,{missing:'LOCAL_FOLDER_REQUIRED',browserBody:false,browserFiles:0,
    visible:true,readsBeforeMount:0,imageReads:1,newContent:'另一个标签写到磁盘的新版本',durable:true,
    conflict:'LOCAL_CONFLICT',index:1,backupCount:1,sameId:true});
});

test('legacy imports keep the bookmark and disk ID, lazy media and recovery copies across an external update', {skip:!executable,timeout:60000},async t=>{
  const evaluate=await localProjectBrowser(t);
  const result=await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const {ProjectSession}=await import('/session.js');
    const {createLocalProject}=await import('/wiki-demo.js');
    const root=await navigator.storage.getDirectory(),workspaceId='ws_'+'a'.repeat(64);
    // Two independent browser indexes can access the same folder.
    const isolated={open:indexedDB.open.bind(indexedDB)};
    const repo=await createLocalProjectRepository({workspaceId,indexedDB:isolated});
    const external=await createLocalProjectRepository({workspaceId:'ws_'+'b'.repeat(64),indexedDB:isolated});
    const data=id=>[{id:'a_'+'3'.repeat(32),name:'media.txt',mime:'text/plain',blob:new Blob([id],{type:'text/plain'})}];
    const check=async pick=>{
      const folder=await root.getDirectoryHandle('legacy-'+pick,{create:true});
      const old=await external.createDirectory({project:{...createLocalProject(),revision:266},folder,assets:data('old')});
      const imported=await repo.openFolder(folder,{diskOnly:false});
      await external.save(old.id,{...old.project,revision:272,name:'磁盘新版'},{expectedVersion:old.version,assets:data('new')});
      const headFile=await folder.getFileHandle('manifest.json');
      const readHead=async()=>JSON.parse(await (await headFile.getFile()).text());
      const head=await readHead();
      const session=new ProjectSession();session.localRepository=repo;session.workspace={workspaceId};
      const draftKey='linkweave:workspace:'+workspaceId+':linkweave:local-draft:v1:'+imported.id;
      localStorage.setItem(draftKey,JSON.stringify({project:{...imported.project,name:'草稿'},baseProject:imported.project,baseVersion:1}));
      const original=FileSystemFileHandle.prototype.getFile;
      let mediaReads=0;
      FileSystemFileHandle.prototype.getFile=function(){if(this.name.endsWith('.bin'))mediaReads++;return original.call(this);};
      try{
        if(pick)await repo.openFolder(folder,{diskOnly:true,preferredId:imported.id});
        await session.openLocalProject(imported.id);
      }finally{FileSystemFileHandle.prototype.getFile=original;}
      const revision=session.project.revision,link=imported.id===session.project.id&&imported.id!==old.id;
      const oldTab=await createLocalProjectRepository({workspaceId,indexedDB:isolated});
      let blocked;
      try{await oldTab.save(imported.id,imported.project,{expectedVersion:head.recordVersion});}
      catch(error){blocked=error.code;}
      oldTab.close();
      const changed=JSON.stringify(await readHead())!==JSON.stringify(head);
      const active=await (await repo.readAssetBlob(imported.id,head.assets[0].id)).blob.text();
      const stale=await repo.exportBrowserBackup(imported.id);
      await session.commit([{kind:'project:rename',name:'已在新版保存'}]);
      const saved=await readHead(),disk=(await external.read(old.id)).project;
      return {revision,mediaReads,active,link,changed,blocked,backup:[stale.project.revision,await stale.assets[0].blob.text()],
        disk:[saved.projectId===old.id,disk.id===old.id,disk.revision],drafts:session.listLocalRecoveries().length,
        repeated:(await repo.openFolder(folder,{diskOnly:true})).id===imported.id};
    };
    return {bookmark:await check(false),picker:await check(true),count:(await repo.list()).length};
  })()`);
  const expected={revision:272,mediaReads:0,active:'new',link:true,changed:false,blocked:'LOCAL_CONFLICT',backup:[266,'old'],disk:[true,true,273],drafts:1,repeated:true};
  assert.deepEqual(result,{bookmark:expected,picker:expected,count:2});
});

test('legacy folder open refuses invalid files and a version choice cannot apply to another generation', {skip:!executable,timeout:60000},async t=>{
  const evaluate=await localProjectBrowser(t);
  const result=await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const {ProjectSession}=await import('/session.js');
    const workspaceId='ws_'+'c'.repeat(64);
    const repository=await createLocalProjectRepository({workspaceId});
    const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('legacy-conflict',{create:true});
    const old=await repository.create({name:'原工程',folder});
    const browser=await repository.save(old.id,{...old.project,name:'未同步内容',revision:3},{expectedVersion:old.version});
    const file=await folder.getFileHandle('manifest.json');
    const head=JSON.parse(await (await file.getFile()).text());
    const write=async value=>{const w=await file.createWritable();await w.write(JSON.stringify(value));await w.close();};
    const session=new ProjectSession();session.workspace={workspaceId};session.localRepository=repository;
    const attempt=async choice=>{try{await session.openLocalProject(browser.id,{choice});return {};}catch(error){return error;}};
    await write({...head,projectSha256:'f'.repeat(64)});
    const invalid=await attempt();
    await write({...head,recordVersion:8});
    const warning=await attempt();
    await write({...head,recordVersion:9});
    const changed=await attempt(warning.choice);
    const saved=await repository.exportBrowserBackup(browser.id);
    return {invalid:invalid.code,warning:warning.code,changed:changed.code,opened:!!session.project,backup:saved.project.name,
      disk:JSON.parse(await (await file.getFile()).text()).recordVersion};
  })()`);
  assert.deepEqual(result,{invalid:'LOCAL_FOLDER_INVALID',warning:'LOCAL_FOLDER_DIVERGED',changed:'LOCAL_CONFLICT',
    opened:false,backup:'未同步内容',disk:9});
});

test('local automation saves notices atomically and catches up an overdue task without WPS', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await localProjectBrowser(t);
  const result = await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const {ProjectSession}=await import('/session.js');
    const {mountSmartDocumentHost}=await import('/typed-smart-document.js');
    const workspaceId='ws_'+ 'c'.repeat(64);
    let now=Date.parse('2026-11-23T10:00:00+08:00');
    const base=await createLocalProjectRepository({workspaceId,automationNow:()=>now});
    const created=await base.create({name:'本机自动任务'});
    const resource={id:'tasks',name:'合成任务',type:'smartTable',smartTable:{version:1,activeTableId:'work',tables:[{
      id:'work',title:'合成任务',fields:[{id:'title',title:'事项',type:'text'},{id:'done',title:'完成',type:'checkbox'},
      {id:'day',title:'日期',type:'date'},
      {id:'changed',title:'勾选提醒',type:'automation',automationSettings:{trigger:'checked',triggerFieldId:'done',enabled:true}},
      {id:'due',title:'打开期间到期',type:'automation',automationSettings:{trigger:'dueDate',triggerFieldId:'day',executeTime:9*3600,enabled:true}},
      {id:'later',title:'关闭期间到期',type:'automation',automationSettings:{trigger:'dueDate',triggerFieldId:'day',executeTime:9*3600+300,enabled:true}}],
      records:[{id:'row',values:{title:'合成记录',done:false,day:'2026-11-24'}}],views:[{id:'grid',title:'表格',type:'grid'}],
    }]}};
    const initial=await base.save(created.id,{...created.project,resources:[resource]},{expectedVersion:created.version});
    const updated=structuredClone(resource.smartTable); updated.tables[0].records[0].values.done=true;
    const originalPut=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(...args){const sent=originalPut.apply(this,args);if(this.name==='projects')this.transaction.abort();return sent;};
    let rejected;
    try{await base.save(created.id,{...initial.project,resources:[{...resource,smartTable:updated}],revision:1},{expectedVersion:initial.version});}
    catch(error){rejected=error.code;}finally{IDBObjectStore.prototype.put=originalPut;}
    const empty=await base.readSmartNotifications(created.id);
    let editor;
    const session=new ProjectSession({onChange:()=>editor?.refresh()});
    session.workspace={workspaceId};
    await session.initializeLocalProjects(undefined,{repository:base});
    let checkDue;
    const originalInterval=window.setInterval;
    window.setInterval=function(callback,delay,...args){if(delay===30000)checkDue=callback;return originalInterval(callback,delay,...args);};
    try{await session.openLocalProject(created.id);}finally{window.setInterval=originalInterval;}
    const host=document.body.appendChild(document.createElement('div'));
    editor=mountSmartDocumentHost(host,{session,resourceId:'tasks',commit:(operations,context)=>session.commit(operations,context)});
    host.querySelector('[data-smart-notifications-open]').click();
    await session.commit([{kind:'resource:update',resourceId:'tasks',patch:{smartTable:updated},expected:{smartTable:initial.project.resources[0].smartTable}}]);
    const wait=async test=>{for(let i=0;i<180;i++){if(test())return;await new Promise(resolve=>setTimeout(resolve,25));}throw Error(host.textContent);};
    await wait(()=>host.querySelector('[data-smart-notification-id]')?.textContent.includes('勾选提醒'));
    const inboxTitle=host.querySelector('[data-smart-notifications-pane]').getAttribute('aria-label');
    host.querySelector('[data-smart-notification-mark-read]').click();
    await wait(()=>host.querySelector('[data-smart-notification-id]:not([data-unread])'));
    now=Date.parse('2026-11-24T09:01:00+08:00');
    await checkDue();
    await wait(()=>host.querySelector('[data-smart-notification-id]')?.textContent.includes('打开期间到期'));
    const saved=(await base.read(created.id)).version;
    editor.destroy();session.disconnect();base.close();
    const later=await createLocalProjectRepository({workspaceId,automationNow:()=>now});
    now=Date.parse('2026-11-24T09:06:00+08:00');
    const reads=await Promise.all([later.readSmartNotifications(created.id),later.readSmartNotifications(created.id)]);
    const inbox=reads[0];
    const current=(await later.read(created.id)).version;
    later.close();
    return {rejected,empty,inboxTitle,unchangedVersion:current===saved,same:JSON.stringify(inbox)===JSON.stringify(reads[1]),inbox};
  })()`);
  assert.equal(result.rejected, 'LOCAL_STORAGE_ERROR');
  assert.deepEqual(result.empty, { notices:[], unread:0 });
  assert.equal(result.inboxTitle, '项目收件箱');
  assert.equal(result.unchangedVersion, true);
  assert.equal(result.same, true);
  assert.equal(result.inbox.unread, 2);
  assert.deepEqual(result.inbox.notices.map(({fieldTitle,readAt}) => [fieldTitle,Boolean(readAt)]), [
    ['关闭期间到期',false],['打开期间到期',false],['勾选提醒',true],
  ]);
});

test('directory image copies survive offline reopen, retry a denied origin and leave ordinary links untouched', {skip:!executable,timeout:60000},async t=>{
  const evaluate=await localProjectBrowser(t);
  const bytes=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
  let allowed=false;
  const requests=[];
  const origin=http.createServer((request,response)=>{
    requests.push([request.url,request.headers.referer,request.headers.cookie]);
    if(allowed||request.url==='/one.gif')response.setHeader('Access-Control-Allow-Origin','*');
    response.setHeader('Content-Type','image/gif');
    response.setHeader('Cache-Control','no-store');
    response.end(bytes);
  });
  await new Promise(resolve=>origin.listen(0,'127.0.0.1',resolve));
  t.after(()=>origin.close());
  const result=await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const {ProjectSession}=await import('/session.js');
    const {createPage,createBlock}=await import('/core/wiki.js');
    const {createLocalProject}=await import('/wiki-demo.js');
    const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('copy-images',{create:true});
    const workspaceId='ws_'+'4'.repeat(64),repository=await createLocalProjectRepository({workspaceId});
    const session=new ProjectSession();
    session.workspace={workspaceId};session.localRepository=repository;
    document.cookie='fixture=private';
    const base='http://127.0.0.1:${origin.address().port}',one=base+'/one.gif',two=base+'/two.gif';
    const link='[link]('+one+')',project=createLocalProject();
    project.pages=[createPage('Assets',{blocks:[createBlock('image',{url:one}),createBlock('image',{url:two}),
      createBlock('markdown',{content:'![image]('+one+') '+link})]})];
    const created=await repository.createDirectory({name:project.name,project,folder});
    await session.openLocalProject(created.id);
    const [first,second,markdown]=session.project.pages[0].blocks;
    const initial=session.pendingFolderImages;
    const change=title=>session.commit([{kind:'page:add',page:createPage(title)}]);
    await Promise.all([change('First change'),change('Second change')]);
    await session.flushLocalWrites();
    window.copyFixture={session,repository,folder};
    return {initial,pending:session.pendingFolderImages,first:first.url==='local-asset:'+first.assetId,
      second:second.url===two,markdown:markdown.content==='![image]('+first.url+') '+link};
  })()`);
  assert.deepEqual(result,{initial:1,pending:1,first:true,second:true,markdown:true});
  allowed=true;
  const retried=await evaluate(`(async()=>{
    const {session,repository,folder}=window.copyFixture;
    await session.retryFolderImages();
    const manifest=JSON.parse(await (await (await folder.getFileHandle('manifest.json')).getFile()).text());
    const objects=await (await folder.getDirectoryHandle('assets')).getDirectoryHandle('objects');
    const keys=[];for await(const key of objects.keys())keys.push(key);
    return {pending:session.pendingFolderImages,count:manifest.assets.length,
      dedup:keys.length===1&&manifest.assets.every(item=>item.sha256+'.bin'===keys[0])};
  })()`);
  assert.deepEqual(retried,{pending:0,count:2,dedup:true});
  assert.deepEqual(requests.map(r=>r[0]).sort(),['/one.gif','/two.gif','/two.gif']);
  assert.ok(requests.every(([,referer,cookie])=>!referer&&!cookie));
  await new Promise(resolve=>origin.close(resolve));
  const offline=await evaluate(`(async()=>{
    const {repository,folder}=window.copyFixture;
    const record=await repository.openFolder(folder);
    const bundle=await repository.exportBundle(record.id);
    return {pages:bundle.project.pages.length,images:bundle.project.pages[0].blocks.slice(0,2).every(b=>b.url.startsWith('local-asset:')),
      contents:await Promise.all(bundle.assets.map(async f=>Array.from(new Uint8Array(await f.blob.arrayBuffer()))))};
  })()`);
  assert.deepEqual(offline,{pages:3,images:true,contents:[[...bytes],[...bytes]]});
});

test('directory table import requests download access and retries only unresolved images without mixing project IDs', {skip:!executable,timeout:60000},async t=>{
  const evaluate=await localProjectBrowser(t);
  const result=await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const {ProjectSession}=await import('/session.js');
    const {createResource}=await import('/core/resources.js');
    const {prepareLocalSmartTableImport}=await import('/resource-import.js');
    const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('image-import',{create:true});
    const workspaceId='ws_'+'7'.repeat(64),repository=await createLocalProjectRepository({workspaceId});
    const session=new ProjectSession();
    session.workspace={workspaceId};session.localRepository=repository;
    const created=await session.createLocalProject({name:'Import',folder});
    const id='a_'+'e'.repeat(32),url='/api/projects/other/assets/'+id;
    const resource=createResource('smartTable',{name:'Image'});
    const table=resource.smartTable.tables[0];
    table.fields.push({id:'files',title:'图片',type:'attachment'});
    table.records.push({id:'row',values:{files:[{url,name:'art.gif',mime:'image/gif'}]}});
    const prepared=await prepareLocalSmartTableImport(resource,repository,created.id,{directory:true});
    const real=window.fetch,requests=[];
    let allowed=false;
    window.fetch=async (input,options)=>{
      if(typeof input!=='string'||!input.startsWith('/api/projects/'))return real(input,options);
      requests.push([input===url+'?download=1',options.credentials,options.redirect]);
      return allowed?new Response(Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'),c=>c.charCodeAt(0)),
        {headers:{'Content-Type':'image/gif'}}):new Response(null,{status:403});
    };
    await session.commit([{kind:'resource:add',resource:prepared.resource}],{
      importedMissingAssetIds:prepared.missingAssetIds,importedImageSources:prepared.imageSources});
    await session.flushLocalWrites();
    const pending=session.pendingFolderImages,version=session.localRecordVersion;
    await session.retryFolderImages();
    const unchanged=session.localRecordVersion===version;
    allowed=true;
    await session.retryFolderImages();
    window.fetch=real;
    const exported=await repository.exportBundle(created.id);
    const file=exported.project.resources[0].smartTable.tables[0].records.at(-1).values.files[0];
    return {requests,pending,unchanged,remaining:session.pendingFolderImages,asset:exported.assets[0].id===id,
      local:file.url==='local-asset:'+id&&!JSON.stringify(exported.project).includes('/api/projects/')};
  })()`);
  assert.deepEqual(result,{requests:Array(3).fill([true,'same-origin','error']),pending:1,unchanged:true,remaining:0,asset:true,local:true});
});

test('AI_RULES.json follows the published folder generation, never overrides a project, and retires with its generation', {skip:!executable,timeout:60000},async t=>{
  const evaluate=await localProjectBrowser(t);
  const result=await evaluate(`(async()=>{
    const {createLocalProjectRepository}=await import('/local-projects.js');
    const {createLocalProject}=await import('/wiki-demo.js');
    const {normalizeAiRules,aiRulesFileText}=await import('/core/ai-rules.js');
    const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('ai-rules',{create:true});
    const workspaceId='ws_'+'8'.repeat(64);
    let repository=await createLocalProjectRepository({workspaceId});
    const rules=normalizeAiRules({version:1,instructions:'交付前复核',requiredPaths:['设计/交付'],intervalMinutes:60});
    const project=createLocalProject();
    project.aiRules=rules;
    const record=await repository.createDirectory({name:project.name,project,folder});
    const dir=await folder.getDirectoryHandle('manifest');
    const published=async()=>dir.getDirectoryHandle(JSON.parse(await (await (await folder.getFileHandle('manifest.json')).getFile()).text()).generation);
    const first=await published();
    const file=await first.getFileHandle('AI_RULES.json');
    const original=(await (await file.getFile()).text())===aiRulesFileText(rules);
    const writer=await file.createWritable();
    await writer.write('{"version":1,"instructions":"不可信的手动修改"}');
    await writer.close();
    repository.close();
    repository=await createLocalProjectRepository({workspaceId});
    const current=await repository.read(record.id);
    const restored=current.project.aiRules.instructions;
    current.project.aiRules.instructions='先写摘要';
    const next=await repository.save(record.id,current.project,{expectedVersion:current.version});
    const second=await published();
    const updated=JSON.parse(await (await (await second.getFileHandle('AI_RULES.json')).getFile()).text()).instructions;
    delete next.project.aiRules;
    await repository.save(record.id,next.project,{expectedVersion:next.version});
    const cleared=await published();
    const missing=await cleared.getFileHandle('AI_RULES.json').then(()=>false,error=>error.name==='NotFoundError');
    const absent=(await repository.read(record.id)).project.aiRules===undefined;
    const retired=await first.getFileHandle('AI_RULES.json').then(()=>false,error=>error.name==='NotFoundError');
    repository.close();
    return {original,restored,updated,missing,absent,retired};
  })()`);
  assert.deepEqual(result,{original:true,restored:'交付前复核',updated:'先写摘要',missing:true,absent:true,retired:true});
});
