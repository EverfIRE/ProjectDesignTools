import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {request} from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import tls from 'node:tls';
import {fileURLToPath} from 'node:url';
import {createApp} from '../server/app.js';

const entry=fileURLToPath(new URL('../third-party/luojian-mcp/dist/server.cjs',import.meta.url));

function post(url,ca,body){
  return new Promise((resolve,reject)=>{
    const req=request(url,{method:'POST',ca,agent:false,headers:{'content-type':'application/json'}},async response=>{
      try{
        const chunks=[];
        for await(const chunk of response)chunks.push(chunk);
        const data=JSON.parse(Buffer.concat(chunks).toString());
        assert.ok(response.statusCode>=200&&response.statusCode<300,data.code);
        resolve(data);
      }catch(error){reject(error);}
    });
    req.on('error',reject);
    req.end(JSON.stringify(body));
  });
}

// Use only the shipped stdio entry and an isolated home. Never read the local
// user's profile, nickname export, known-server pins or exchange directory.
async function client(root,profile,children){
  const home=await mkdtemp(join(root,'profile-'));
  const config=join(home,'config.json');
  await writeFile(config,JSON.stringify(profile),{mode:0o600});
  const child=spawn(process.execPath,[entry],{cwd:home,stdio:['pipe','pipe','pipe'],
    env:{HOME:home,USERPROFILE:home,TMPDIR:home,TEMP:home,TMP:home,LUOJIAN_CONFIG:config,
      ...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})}});
  const closed=once(child,'close');
  children.push(async()=>{child.kill();await closed;});
  child.stderr.resume();
  const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
  let last=0;
  const send=payload=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...payload})+'\n');
  async function rpc(method,params){
    const id=++last;
    send({id,method,params});
    for(;;){
      const {value,done}=await lines.next();
      assert.ok(!done,'MCP process exited before replying to '+method);
      const message=JSON.parse(value);
      if(message.method?.startsWith('notifications/'))continue;
      assert.equal(message.id,id);
      assert.equal(message.error,undefined);
      return message.result;
    }
  }
  await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'local-fixture',version:'1.0.0'}});
  send({method:'notifications/initialized'});
  async function call(name,args={},expectedError=false){
    const result=await rpc('tools/call',{name,arguments:args});
    assert.equal(Boolean(result.isError),expectedError,name+' '+(result.isError?result.content[0].text:''));
    return JSON.parse(result.content[0].text);
  }
  assert.equal((await call('connection')).url,profile.url);
  const tools=(await rpc('tools/list',{})).tools.map(item=>item.name);
  for(const name of ['catalog','preview_changes','apply_changes','read_project','save_file'])assert.ok(tools.includes(name),name);
  return call;
}

