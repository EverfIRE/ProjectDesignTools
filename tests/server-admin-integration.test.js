import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import https from 'node:https';
import {createApp} from '../server/app.js';
import {createAdmin} from '../scripts/server-admin.mjs';

const hex=()=>randomBytes(32).toString('hex');
function api(t,server,key){
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  return async (path,input,extra={})=>{
    const response=await fetch(origin+path,{method:input?'POST':'GET',headers:{
      Authorization:'Bearer '+key,Origin:origin,'Content-Type':'application/json',...extra
    },body:input?(typeof input==='string'?input:JSON.stringify(input)):undefined});
    return {status:response.status,data:await response.json()};
  };
}

test('console WPS requests require credentials and explicit origin, serialize changes and conceal process errors',async t=>{
  const key=hex(),state={configured:false,version:''},payload={action:'save',appId:'fixture',appSecret:'synthetic-secret',
    version:'',redirectUri:'https://intranet.example/api/auth/wps/callback'};
  let resolve,reads=0,writes=0;
  const blocked=new Promise(done=>{resolve=done;});
  // Resolve the callback against this fixture, independent of any installed service.
  const status=async()=>({runtime:{access:{origin:'https://intranet.example'}}});
  const admin=await createAdmin({port:0,key,status,readWps:async()=>{reads++;return state;},
    saveWps:async input=>{writes++;await blocked;throw Error(input.appSecret);}});
  const call=api(t,admin,key);
  assert.equal((await call('/identity')).data.protocol,10);
  assert.equal((await call('/wps/read',{}, {Authorization:''})).status,401);
  assert.equal((await call('/wps/read',{}, {Origin:''})).status,403);
  assert.equal((await call('/wps/read',{unexpected:1})).status,400);
  assert.equal(reads,0);
  assert.deepEqual((await call('/wps/read',{})).data,state);
  for(const invalid of ['{"appSecret":"synthetic-secret" invalid', {...payload,unexpected:1}, {...payload,redirectUri:'file:///bad'}]){
    const result=await call('/wps',invalid);
    assert.equal(result.status,400);
    assert.doesNotMatch(JSON.stringify(result),/synthetic-secret/);
  }
  assert.equal((await call('/wps',{...payload,redirectUri:'https://other.example/api/auth/wps/callback'})).status,400);
  assert.equal(writes,0);
  const first=call('/wps',payload);
  for(let i=0;!writes&&i<50;i++)await new Promise(done=>setTimeout(done,5));
  try{
    assert.equal(writes,1);
    assert.equal((await call('/wps/read',{})).status,409);
    assert.equal((await call('/wps-projects/PROJ',{wpsMembers:[]})).status,409);
  } finally {resolve();}
  assert.doesNotMatch(JSON.stringify(await first),/synthetic-secret/);
  assert.equal((await call('/wps/read',{})).status,200);
});

