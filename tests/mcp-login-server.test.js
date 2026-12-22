import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import {createHash,randomBytes} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {projectRecordPath} from '../server/project-paths.js';
import {fixtureGrants} from './helpers/wps-access-fixture.js';

const group={companyId:'company',groupId:'team',role:'editor'};
const people=[
  {companyId:'company',userId:'reader',role:'reader'},
  {companyId:'company',userId:'excluded',role:'deny'},
];
const adminPath='/api/local-admin/mcp-grants';
const secret=()=>randomBytes(32).toString('base64url');

async function setup(t){
  const dataDir=await mkdtemp(path.join(tmpdir(),'luojian-mcp-wps-'));
  const acl=fixtureGrants(),monitorKey=acl.options.monitorKey;
  const monitor={'X-Luojian-Local-Monitor':'1','X-Luojian-Monitor-Key':monitorKey};
  const teammates=new Set(['reader','excluded','member']);
  const oauth={
    appId:'test-app',redirectUri:'https://wps.example/api/auth/wps/callback',
    authorizationUrl:state=>'https://wps.example/authorize?state='+state,
    async exchangeCode(code){return {accessToken:'private-oauth-token-'+code,tokenType:'bearer',expiresIn:3600};},
    async fetchUser(token){
      const id=token.slice('private-oauth-token-'.length);
      return {id,companyId:'company',name:'已验证'+id};
    },
  };
  const options={dataDir,host:'127.0.0.1',port:0,tls:{},monitorKey,automationTickMs:0,
    wpsOAuthClient:oauth,wpsEnv:{WENSHU_WPS_REDIRECT_URI:oauth.redirectUri},wpsEnterpriseContacts:true,
    wpsDepartmentDirectory:{
      async listAccessDirectory({kind,identity}){
        if(kind==='users')return {items:people.map(({userId})=>({id:userId,name:'已验证'+userId}))};
        if(kind==='groups'||(kind==='myGroups'&&teammates.has(identity.userId)))return {items:[{id:'team',name:'制作组'}]};
        return {items:[]};
      },
    }};
  let app,ca,origin;
  t.after(async()=>{await app?.close();await rm(dataDir,{recursive:true,force:true});});
  async function restart(){
    await app?.close();
    app=await createApp(options);
    ca=await readFile(app.caPath);
    origin='https://127.0.0.1:'+app.port;
  }
  await restart();
  const call=(route,{body,headers={},cookie,token,method=body?'POST':'GET'}={})=>new Promise((resolve,reject)=>{
    const req=https.request(origin+route,{ca,agent:false,method,
      headers:{...(body&&{'Content-Type':'application/json'}),...(cookie&&{Cookie:cookie}),
        ...(token&&{Authorization:'Bearer '+token}),...headers}},res=>{
      const chunks=[];
      res.on('data',chunk=>chunks.push(chunk)).on('error',reject).on('end',()=>{
        const text=Buffer.concat(chunks).toString('utf8');
        try{
          assert.ok(!text.includes('private-oauth-token-')&&!text.includes(monitorKey),'secret exposed in response');
          resolve({status:res.statusCode,headers:res.headers,data:text?JSON.parse(text):null});
        }catch(error){reject(error);}
      });
    });
    req.on('error',reject);
    req.end(body?JSON.stringify(body):undefined);
  });
  async function login(user){
    const start=await call('/api/auth/wps/start?returnTo=/wps-auth-complete.html');
    assert.equal(start.status,302);
    const state=new URL(start.headers.location).searchParams.get('state');
    const cookie=start.headers['set-cookie'][0].split(';')[0];
    const end=await call('/api/auth/wps/callback?state='+state+'&code='+user,{cookie});
    assert.equal(end.status,303);
    assert.equal(end.headers.location,'/wps-auth-complete.html');
    return end.headers['set-cookie'].find(c=>c.startsWith('lw_wps_identity=')).split(';')[0];
  }
  const owner=await login('owner');
  const created=await call('/api/projects',{cookie:owner,body:{name:'内部测试工程',accessMode:'wps',discoverable:false}});
  assert.equal(created.status,201);
  const projectId=created.data.project.id,base='/api/projects/'+projectId;
  for(const kind of ['users','groups']){
    const page=await acl.request(app,'/'+projectId+'/directory?kind='+kind);
    assert.equal(page.status,200);
    assert.ok(page.data.items.length);
  }
  const update=(members,groups=[group])=>acl.update(app,projectId,members,groups);
  assert.equal((await update(people)).status,200);
  async function start(role){
    const verifier=secret(),challenge=createHash('sha256').update(verifier).digest('base64url');
    const result=await call('/api/mcp-login/start',{body:{projectId,role,challenge}});
    assert.equal(result.status,200,result.data?.code);
    const {requestId}=result.data;
    assert.match(requestId,/^[A-Za-z0-9_-]{43}$/);
    const info=()=>call('/api/mcp-login/info/'+requestId);
    const decide=(cookie,decision,extra={},headers={})=>call(base+'/assets/mcp-login',{
      cookie,headers:{Origin:origin,'Sec-Fetch-Site':'same-origin',...headers},body:{requestId,decision,...extra},
    });
    const poll=()=>call('/api/mcp-login/poll',{body:{requestId,verifier}});
    const approve=async cookie=>{
      const check=await decide(cookie,'check');
      assert.equal(check.status,200,check.data?.code);
      const {nickname,role,identityKey}=check.data;
      const approved=await decide(cookie,'approve',{identityKey});
      assert.deepEqual(approved.data,{approved:true,nickname,role});
      const result=await poll();
      assert.equal(result.status,200,result.data?.code);
      assert.equal(result.data.state,'approved');
      assert.equal(result.data.nickname,nickname);
      assert.equal(result.data.role,role);
      assert.equal(result.headers['set-cookie'],undefined);
      assert.match(result.data.grant,/^[A-Za-z0-9_-]{43}$/);
      return result.data;
    };
    return {requestId,info,decide,poll,approve};
  }
  const resume=(grant,fields={})=>call('/api/mcp-login/resume',{body:{projectId,grant,...fields}});
  const list=()=>call(adminPath,{headers:monitor});
  return {dataDir,projectId,owner,base,login,call,start,resume,teammates,restart,monitor,update,list};
}