test('bundled MCP stdio discovers new server actions, previews, writes and reads with revision and reader checks',
  {timeout:30000,skip:typeof tls.setDefaultCACertificates!=='function'},async t=>{
  const root=await mkdtemp(join(tmpdir(),'luojian-stdio-'));
  const children=[];
  let app;
  t.after(async()=>{
    await Promise.all(children.map(stop=>stop()));
    await app?.close();
    await rm(root,{recursive:true,force:true});
  });
  app=await createApp({dataDir:join(root,'data'),host:'127.0.0.1',port:0,tls:{},automationTickMs:0});
  const url='https://127.0.0.1:'+app.port,ca=await readFile(app.caPath);
  const password='fixture-editor-key',readerPassword='fixture-reader-key';
  const {project}=await post(url+'/api/projects',ca,{name:'MCP 临时工程',nickname:'创建者',password,readerPassword,pages:[],resources:[]});
  const projectId=project.id,profile={url,projectId,caFile:app.caPath};
  const call=await client(root,{...profile,role:'editor',nickname:'陈小雨',password},children);
  const workspace=await call('workspace');
  assert.ok(JSON.stringify(workspace).includes(projectId));
  const joined=await call('join_project',{projectId});
  assert.equal(joined.role,'editor');
  assert.equal(joined.nickname,'陈小雨');
  const {actions}=await call('catalog');
  for(const action of ['board.edit','spreadsheet.edit','smartTable.edit','project.batch'])assert.ok(actions.includes(action),action);
  const schema=async(name,pointer)=>(await call('catalog',{name,pointer})).data;
  const operations=await schema('board.edit','/parameters/properties/operations/items/anyOf');
  assert.ok(operations.some(item=>item.properties.type.const==='element:update'));
  const edits=await schema('spreadsheet.edit','/parameters/properties/edit/anyOf');
  assert.ok(edits.some(item=>item.properties.kind.const==='view.upsert'));
  assert.ok((await schema('smartTable.edit','/parameters/properties/operations/items/properties/type/enum')).includes('record:style'));

  const board={resourceId:'canvas'},pageId='board_page',sheet={resourceId:'book'};
  const change={projectId,expectedRevision:joined.revision,requestId:'stdio_create',action:'project.batch',args:{steps:[
    {action:'resource.create',args:{type:'visualBoard',id:board.resourceId,name:'编辑演示'}},
    {action:'page.create',args:{kind:'board',id:pageId,title:'评审',...board}},
    {action:'board.edit',args:{pageId,operations:[{type:'element:add',element:{kind:'note',id:'note',x:40,y:35,w:200,h:120,text:'待核对'}}]}},
    {action:'resource.create',args:{type:'spreadsheet',id:sheet.resourceId,name:'明细'}},
    {action:'spreadsheet.edit',args:{...sheet,edit:{kind:'sheet.add',sheetId:'sales',name:'销售额'}}},
    {action:'spreadsheet.edit',args:{...sheet,edit:{kind:'view.upsert',view:{id:'chart',title:'月度',type:'bar',source:{sheetId:'sales',range:'A1:B3'}}}}},
    {action:'smartTable.create',args:{id:'tasks',name:'任务',tableId:'list',fields:[{type:'text',id:'title',title:'任务名'}],records:[{id:'task',values:{title:'整理'}}]}},
    {action:'smartTable.edit',args:{resourceId:'tasks',operations:[{type:'record:style',tableId:'list',recordIds:['task'],styles:[{fieldId:'title',textColor:'#112233'}]}]}},
  ]}};
  const preview=await call('preview_changes',{...change,inspect:'/project/resources/0/board/elements/0/text'});
  assert.equal(preview.dryRun,true);
  assert.equal(preview.editingGuide.current.activePages,1);
  const overview=await call('read_project',{projectId});
  assert.equal(overview.editingGuide.current.activePages,0);
  assert.match(overview.editingGuide.layout,/12 列/);
  assert.match(overview.editingGuide.hierarchy,/parentId/);
  assert.match(overview.editingGuide.links,/resourceId/);
  assert.deepEqual((await call('read_project',{projectId,view:'layout'})).editingGuide,overview.editingGuide);
  assert.equal(preview.preview.data,'待核对');
  assert.equal((await call('read_project',{projectId})).revision,joined.revision);
  const saved=await call('apply_changes',change);
  assert.equal(saved.revision,joined.revision+1);
  assert.equal((await call('apply_changes',change)).deduplicated,true);
  const read=async(id,pointer,atRevision=saved.revision)=>
    (await call('read_project',{projectId,view:'resource',id,pointer:'/resource/'+pointer,atRevision})).data;
  assert.equal(await read('canvas','board/elements/0/text'),'待核对');
  assert.equal(await read('book','workbook/extensions/views/0/source/sheetId'),'sales');
  assert.equal(await read('tasks','smartTable/tables/0/records/0/cellStyles/title/textColor'),'#112233');
  const update={projectId,expectedRevision:saved.revision,requestId:'stdio_update',action:'board.edit',
    args:{...board,operations:[{type:'element:update',elementId:'note',patch:{text:'已核对'}}]}};
  await call('preview_changes',update);
  const result=await call('apply_changes',update);
  assert.equal(result.revision,saved.revision+1);
  assert.equal(await read('canvas','board/elements/0/text',result.revision),'已核对');
  assert.equal((await call('apply_changes',{...update,requestId:'stdio_stale'},true)).code,'STALE_REVISION');
  // Use an existing reader token without the client's local read-only flag,
  // exercising the permission check at the server rather than a client guard.
  const reader=await post(url+'/api/v1/projects/'+projectId+'/join',ca,{password:readerPassword,nickname:'只读成员',role:'reader'});
  const readonly=await client(root,{...profile,sessionToken:reader.token,nickname:'只读成员'},children);
  assert.equal((await readonly('join_project',{projectId})).revision,result.revision);
  const pageMarkdown=await readonly('read_project',{projectId,view:'markdown',id:pageId,atRevision:result.revision});
  assert.equal(pageMarkdown.revision,result.revision);
  assert.match(pageMarkdown.text,/已核对/);
  const file={projectId,kind:'markdown',scope:'resource',id:board.resourceId,file:'canvas.md'};
  const stale=await readonly('save_file',{...file,atRevision:saved.revision},true);
  assert.equal(stale.code,'STALE_REVISION');
  assert.equal(stale.revision,result.revision);
  const receipt=await readonly('save_file',{...file,atRevision:result.revision});
  assert.equal(receipt.projectId,projectId);
  assert.equal(receipt.revision,result.revision);
  assert.match(await readFile(receipt.path,'utf8'),/已核对/);
  const denied={...update,requestId:'stdio_reader',expectedRevision:result.revision,args:{...board,
    operations:[{type:'element:update',elementId:'note',patch:{text:'不得写入'}}]}};
  for(const method of ['preview_changes','apply_changes']){
    assert.equal((await readonly(method,denied,true)).code,'READ_ONLY');
  }
  assert.equal(await read('canvas','board/elements/0/text',result.revision),'已核对');
});