test('authenticated console relays only allowed WPS management calls to a separate TLS service without disclosing either key',async t=>{
  const base=await mkdtemp(join(tmpdir(),'luojian-admin-tls-'));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const previous=process.env.ProgramFiles;
  process.env.ProgramFiles=base;
  let controller;
  try{controller=await import('../scripts/server-admin.mjs?isolated-installation');}
  finally{if(previous===undefined)delete process.env.ProgramFiles;else process.env.ProgramFiles=previous;}
  const service=join(base,'LuojianWorkspaceService'),dataDir=join(base,'data'),monitorKey=hex(),key=hex();
  const provider={appId:'fixture',redirectUri:'https://127.0.0.1/api/auth/wps/callback',
    authorizationUrl:state=>'https://login.example/?state='+state,
    exchangeCode:async code=>({accessToken:code,expiresIn:3600,tokenType:'bearer'}),
    fetchUser:async id=>({id,companyId:'company',name:'测试'+id})};
  const app=await createApp({dataDir,tls:{},monitorKey,wpsEnv:{},wpsOAuthClient:provider,wpsEnterpriseContacts:true,
    wpsDepartmentDirectory:{listAccessDirectory:async()=>({items:[{name:'测试成员',id:'user'}]})}});
  t.after(()=>app.close());
  const ca=await readFile(app.caPath);
  const local=(path,cookie,body,extra={})=>new Promise((resolve,reject)=>{
    const req=https.request({hostname:'127.0.0.1',port:app.port,path,ca,method:body?'POST':'GET',
      headers:{...(cookie?{Cookie:cookie}:{}),'Content-Type':'application/json',...extra}},res=>{
        let text='';res.on('data',chunk=>text+=chunk);
        res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,text}));
      });
    req.on('error',reject);req.end(body&&JSON.stringify(body));
  });
  const start=await local('/api/auth/wps/start');
  const state=new URL(start.headers.location).searchParams.get('state');
  const login=await local('/api/auth/wps/callback?code=owner&state='+state,start.headers['set-cookie'][0].split(';')[0]);
  const identity=login.headers['set-cookie'].find(v=>v.startsWith('lw_wps_identity=')).split(';')[0];
  const created=await local('/api/projects',identity,{name:'非公开项目',accessMode:'wps',discoverable:false});
  assert.equal(created.status,201,created.text);
  const {project,token}=JSON.parse(created.text);
  await mkdir(join(service,'logs'),{recursive:true});
  await writeFile(join(service,'service.json'),JSON.stringify({Root:process.cwd(),DataDir:dataDir,Host:'127.0.0.1',Port:app.port}));
  await writeFile(join(service,'logs/service.log'),'callback?code=synthetic-secret\nAuthorization: Bearer synthetic-secret\nappSecret=synthetic-secret');
  await writeFile(join(service,'monitor.key'),monitorKey);
  const call=api(t,await controller.createAdmin({port:0,key}),key);
  const status=await call('/status');
  assert.equal(status.status,200);
  assert.equal(status.data.runtime.activity.users[0].nickname,'测试owner');
  assert.equal(status.data.runtime.wps.available,true);
  const releasePath='/api/v1/projects/'+project.id+'/version-status';
  const observed=async()=>JSON.parse((await local(releasePath,null,null,{Authorization:'Bearer '+token})).text).release;
  const release=await observed();
  assert.equal(release.state,'aligned');
  assert.equal(release.controllers[0].kind,'local');
  assert.equal(release.controllers[0].version,status.data.runtime.version);
  assert.doesNotMatch(JSON.stringify(release),/synthetic-secret|monitor|测试owner/);
  await local('/api/local-runtime',null,null,{'X-Luojian-Local-Monitor':'1',
    'X-Luojian-Controller':JSON.stringify({kind:'remote',version:'0.0.1',operation:'update'})});
  assert.deepEqual(await observed(),release);
  assert.deepEqual((await controller.readDiagnosticStatus(service)).runtime.activity,undefined);
  assert.equal((await call('/wps-projects',undefined,{Authorization:''})).status,401);
  assert.equal((await call('/wps-projects?path=api')).status,404);
  const list=await call('/wps-projects');
  assert.equal(list.data.projects[0].id,project.id);
  const path='/wps-projects/'+project.id;
  const policy=await call(path);
  assert.equal(policy.data.access.wpsOwner.userId,'owner');
  const users=await call(path+'/directory?kind=users');
  assert.equal(users.data.items[0].id,'user');
  const input={expectedAccessRevision:0,wpsMembers:[{companyId:'company',userId:'user',role:'reader'}],wpsGroups:[]};
  assert.equal((await call(path,input,{Origin:'https://another.example'})).status,403);
  const saved=await call(path,input);
  assert.equal(saved.data.accessRevision,1,JSON.stringify(saved));
  assert.deepEqual(saved.data.access.wpsMembers,input.wpsMembers);
  const stale=await call(path,input);
  assert.equal(stale.status,409);
  assert.match(stale.data.error,/已变化/);
  const events=(await call('/status')).data.adminEvents;
  assert.deepEqual(events.map(e=>e.status),[409,200]);
  assert.equal(events[0].projectId,project.id);
  assert.equal(events[0].code,'ACCESS_CHANGED');
  const verifier=randomBytes(32).toString('base64url');
  const challenge=createHash('sha256').update(verifier).digest('base64url');
  const {requestId}=JSON.parse((await local('/api/mcp-login/start',null,{projectId:project.id,challenge})).text);
  const decision=body=>local('/api/projects/'+project.id+'/assets/mcp-login',identity,{requestId,...body},{Origin:'https://127.0.0.1:'+app.port});
  const {identityKey}=JSON.parse((await decision({decision:'check'})).text);
  assert.equal((await decision({decision:'approve',identityKey})).status,200);
  const issued=JSON.parse((await local('/api/mcp-login/poll',null,{requestId,verifier})).text);
  assert.equal(issued.authProvider,'wps');
  assert.equal((await local('/api/local-admin/mcp-grants',identity)).status,404);
  assert.equal((await call('/mcp-grants',undefined,{Authorization:''})).status,401);
  assert.equal((await call('/mcp-grants?credentials=1')).status,404);
  const grants=await call('/mcp-grants');
  assert.equal(grants.data.grants.length,1);
  const [{id,nickname}]=grants.data.grants;
  assert.equal(nickname,'测试owner');
  const revoke={projectId:project.id,id},route='/mcp-grants/revoke';
  assert.equal((await call(route,revoke,{Origin:''})).status,403);
  assert.equal((await call(route,revoke,{Authorization:''})).status,401);
  assert.equal((await call(route,{...revoke,role:'reader'})).status,400);
  assert.deepEqual((await call(route,revoke)).data,{revoked:true});
  assert.equal((await call(route,revoke)).status,409);
  assert.deepEqual((await call('/mcp-grants')).data.grants,[]);
  assert.equal((await local('/api/mcp-login/resume',null,{projectId:project.id,grant:issued.grant})).status,401);
  const final=await call('/status');
  assert.ok(final.data.adminEvents.some(row=>row.action==='撤销 MCP 授权'&&row.projectId===project.id&&row.status===200));
  assert.ok(!JSON.stringify(final).includes(id));
  const all=JSON.stringify([status,list,policy,users,saved,grants,final]);
  for(const value of [issued.grant,issued.token,verifier,identityKey])assert.equal(all.includes(value),false);
  for(const value of [key,monitorKey,token,'synthetic-secret'])assert.equal(all.includes(value),false);
  await rm(join(service,'monitor.key'));
  assert.equal((await call('/status')).data.runtime.activity,undefined);
  assert.equal((await call(path)).status,400);
});