function denied(result,status,code){
  assert.equal(result.status,status,result.data?.code);
  if(code)assert.equal(result.data.code,code);
  assert.doesNotMatch(JSON.stringify(result.data),/"(?:nickname|project|grant|identityKey|hash|token|credential|cookie|identity)"\s*:|内部测试工程|已验证/);
}

test('WPS MCP browser decisions require current identity and respect explicit restrictions over groups',async t=>{
  const f=await setup(t);
  const reader=await f.login('reader'),member=await f.login('member');
  const tx=await f.start();
  const info=await tx.info();
  assert.equal(info.data.projectName,'');
  assert.equal(info.data.loginOrigin,'https://wps.example');
  assert.equal(info.data.role,'auto');
  assert.equal(info.data.accessMode,'wps');
  assert.deepEqual((await tx.decide(null,'check')).data,{signedIn:false});
  denied(await tx.decide(await f.login('outsider'),'check'),403,'WPS_NOT_MEMBER');
  denied(await tx.decide(await f.login('excluded'),'check'),403,'WPS_NOT_MEMBER');
  denied(await tx.decide(reader,'check',{}, {'Sec-Fetch-Site':'cross-site'}),403);
  denied(await tx.decide(reader,'approve',{nickname:'伪造身份',role:'editor',password:'fake'}),401,'WPS_LOGIN_REQUIRED');
  const checked=await tx.decide(reader,'check');
  assert.equal(checked.data.signedIn,true);
  assert.equal(checked.data.nickname,'已验证reader');
  assert.equal(checked.data.role,'reader');
  const {identityKey}=checked.data;
  assert.match(identityKey,/^[A-Za-z0-9_-]{43}$/);
  denied(await tx.decide(reader,'approve',{identityKey,nickname:'冒名'}),400,'MCP_INVALID_INPUT');
  denied(await tx.decide(reader,'approve',{identityKey,role:'editor'}),400,'MCP_INVALID_INPUT');
  denied(await tx.decide(member,'approve',{identityKey}),409,'MCP_IDENTITY_CHANGED');
  denied(await tx.decide(await f.login('reader'),'approve',{identityKey}),409,'MCP_IDENTITY_CHANGED');
  assert.deepEqual((await tx.poll()).data,{state:'pending'});
  assert.deepEqual((await tx.decide(reader,'deny')).data,{approved:false});
  denied(await tx.poll(),403,'MCP_LOGIN_DENIED');
  denied(await tx.info(),410,'MCP_LOGIN_EXPIRED');
  const edit=await f.start('editor');
  denied(await edit.decide(reader,'check'),403,'READ_ONLY');
  assert.deepEqual((await f.list()).data.grants,[]);
});

