import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {request} from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {mcpEntry as entry,skipMcp} from './helpers/project-design-mcp.js';
import {randomBytes} from 'node:crypto';
import {projectRecordPath} from '../server/project-paths.js';
import {createApp} from '../server/app.js';

function exchange(url,ca,{body,headers,method=body?'POST':'GET'}={}){
  return new Promise((resolve,reject)=>{
    const req=request(url,{method,ca,agent:false,headers:{'content-type':'application/json',...headers}},async response=>{
      try{
        const chunks=[];
        for await(const chunk of response)chunks.push(chunk);
        const data=response.statusCode>=300&&response.statusCode<400?null:JSON.parse(Buffer.concat(chunks).toString());
        resolve({data,headers:response.headers,status:response.statusCode});
      }catch(error){reject(error);}
    });
    req.on('error',reject);
    req.end(JSON.stringify(body));
  });
}

async function post(url,ca,body){
  const {status,data}=await exchange(url,ca,{body});
  assert.ok(status>=200&&status<300,data.code);
  return data;
}

// Use only the ProjectDesign stdio entry and an isolated home. Never read the local
// user's profile, nickname export, known-server pins or exchange directory.
async function client(root,profile,children,existingHome,captureLauncher=false){
  const home=existingHome??await mkdtemp(join(root,'profile-'));
  const config=join(home,'config.json');
  await writeFile(config,JSON.stringify(profile),{mode:0o600});
  // Capture only the operating-system launch boundary, without touching
  // the actual desktop or its default browser profile.
  const hook=join(home,'launcher.cjs');
  if(captureLauncher)await writeFile(hook,`
    const cp=require('node:child_process');
    cp.spawn=(command,args,options)=>{
      const child=new (require('node:events').EventEmitter)();
      require('node:fs').writeFileSync('opened.json',JSON.stringify({command,args,shell:options.shell,
        privateEnv:Object.keys(options.env).some(k=>k.startsWith('LUOJIAN_'))}));
      process.nextTick(()=>child.emit('exit',0));
      return child;
    };
    require('node:module').syncBuiltinESMExports();
  `);
  const child=spawn(process.execPath,captureLauncher?['--require',hook,entry]:[entry],{cwd:home,stdio:['pipe','pipe','pipe'],
    env:{HOME:home,USERPROFILE:home,TMPDIR:home,TEMP:home,TMP:home,LUOJIAN_CONFIG:config,...(captureLauncher?{DISPLAY:':test'}:{LUOJIAN_MCP_BROWSER:'manual'}),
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

test('ProjectDesign MCP stdio discovers new server actions, previews, writes and reads with revision and reader checks',
  {timeout:30000,skip:skipMcp},async t=>{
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
  const requests=[];
  app.server.on('request',req=>requests.push({method:req.method,source:req.headers['x-luojian-client']}));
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
  assert.ok(requests.some(r=>r.method==='GET'));
  assert.ok(requests.every(r=>r.source==='mcp'));
  requests.length=0;
  const saved=await call('apply_changes',change);
  assert.ok(requests.some(r=>r.method==='POST'&&r.source==='mcp'));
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

test('ProjectDesign stdio uses only browser consent for protected projects, attributes writes and renews across restarts',
  {timeout:45000,skip:skipMcp},async t=>{
  const root=await mkdtemp(join(tmpdir(),'luojian-device-')),children=[];
  const home=await mkdtemp(join(root,'account-')),monitorKey=randomBytes(32).toString('hex');
  const options={dataDir:join(root,'data'),host:'127.0.0.1',port:0,tls:{},monitorKey,automationTickMs:0};
  let app;
  t.after(async()=>{
    await Promise.all(children.map(stop=>stop()));
    await app?.close();
    await rm(root,{recursive:true,force:true});
  });
  app=await createApp(options);
  const url='https://127.0.0.1:'+app.port,ca=await readFile(app.caPath);
  const api=(path,input)=>exchange(url+'/api/'+path,ca,input);
  const monitor=async()=> (await api('local-runtime',{headers:{'X-Luojian-Local-Monitor':'1','X-Luojian-Monitor-Key':monitorKey}})).data.activity;
  const password='synthetic-editor-key',nickname='陈小雨';
  const creation=await api('projects',{body:{name:'授权验证',nickname,password,readerPassword:'fixture-reader-key',discoverable:false}});
  assert.equal(creation.status,201);
  const {project,token}=creation.data,projectId=project.id;
  const path='projects/'+projectId;
  const profile={url,caFile:app.caPath};
  const call=await client(root,profile,children,home);
  const consent=async(call,decision='approve',browser=creation)=>{
    const pending=await call('join_project',{projectId},true);
    assert.equal(pending.code,'MCP_LOGIN_PENDING');
    const link=new URL(pending.loginUrl);
    assert.equal(link.origin+link.pathname,url+'/mcp-login.html');
    const requestId=link.hash.slice(1),headers={Origin:url,Cookie:browser.headers['set-cookie'][0].split(';')[0]};
    const decide=body=>api(path+'/assets/mcp-login',{body:{requestId,...body},headers});
    assert.equal((await api('mcp-login/poll',{body:{requestId,verifier:'b'.repeat(43)}})).status,403);
    const check=await decide({decision:'check'});
    assert.equal(check.data.nickname,nickname);
    assert.equal(check.data.role,'editor');
    const approved=await decide({decision,identityKey:check.data.identityKey});
    assert.equal(approved.status,200);
    const result=await call('join_project',{projectId},decision==='deny');
    assert.equal((await api('mcp-login/info/'+requestId)).status,410);
    return result;
  };
  const joined=await consent(call);
  assert.equal(joined.role,'editor');
  assert.equal(joined.nickname,nickname);
  assert.equal(joined.revision,0);
  assert.equal((await call('join_project',{projectId})).nickname,nickname);
  assert.equal((await monitor()).users.filter(user=>user.source==='mcp').length,1);
  const change={projectId,action:'page.create',args:{title:'审阅资料',id:'review'},expectedRevision:0,requestId:'browser_mcp_edit'};
  const saved=await call('apply_changes',change);
  assert.equal(saved.revision,1);
  const read=await call('read_project',{projectId,view:'markdown',id:'review',atRevision:1});
  assert.match(read.text,/审阅资料/);
  const activity=await monitor();
  assert.equal(activity.recent[0].source,'mcp');
  assert.equal(activity.recent[0].nickname,nickname);
  const record=JSON.parse(await readFile(projectRecordPath(options.dataDir,projectId),'utf8'));
  assert.equal(record.appliedOperations.at(-1).actor.kind,'mcp');
  assert.equal(record.appliedOperations.at(-1).actor.name,nickname);
  assert.equal(record.mcpGrants.length,1);
  const dir=join(home,'.config','luojian-mcp','grants'),[file]=await readdir(dir);
  const stored=await readFile(join(dir,file),'utf8');
  for(const value of [stored,token,password,monitorKey]){
    assert.ok(!JSON.stringify([joined,saved,read,activity,record]).includes(value),'credential leaked');
  }
  assert.equal((await consent(await client(root,profile,children),'deny')).code,'MCP_LOGIN_DENIED');
  const port=app.port;
  await app.close();
  const migrated=join(root,'moved-data');
  await rename(options.dataDir,migrated);
  options.dataDir=migrated;
  app=await createApp({...options,port});
  profile.caFile=app.caPath;
  const history=await monitor();
  assert.equal(history.recent[0].nickname,nickname);
  assert.equal(history.recent[0].restored,true);
  const resumed=await client(root,profile,children,home);
  assert.equal((await resumed('join_project',{projectId})).nickname,nickname);
  assert.equal((await resumed('apply_changes',change,true)).code,'HISTORY_EXPIRED');
  assert.equal((await resumed('logout_project',{projectId})).grantRemoved,true);
  assert.deepEqual(await readdir(dir),[]);
  const newLogin=await api(path+'/join',{body:{password,nickname,role:'editor'}});
  assert.equal((await consent(resumed,'approve',newLogin)).nickname,nickname);
  const updated=await api(path+'/access',{method:'PUT',headers:{Authorization:'Bearer '+newLogin.data.token},body:{expectedRevision:1,accessMode:'protected',password:'changed-editor-key'}});
  assert.equal(updated.status,200,updated.data.code);
  assert.equal((await resumed('join_project',{projectId},true)).code,'MCP_LOGIN_PENDING');
  assert.deepEqual(await readdir(dir),[]);
  assert.equal(JSON.parse(await readFile(projectRecordPath(options.dataDir,projectId),'utf8')).mcpGrants,undefined);
});

test('automatic launcher hands off a one-use link and WPS writes retain the consenting identity',
  {timeout:45000,skip:skipMcp},async t=>{
  const root=await mkdtemp(join(tmpdir(),'luojian-launch-')),children=[];
  const home=await mkdtemp(join(root,'account-')),dataDir=join(root,'data');
  const monitorKey=randomBytes(32).toString('hex'),name='测试孙小静';
  const wpsOAuthClient={appId:'fixture',redirectUri:'https://127.0.0.1/api/auth/wps/callback',
    authorizationUrl:state=>'https://login.example/?state='+state,
    exchangeCode:async code=>({accessToken:code,expiresIn:3600,tokenType:'bearer'}),
    fetchUser:async id=>({id,companyId:'company',name})};
  const app=await createApp({host:'127.0.0.1',port:0,tls:{},dataDir,wpsOAuthClient,wpsEnv:{},monitorKey,automationTickMs:0});
  t.after(async()=>{
    await Promise.all(children.map(stop=>stop()));
    await app.close();
    await rm(root,{recursive:true,force:true});
  });
  const url='https://127.0.0.1:'+app.port,ca=await readFile(app.caPath);
  const api=(path,input)=>exchange(url+'/api/'+path,ca,input);
  const start=await api('auth/wps/start');
  const state=new URL(start.headers.location).searchParams.get('state');
  const login=await api('auth/wps/callback?code=isolated&state='+state,{headers:{Cookie:start.headers['set-cookie'][0].split(';')[0]}});
  const Cookie=login.headers['set-cookie'].find(value=>value.startsWith('lw_wps_identity=')).split(';')[0];
  const headers={Cookie,Origin:url};
  const created=await api('projects',{headers,body:{name:'浏览器授权',accessMode:'wps'}});
  const projectId=created.data.project.id;
  const call=await client(root,{url,caFile:app.caPath,nickname:'不应使用的本地值'},children,home,true);
  const opened=async()=>{
    for(let i=0;i<200;i++){
      const data=await readFile(join(home,'opened.json'),'utf8').catch(()=>null);
      if(data)return JSON.parse(data);
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    assert.fail('did not receive a launch request');
  };
  const approve=async()=>{
    const {command,args,shell,privateEnv}=await opened();
    assert.match(command,/(?:open|rundll32\.exe)$/i);
    assert.equal(shell,false);
    assert.equal(privateEnv,false);
    const link=new URL(args.at(-1));
    assert.equal(link.origin+link.pathname+link.search,url+'/mcp-login.html');
    const requestId=link.hash.slice(1);
    assert.match(requestId,/^[\w-]{43}$/);
    const decide=body=>api('projects/'+projectId+'/assets/mcp-login',{headers,body:{requestId,...body}});
    const check=await decide({decision:'check'});
    assert.equal(check.data.nickname,name);
    const approved=await decide({decision:'approve',identityKey:check.data.identityKey});
    assert.equal(approved.data.approved,true);
  };
  const [joined]=await Promise.all([call('join_project',{projectId}),approve()]);
  assert.equal(joined.nickname,name);
  assert.equal(joined.authProvider,'wps');
  assert.equal(joined.access.canManageAccess,false);
  const saved=await call('apply_changes',{projectId,expectedRevision:joined.revision,requestId:'unique_wps',action:'page.create',args:{title:'核对作者'}});
  const record=JSON.parse(await readFile(projectRecordPath(dataDir,projectId),'utf8'));
  const {actor}=record.appliedOperations.at(-1);
  assert.equal(actor.kind,'mcp');
  assert.equal(actor.name,name);
  assert.match(actor.subjectId,/^wps:[a-f0-9]{64}$/);
  const {activity}=(await api('local-runtime',{headers:{'X-Luojian-Local-Monitor':'1','X-Luojian-Monitor-Key':monitorKey}})).data;
  const row=activity.recent[0];
  assert.equal(row.source,'mcp');
  assert.equal(row.nickname,name);
  assert.equal(row.revision,saved.revision);
  assert.equal(row.account,actor.subjectId.slice(4,14));
  assert.equal(row.authProvider,'wps');
});

test('stdio MCP reads project AI_RULES.json, cannot relax it, and checks actions, native operations and attachment names',
  {timeout:30000,skip:skipMcp},async t=>{
  const {projectRules,saveRulesFromWorkspace}=await import('./helpers/ai-rules-fixture.js');
  const {makeAttachmentPdf}=await import('./helpers/pdf-fixture.js');
  const {createPage}=await import('../public/core/wiki.js');
  const root=await mkdtemp(join(tmpdir(),'luojian-stdio-ai-rules-'));
  const children=[];
  const app=await createApp({dataDir:join(root,'data'),host:'127.0.0.1',port:0,tls:{},automationTickMs:0});
  t.after(async()=>{
    await Promise.all(children.map(stop=>stop()));
    await app.close();
    await rm(root,{recursive:true,force:true});
  });
  const url='https://127.0.0.1:'+app.port,ca=await readFile(app.caPath),password='fixture-editor-key';
  const owner=await post(url+'/api/projects',ca,{name:'MCP 规则项目',nickname:'创建者',password,pages:[]});
  const projectId=owner.project.id,fileRoot=await mkdtemp(join(root,'exchange-'));
  assert.equal(await saveRulesFromWorkspace(app,owner),1);
  const requests=[];
  app.server.on('request',req=>requests.push({url:req.url,source:req.headers['x-luojian-client']}));
  const call=await client(root,{url,projectId,caFile:app.caPath,role:'editor',nickname:'张晴',password,fileRoot},children);
  const joined=await call('join_project',{projectId});
  assert.equal(joined.revision,1);
  for(const view of ['overview','layout']){
    const {editingGuide}=await call('read_project',{projectId,view});
    assert.equal(editingGuide.rulesFile,'AI_RULES.json');
    assert.deepEqual(editingGuide.aiRules,projectRules);
  }
  const write={projectId,expectedRevision:1};
  const invalidAction={...write,requestId:'invalid_action',action:'page.create',args:{id:'wrong',title:'随手记录'}};
  const invalidOp={...write,requestId:'invalid_operation',ops:[{kind:'page:add',page:createPage('错误目录',{id:'wrong'})}]};
  const bypass={...write,requestId:'disable',ops:[{kind:'project:ai-rules',rules:null,expectedRevision:1}]};
  for(const tool of ['preview_changes','apply_changes']){
    assert.equal((await call(tool,invalidAction,true)).code,'AI_RULE_VIOLATION');
    assert.equal((await call(tool,invalidOp,true)).code,'AI_RULE_VIOLATION');
    assert.equal((await call(tool,bypass,true)).code,'AI_RULES_FORBIDDEN');
  }
  const file='草案.pdf';
  await writeFile(join(fileRoot,file),makeAttachmentPdf());
  const upload={projectId,file,mime:'application/pdf',requestId:'attachment_wrong'};
  assert.equal((await call('upload_asset',upload,true)).code,'AI_RULE_VIOLATION');
  const unchanged=await call('read_project',{projectId});
  assert.equal(unchanged.revision,1);
  assert.deepEqual(unchanged.editingGuide.aiRules,projectRules);
  const {asset}=await call('upload_asset',{...upload,requestId:'attachment_ok',name:'附件-草案.pdf'});
  const block={id:'brief',type:'pdf',url:asset.url,assetId:asset.id,alt:asset.name};
  const elsewhere={...write,requestId:'misplaced_pdf',action:'page.create',args:{id:'other',title:'资料',blocks:[block]}};
  for(const tool of ['preview_changes','apply_changes']){
    assert.equal((await call(tool,elsewhere,true)).code,'AI_RULE_VIOLATION');
  }
  const approved={...write,requestId:'compliant',action:'project.batch',args:{steps:[
    {action:'page.create',args:{id:'folder',title:'设计'}},
    {action:'page.create',args:{id:'draft',parentId:'folder',title:'文档-草案',blocks:[block]}},
  ]}};
  const preview=await call('preview_changes',approved);
  assert.equal(preview.dryRun,true);
  assert.deepEqual(preview.editingGuide.aiRules,projectRules);
  assert.equal((await call('apply_changes',approved)).revision,2);
  const saved=await call('read_project',{projectId,view:'page',id:'draft',pointer:'/page/title'});
  assert.equal(saved.data,'文档-草案');
  const content='打开团队工作空间，核对过期的登录凭证并重新校验绑定账号的访问权限。';
  const entry=(id,title)=>({action:'page.create',args:{id,title,parentId:'folder',tags:['权限','WPS'],
    blocks:[{id:'text_'+id,type:'markdown',content}]}});
  const pair={projectId,expectedRevision:2,requestId:'duplicate_batch',action:'project.batch',args:{steps:[
    entry('original','文档-登录故障修复'),entry('copy','文档-修复登陆报错'),
  ]}};
  const previewPair=await call('preview_changes',pair);
  const match=previewPair.editingGuide.duplicateCheck.matches[0];
  assert.equal(match.level,'high');
  assert.equal(match.scores.tags,100);
  assert.equal(match.matchId,'original');
  assert.equal((await call('read_project',{projectId})).revision,2);
  assert.equal(await saveRulesFromWorkspace(app,owner,{...projectRules,duplicateCheck:'block'}),3);
  for(const tool of ['preview_changes','apply_changes']){
    const error=await call(tool,{...pair,expectedRevision:3},true);
    assert.equal(error.code,'AI_RULE_VIOLATION');
    assert.match(error.message,/original.*高度重复/);
  }
  assert.equal((await call('read_project',{projectId})).revision,3);
  assert.equal(await saveRulesFromWorkspace(app,owner,{...projectRules,writeLimits:{maxTags:1,tagMode:'existing'}}),4);
  const scoped=await call('read_project',{projectId,view:'overview'});
  assert.equal(scoped.editingGuide.aiRules.writeLimits.tagMode,'existing');
  const tagged=createPage('文档-测试',{id:'tag_new',parentId:'folder',tags:['新标签']});
  for(const tool of ['preview_changes','apply_changes']){
    const op={projectId,expectedRevision:4,requestId:'blocked_tag',ops:[{kind:'page:add',page:tagged}]};
    const error=await call(tool,op,true);
    assert.equal(error.code,'AI_RULE_VIOLATION');
    assert.match(error.message,/复用写入前/);
  }
  assert.equal((await call('read_project',{projectId})).revision,4);
  for(const route of ['actions','operations','assets']){
    assert.ok(requests.some(req=>req.source==='mcp'&&req.url.startsWith('/api/v1/projects/'+projectId+'/'+route)),route);
  }
});