test('WPS directory diagnostics isolate new and running secrets across the console and TLS service',async t=>{
  const base=await mkdtemp(join(tmpdir(),'luojian-directory-console-'));
  const service=join(base,'LuojianWorkspaceService'),dataDir=join(base,'data');
  const previous=process.env.ProgramFiles;
  let controller;
  process.env.ProgramFiles=base;
  try{controller=await import('../scripts/server-admin.mjs?isolated-directory-check');}
  finally{if(previous===undefined)delete process.env.ProgramFiles;else process.env.ProgramFiles=previous;}
  const controllerKey=hex(),monitorKey=hex(),secondKey=hex(),storedSecret=hex(),draftSecret=hex();
  const appId='AK_TestDirectory',companyId='AC_Company',rootDepartmentId='AD_Team';
  const wpsEnv={WENSHU_WPS_APP_ID:appId,WENSHU_WPS_APP_SECRET:storedSecret,
    WENSHU_WPS_REDIRECT_URI:'https://fixture.example/api/auth/wps/callback',
    WENSHU_WPS_DIRECTORY_COMPANY_ID:'AC_Old',WENSHU_WPS_DIRECTORY_ROOT_ID:'AD_Old'};
  const original={...wpsEnv},running=[],drafts=[],forwarded=[],results=[];
  const report={company:{id:companyId,name:'测试企业'},root:{id:rootDepartmentId,name:'测试部门'},
    checks:[{label:'部门成员',ok:true,message:'读取成功'}]};
  const partial={company:report.company,checks:[{label:'用户组',ok:false,message:'请开通 kso.group.read'}]};
  const check=async input=>{
    running.push(input);
    if(input.companyId==='AC_Throw')throw Error(input.appSecret);
    return report;
  };
  const app=await createApp({dataDir,tls:{},monitorKey,wpsEnv,wpsDirectoryCheck:check});
  let missing;
  t.after(async()=>{
    await app.close();
    await missing?.close();
    await rm(base,{recursive:true,force:true});
  });
  const route='/wps/check-directory',endpoint='/api/local-admin'+route;
  const ids={appId,companyId,rootDepartmentId};
  const auth={'X-Luojian-Local-Monitor':'1','X-Luojian-Monitor-Key':monitorKey};
  const direct=async(target,input,headers=auth,suffix='')=>{
    const ca=await readFile(target.caPath);
    const response=await new Promise((resolve,reject)=>{
      const req=https.request({hostname:'127.0.0.1',port:target.port,path:endpoint+suffix,ca,agent:false,
        method:input?'POST':'GET',headers:{...headers,'Content-Type':'application/json'}},res=>{
        const parts=[];
        res.on('data',chunk=>parts.push(chunk)).on('error',reject);
        res.on('end',()=>resolve({status:res.statusCode,text:Buffer.concat(parts).toString('utf8')}));
      });
      req.on('error',reject);
      req.end(input?JSON.stringify(input):undefined);
    });
    results.push(response);
    return response.status;
  };
  await mkdir(service,{recursive:true});
  const serviceFile=join(service,'service.json');
  const settings=JSON.stringify({Root:process.cwd(),DataDir:dataDir,Host:'127.0.0.1',Port:app.port});
  await writeFile(serviceFile,settings);
  await writeFile(join(service,'monitor.key'),monitorKey);
  let writes=0;
  const noChanges=async()=>{writes++;throw Error('unexpected change');};
  const common={port:0,saveWps:noChanges,apply:noChanges};
  const saved=api(t,await controller.createAdmin({...common,key:controllerKey}),controllerKey);
  const fresh=api(t,await controller.createAdmin({...common,key:secondKey,checkDirectory:async input=>{
    drafts.push(input);
    if(input.companyId==='AC_Throw')throw Error(input.appSecret);
    return partial;
  }}),secondKey);
  async function send(call,body,status,headers,path=route){
    const response=await call(path,body,headers);
    results.push(response);
    assert.equal(response.status,status);
    return response.data;
  }

  await send(saved,ids,401,{Authorization:''});
  await send(saved,ids,403,{Origin:''});
  await send(saved,ids,403,{Origin:'https://other.example'});
  await send(saved,ids,404,{},route+'?proxy=1');
  await send(saved,undefined,404);
  await send(fresh,{...ids,appSecret:draftSecret},401,{Authorization:'Bearer '+controllerKey});
  await send(fresh,{...ids,appSecret:draftSecret,unexpected:1},400);
  await send(fresh,{...ids,appSecret:draftSecret,rootDepartmentId:'../other'},400);
  assert.equal(await direct(app,ids,{}),404);
  assert.equal(await direct(app,ids,{...auth,'X-Luojian-Monitor-Key':controllerKey}),404);
  assert.equal(await direct(app,ids,{...auth,'X-Forwarded-For':'127.0.0.1'}),404);
  assert.equal(await direct(app,ids,{...auth,Origin:'https://other.example'}),403);
  assert.equal(await direct(app,undefined),405);
  assert.equal(await direct(app,ids,auth,'?unexpected=1'),400);
  assert.equal(await direct(app,{...ids,appSecret:draftSecret}),400);
  assert.equal(await direct(app,{...ids,extra:'bad'}),400);
  assert.equal(await direct(app,{...ids,rootDepartmentId:'../other'}),400);
  await send(saved,{...ids,appId:appId.toLowerCase()},409);
  missing=await createApp({dataDir:join(base,'missing-secret'),tls:{},monitorKey,
    wpsEnv:{WENSHU_WPS_APP_ID:appId},wpsDirectoryCheck:check});
  assert.equal(await direct(missing,ids),409);
  assert.equal(running.length,0);
  assert.equal(drafts.length,0);

  app.server.on('request',req=>{
    if(req.url!==endpoint)return;
    const chunks=[];
    // Leave consumption to bodyJSON's async iterator. A flowing stream can
    // otherwise drain before the service has checked the management key.
    req.pause();
    req.on('data',chunk=>chunks.push(chunk));
    req.on('end',()=>forwarded.push({method:req.method,body:JSON.parse(Buffer.concat(chunks).toString())}));
  });
  assert.deepEqual(await send(saved,{...ids,appSecret:''},200),report);
  assert.deepEqual(await send(saved,{appId},200),report);
  assert.deepEqual(forwarded,[{method:'POST',body:ids},{method:'POST',body:{appId,companyId:'',rootDepartmentId:''}}]);
  assert.equal(running.length,2);
  assert.ok(running[0].signal instanceof AbortSignal);
  assert.deepEqual(running.map(({signal,...input})=>input),[
    {...ids,appSecret:storedSecret},{appId,companyId:'',rootDepartmentId:'',appSecret:storedSecret},
  ]);
  const draft={...ids,appId:'AK_Draft',appSecret:draftSecret};
  assert.deepEqual(await send(fresh,draft,200),partial);
  assert.deepEqual(drafts,[draft]);
  assert.equal(forwarded.length,2);
  assert.equal(running.length,2);
  await send(fresh,{...draft,companyId:'AC_Throw'},503);
  const savedFailure=await saved(route,{...ids,companyId:'AC_Throw'});
  assert.ok(savedFailure.status>=500);
  results.push(savedFailure);
  const freshStatus=await fresh('/status'),savedStatus=await saved('/status');
  results.push(freshStatus,savedStatus);
  assert.equal(savedStatus.data.runtime.wps.appId,appId);
  assert.equal(savedStatus.data.runtime.wps.companyId,original.WENSHU_WPS_DIRECTORY_COMPANY_ID);
  assert.equal(savedStatus.data.runtime.wps.rootDepartmentId,original.WENSHU_WPS_DIRECTORY_ROOT_ID);
  assert.deepEqual(freshStatus.data.runtime.wps,savedStatus.data.runtime.wps);
  assert.ok(freshStatus.data.adminEvents.some(event=>event.status===200&&event.level==='warn'&&event.code==='WPS_DIRECTORY_CHECK_FAILED'));
  assert.ok(savedStatus.data.adminEvents.some(event=>event.status===200));
  assert.equal(writes,0);
  assert.deepEqual(wpsEnv,original);
  assert.equal(await readFile(serviceFile,'utf8'),settings);
  assert.equal(await readFile(join(service,'monitor.key'),'utf8'),monitorKey);
  for(const secret of [storedSecret,draftSecret,controllerKey,secondKey,monitorKey]){
    assert.equal(JSON.stringify([results,forwarded]).includes(secret),false);
  }
});