test('WPS MCP credentials survive logout and server restart, remain scoped and are revocable from local administration',async t=>{
  const f=await setup(t);
  const tx=await f.start('reader');
  const session=await tx.approve(f.owner);
  const {grant,token}=session;
  assert.equal(session.role,'reader');
  assert.equal(session.nickname,'已验证owner');
  assert.equal(session.access.canManageAccess,false);
  denied(await f.call(f.base+'/nickname',{method:'PUT',token,body:{nickname:'代签'}}),403,'MANAGED_IDENTITY');
  assert.equal((await f.call(f.base,{token})).status,200);
  denied(await f.call(f.base,{token:grant}),401);
  denied(await f.resume(grant,{nickname:'冒名'}),400,'MCP_INVALID_INPUT');
  denied(await tx.poll(),410,'MCP_LOGIN_EXPIRED');
  // A granted device persists, but logout before exchange invalidates a pending decision.
  const pending=await f.start();
  const {identityKey}=(await pending.decide(f.owner,'check')).data;
  assert.equal((await pending.decide(f.owner,'approve',{identityKey})).data.approved,true);
  assert.equal((await f.call('/api/auth/wps/logout',{cookie:f.owner,body:{}})).status,200);
  denied(await pending.poll(),401,'MCP_LOGIN_REQUIRED');
  assert.equal((await f.call(f.base,{token})).status,200);
  assert.equal((await f.resume(grant)).status,200);
  await f.restart();
  const restored=await f.resume(grant);
  assert.equal(restored.status,200,restored.data?.code);
  assert.equal(restored.data.nickname,session.nickname);
  assert.equal(restored.data.role,'reader');
  assert.equal(restored.data.grant,undefined);
  const view=await f.call(f.base,{token:restored.data.token});
  assert.equal(view.status,200);
  const record=await readFile(projectRecordPath(f.dataDir,f.projectId),'utf8');
  const [stored]=JSON.parse(record).mcpGrants;
  assert.notEqual(stored.hash,grant);
  for(const value of [grant,token,restored.data.token,f.owner.split('=')[1],'private-oauth-token-',f.monitor['X-Luojian-Monitor-Key']]){
    assert.ok(!record.includes(value),'plaintext credential leaked to project record');
  }
  const listed=await f.list();
  assert.equal(listed.status,200);
  assert.equal(listed.data.grants.length,1);
  const [item]=listed.data.grants;
  assert.equal(item.id,stored.id);
  assert.equal(item.nickname,session.nickname);
  assert.equal(item.role,'reader');
  assert.ok(item.subjectId);
  for(const data of [listed.data,view.data,restored.data]){
    const body=JSON.stringify(data);
    assert.ok(!body.includes(grant)&&!body.includes(stored.hash)&&!body.includes('mcpGrants'));
  }
  const body={projectId:f.projectId,id:item.id};
  denied(await f.call(adminPath,{token:restored.data.token}),404);
  denied(await f.call(adminPath+'/revoke',{body,headers:{'X-Luojian-Local-Monitor':'1'}}),404);
  assert.deepEqual((await f.call(adminPath+'/revoke',{body,headers:f.monitor})).data,{revoked:true});
  denied(await f.call(f.base,{token:restored.data.token}),401);
  denied(await f.resume(grant),401,'MCP_LOGIN_REQUIRED');
  assert.deepEqual((await f.list()).data.grants,[]);
  await f.restart();
  denied(await f.resume(grant),401,'MCP_LOGIN_REQUIRED');
});

test('WPS MCP checks a new group membership and revocation in the same browser login',async t=>{
  const f=await setup(t),login=await f.login('outsider'),tx=await f.start();
  denied(await tx.decide(login,'check'),403,'WPS_NOT_MEMBER');
  f.teammates.add('outsider');
  const checked=await tx.decide(login,'check');
  assert.equal(checked.data.role,'editor');
  f.teammates.delete('outsider');
  denied(await tx.decide(login,'approve',{identityKey:checked.data.identityKey}),403,'WPS_NOT_MEMBER');
  assert.deepEqual((await tx.poll()).data,{state:'pending'});
});

test('WPS MCP rechecks expired memberships and keeps only still-authorized personal grants',async t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const f=await setup(t);
  const direct=await (await f.start()).approve(await f.login('reader'));
  const team=await (await f.start()).approve(await f.login('member'));
  assert.equal(direct.role,'reader');
  assert.equal(team.role,'editor');
  assert.equal(team.access.canManageAccess,false);
  denied(await f.call(f.base+'/access',{method:'PUT',token:team.token,body:{accessMode:'open',expectedRevision:team.project.revision}}),403,'MCP_CONTENT_ONLY');
  assert.equal((await f.call(f.base,{token:team.token})).status,200);
  f.teammates.delete('member');
  now+=61000;
  denied(await f.resume(team.grant),401,'MCP_LOGIN_REQUIRED');
  denied(await f.call(f.base,{token:team.token}),401);
  assert.equal((await f.resume(direct.grant)).status,200);
  assert.equal((await f.update(people,[])).status,200);
  assert.deepEqual((await f.list()).data.grants.map(item=>item.nickname),['已验证reader']);
  assert.equal((await f.resume(direct.grant)).data.role,'reader');
  assert.equal((await f.update(people.map(user=>({...user,role:'deny'})),[])).status,200);
  denied(await f.resume(direct.grant),401,'MCP_LOGIN_REQUIRED');
  assert.deepEqual((await f.list()).data.grants,[]);
  assert.equal((await f.update(people,[])).status,200);
  denied(await f.resume(direct.grant),401,'MCP_LOGIN_REQUIRED');
});

test('WPS MCP accepts page-only grants, projects only shared content and rechecks revocation',async t=>{
  const f=await setup(t);
  const edit='/api/v1/projects/'+f.projectId,route=f.base+'/wps-permissions/pages/shared';
  const joinOwner=async()=>(await f.call(f.base+'/join',{cookie:await f.login('owner'),body:{}})).data.token;
  const token=await joinOwner();
  const ops=['shared','private'].map(id=>({kind:'page:add',page:{id,title:id,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),blocks:[]}}));
  assert.equal((await f.call(edit+'/operations',{token,body:{requestId:'seed',expectedRevision:(await f.call(edit,{token})).data.revision,ops}})).status,200);
  assert.equal((await f.update(people,[])).status,200);
  const share=async role=>{
    const token=await joinOwner();
    const access=await f.call(route,{token});
    assert.equal(access.status,200);
    if(role)assert.equal((await f.call(route+'/directory?kind=groups',{token})).status,200);
    const updated=await f.call(route,{token,method:'PUT',body:{
      expectedAccessRevision:access.data.accessRevision,wpsMembers:[],wpsGroups:role?[{...group,role}]:[],
    }});
    assert.equal(updated.status,200,JSON.stringify(updated.data));
  };
  await share('editor');
  const member=await f.login('member');
  const deniedAccount=await f.login('excluded');
  denied(await (await f.start()).decide(deniedAccount,'check'),403,'WPS_NOT_MEMBER');
  const consent=await f.start();
  assert.equal((await consent.decide(member,'check')).data.pageScoped,true);
  const session=await consent.approve(member);
  assert.equal(session.role,'editor');
  assert.deepEqual(session.project.pages.map(p=>p.id),['shared']);
  await f.restart();
  const resumed=await f.resume(session.grant);
  assert.equal(resumed.status,200);
  const auth={token:resumed.data.token};
  assert.equal((await f.call(edit+'/pages/private',auth)).status,404);
  assert.equal((await f.call(edit+'/export.json',auth)).status,403);
  const change=(pageId,dryRun)=>f.call(edit+'/actions',{...auth,body:{
    requestId:secret(),expectedRevision:session.project.revision,action:'page.update',args:{pageId,patch:{title:'已确认'}},dryRun,
  }});
  assert.notEqual((await change('private',true)).status,200);
  for(const dryRun of [true,false]){
    const result=await change('shared',dryRun);
    assert.equal(result.status,200,JSON.stringify(result.data).slice(0,180));
    assert.doesNotMatch(JSON.stringify(result.data),/private/);
  }
  assert.equal((await f.call(edit+'/pages/shared',auth)).data.page.title,'已确认');
  await share(null);
  assert.equal((await f.call(edit,auth)).status,401);
  denied(await f.resume(session.grant),401,'MCP_LOGIN_REQUIRED');
  await share('reader');
  denied(await f.resume(session.grant),401,'MCP_LOGIN_REQUIRED');
  assert.equal((await (await f.start()).approve(await f.login('member'))).role,'reader');
});
