import {fixtureGrants} from './helpers/wps-access-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {projectRecordPath} from '../server/project-paths.js';
import {once} from 'node:events';
import WebSocket from 'ws';
import {createApp} from '../server/app.js';
import {getAutomationSchema,getOpenAPI} from '../server/automation-api.js';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {smartAutomationContactId} from '../public/smart-document-contact-actor.js';
import {openPortableZip} from '../public/core/portable-archive.js';

function provider({appId='fixture_app',expiresIn=3600}={}){return {appId,redirectUri:'http://127.0.0.1/api/auth/wps/callback',authorizationUrl:state=>'https://fixture.example/authorize?state='+state,async exchangeCode(code){if(code==='failure')throw Error('upstream-secret-must-not-leak');return {accessToken:code,expiresIn:code==='short'?1:expiresIn,tokenType:'bearer'};},async fetchUser(token){return {id:token,companyId:'company',name:'已验证'+token};}};}
async function fixture(t,options={}){
 const grants=fixtureGrants();
 const dataDir=await mkdtemp(path.join(tmpdir(),'wenshu-wps-'));let app=await createApp({...grants.options,dataDir,wpsOAuthClient:provider(),...options});
 t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
 const request=async(route,{body,token,cookie,method=body===undefined?'GET':'POST',headers={}}={})=>{const response=await fetch(`http://127.0.0.1:${app.port}${route}`,{method,redirect:'manual',headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{}),...(cookie?{Cookie:cookie}:{}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:{})});const text=await response.text();let data;try{data=JSON.parse(text);}catch{data=text;}return {status:response.status,data,headers:response.headers};};
 const login=async(user)=>{const start=await request('/api/auth/wps/start?returnTo=/wps-auth-complete.html');assert.equal(start.status,302);const state=new URL(start.headers.get('location')).searchParams.get('state'),binding=start.headers.getSetCookie()[0].split(';')[0];const result=await request('/api/auth/wps/callback?state='+state+'&code='+user,{cookie:binding});assert.equal(result.status,303);assert.equal(result.headers.get('location'),'/wps-auth-complete.html');const cookie=result.headers.getSetCookie().find(value=>value.startsWith('lw_wps_identity=')).split(';')[0];return {cookie,state,binding};};
 return {grants,request,login,dataDir,get app(){return app;},async restart(options={}){await app.close();app=await createApp({...grants.options,dataDir,wpsOAuthClient:provider(),...options});}};
}
test('WPS disabled configuration fails closed while legacy projects remain usable',async t=>{
 const f=await fixture(t,{wpsOAuthClient:null}),status=await f.request('/api/auth/wps/status');assert.equal(status.status,200);assert.deepEqual(status.data.available,false);
 assert.equal((await f.request('/api/projects',{body:{name:'WPS',accessMode:'wps'}})).status,503);
 const old=await f.request('/api/projects',{body:{name:'旧工程',password:'old-secret'}});assert.equal(old.status,201);assert.equal((await f.request(`/api/projects/${old.data.project.id}/join`,{body:{password:'old-secret'}})).status,200);
});
test('WPS OAuth binds one-time state to the browser and returns only a verified safe identity',async t=>{
 const f=await fixture(t);assert.equal((await f.request('/api/auth/wps/status')).data.authenticated,false);
 const start=await f.request('/api/auth/wps/start?returnTo=https://evil.example');assert.equal(start.status,400);
 const signed=await f.login('owner'),status=await f.request('/api/auth/wps/status',{cookie:signed.cookie});assert.deepEqual(status.data.identity,{appId:'fixture_app',companyId:'company',userId:'owner',name:'已验证owner'});assert.equal(status.data.authenticated,true);
 const replay=await f.request('/api/auth/wps/callback?state='+signed.state+'&code=owner',{cookie:signed.binding});assert.equal(replay.status,303);assert.match(replay.headers.get('location'),/error=WPS_STATE_INVALID/);
 const fresh=await f.request('/api/auth/wps/start');const state=new URL(fresh.headers.get('location')).searchParams.get('state');const wrong=await f.request('/api/auth/wps/callback?state='+state+'&code=owner');assert.match(wrong.headers.get('location'),/error=WPS_STATE_INVALID/);
 assert.doesNotMatch(JSON.stringify(status.data),/accessToken|secret|refreshToken/);
});
test('trusted OAuth avatars are visible only for the current profile and live authorized project members',async t=>{
 const trusted='https://wps-home.wpscdn.cn/images/synthetic-avatar.png';
 const wpsOAuthClient=provider(), fetchUser=wpsOAuthClient.fetchUser;
 wpsOAuthClient.fetchUser=async id=>({...await fetchUser(id),avatar:id==='reader'?trusted:'https://wpscdn.cn.example.invalid/tracking.png'});
 const f=await fixture(t,{wpsOAuthClient});
 const owner=await f.login('owner'), reader=await f.login('reader'), outsider=await f.login('outsider');
 const ownerStatus=await f.request('/api/auth/wps/status',{cookie:owner.cookie});
 const readerStatus=await f.request('/api/auth/wps/status',{cookie:reader.cookie});
 assert.equal(ownerStatus.data.authenticated,true);
 assert.equal(ownerStatus.data.identity.avatarUrl,undefined);
 assert.equal(readerStatus.data.identity.avatarUrl,trusted);
 assert.equal((await f.request('/api/auth/wps/status')).data.identity,undefined);
 const created=await f.request('/api/projects',{cookie:owner.cookie,body:f.grants.seed({name:'头像测试',accessMode:'wps',wpsMembers:[{companyId:'company',userId:'reader',role:'reader'}]})});
 const {project,token}=created.data, base=`/api/projects/${project.id}`;
 const route=base+'/smart-notifications/recipients';
 assert.ok((await f.request(route,{token})).data.contacts.every(contact=>!Object.hasOwn(contact,'avatarUrl')));
 const joined=await f.request(base+'/join',{cookie:reader.cookie,body:{}});
 assert.equal(joined.data.wpsIdentity.avatarUrl,trusted);
 const directory=await f.request(route,{token});
 assert.deepEqual(directory.data.contacts.map(({name,avatarUrl})=>[name,avatarUrl]),[['已验证owner',undefined],['已验证reader',trusted]]);
 assert.equal((await f.request(route,{token:joined.data.token})).status,403);
 assert.equal((await f.request(base+'/join',{cookie:outsider.cookie,body:{}})).status,403);
 assert.equal((await f.request('/api/auth/wps/logout',{cookie:reader.cookie,body:{}})).status,200);
 assert.ok((await f.request(route,{token})).data.contacts.every(contact=>!Object.hasOwn(contact,'avatarUrl')));
 assert.doesNotMatch(await readFile(projectRecordPath(f.dataDir, project.id),'utf8'),/synthetic-avatar|tracking\.png/);
});
test('the contact picker scope remembers authorized WPS project participants after logout and restart', async t => {
 const f=await fixture(t);
 const owner=await f.login('owner'), reader=await f.login('reader'), elsewhere=await f.login('elsewhere'), editor=await f.login('editor');
 const project=await f.request('/api/projects',{cookie:owner.cookie,body:f.grants.seed({name:'参与人测试',accessMode:'wps',wpsMembers:[
  {companyId:'company',userId:'reader',role:'reader'}, {companyId:'company',userId:'elsewhere',role:'reader'}, {companyId:'company',userId:'editor',role:'editor'},
 ]})});
 const other=await f.request('/api/projects',{cookie:elsewhere.cookie,body:{name:'另一个项目',accessMode:'wps'}});
 assert.equal(other.status,201);
 assert.equal(project.status,201);
 const base=`/api/projects/${project.data.project.id}`, token=project.data.token;
 const recipients=base+'/smart-notifications/recipients', route=recipients+'?scope=participants';
 const [joined,editorJoined]=await Promise.all([f.request(base+'/join',{cookie:reader.cookie,body:{}}),f.request(base+'/join',{cookie:editor.cookie,body:{}})]);
 assert.equal(joined.status,200);
 assert.equal(joined.data.role,'reader');
 assert.equal(editorJoined.status,200);
 const id=userId=>smartAutomationContactId({appId:'fixture_app',companyId:'company',userId});
 const contacts=['owner','reader','editor'].map(userId=>({id:id(userId),name:'已验证'+userId}));
 assert.deepEqual((await f.request(route,{token})).data.contacts,contacts);
 assert.equal((await f.request(route,{token:joined.data.token})).status,403);
 assert.equal((await f.request(route,{token:other.data.token})).status,403);
 assert.ok((await f.request(recipients,{token})).data.contacts.some(contact=>contact.id===id('elsewhere')));
 assert.equal((await f.request('/api/auth/wps/logout',{cookie:reader.cookie,body:{}})).status,200);
 assert.deepEqual((await f.request(route,{token})).data.contacts,contacts);
 assert.notEqual((await f.request(recipients,{token})).data.contacts.find(person=>person.id===id('reader')).name,'已验证reader');
 const privateHistory=/wpsParticipantNames|已验证reader|已验证editor/;
 assert.doesNotMatch(JSON.stringify((await f.request(base,{token})).data.project),privateHistory);
 const archive=await fetch('http://127.0.0.1:'+f.app.port+base+'/export',{headers:{Authorization:'Bearer '+token}});
 const archiveBytes=await archive.blob();
 assert.equal(archive.status,200);
 const backup=await openPortableZip(archiveBytes);
 assert.doesNotMatch(await (await backup.read('project.json')).text(),privateHistory);
 await f.restart();
 const fresh=await f.login('owner');
 const resumed=await f.request(base+'/join',{cookie:fresh.cookie,body:{}});
 assert.equal(resumed.status,200);
 assert.equal(resumed.data.project.revision,project.data.project.revision);
 assert.deepEqual((await f.request(route,{token:resumed.data.token})).data.contacts,contacts);
 const projectId=project.data.project.id;
 const updated=await f.grants.update(f.app,projectId,[
  {companyId:'company',userId:'reader',role:'deny'},
  {companyId:'company',userId:'editor',role:'reader'},
 ]);
 assert.equal(updated.status,200,JSON.stringify(updated.data));
 const current=async()=>f.request(base+'/join',{cookie:fresh.cookie,body:{}});
 const rejoined=await current();
 assert.deepEqual((await f.request(route,{token:rejoined.data.token})).data.contacts,[contacts[0],contacts[2]]);
 assert.equal(updated.data.access.wpsMemberNames.find(person=>person.userId==='reader')?.name,'已验证reader');
 const authorized=await f.request(recipients,{token:rejoined.data.token});
 assert.deepEqual(authorized.data.contacts.map(person=>person.id),[id('owner'),id('editor')]);
 const saved=JSON.parse(await readFile(projectRecordPath(f.dataDir,projectId),'utf8'));
 assert.equal(saved.wpsParticipantNames[id('reader')],undefined);
 assert.equal((await f.grants.update(f.app,projectId,[])).status,200);
 assert.equal((await f.request(route,{token:rejoined.data.token})).status,401);
 assert.deepEqual((await f.request(route,{token:(await current()).data.token})).data.contacts,[contacts[0]]);
});

test('department directory resolves only verified WPS project members and revokes in-flight reads', async t => {
 const calls = [];
 let unblock, entered;
 const blocked = new Promise(resolve => { unblock = resolve; });
 const waiting = new Promise(resolve => { entered = resolve; });
 const body = { available: true, departments: [{ id: 'department', name: '研发', path: '项目 / 研发' }] };
 const f = await fixture(t, { wpsDepartmentDirectory: { async listDepartments({ identity, contactIdentity }) {
  calls.push({ identity, contactIdentity });
  if (calls.length === 3) { entered(); await blocked; }
  return body;
 } } });
 const owner = await f.login('owner'), reader = await f.login('reader');
 const created = await f.request('/api/projects', { cookie: owner.cookie, body: f.grants.seed({
  name: '部门', accessMode: 'wps', wpsMembers: [{ companyId: 'company', userId: 'reader', role: 'reader' }],
 } )});
 const project = `/api/projects/${created.data.project.id}`;
 const joined = await f.request(`${project}/join`, { cookie: reader.cookie, body: {} });
 const route = `${project}/smart-departments`, token = created.data.token;
 assert.equal((await f.request(route)).status, 401);
 assert.equal((await f.request(route, { token: joined.data.token })).status, 403);
 assert.equal((await f.request(`${route}?contactId=reader`, { token })).status, 400);
 const contact = userId => smartAutomationContactId({ appId: 'fixture_app', companyId: 'company', userId });
 assert.equal((await f.request(`${route}?contactId=${encodeURIComponent(contact('outsider'))}`, { token })).status, 403);
 assert.equal(calls.length, 0);
 assert.deepEqual((await f.request(route, { token })).data, body);
 assert.deepEqual((await f.request(`${route}?contactId=${encodeURIComponent(contact('reader'))}`, { token })).data, body);
 assert.equal(calls[0].identity.userId, 'owner');
 assert.equal(calls[0].contactIdentity, undefined);
 assert.equal(calls[1].contactIdentity.userId, 'reader');
 const pending = f.request(route, { token });
 await waiting;
 try { assert.equal((await f.request('/api/auth/wps/logout', { cookie: owner.cookie, body: {} })).status, 200); }
 finally { unblock(); }
 assert.equal((await pending).status, 401);
});

test('enterprise contacts require an opted-in WPS editor and use session-bound paging', async t => {
 const calls = [];
 let entered, release;
 const waiting = new Promise(resolve => { entered = resolve; });
 const blocked = new Promise(resolve => { release = resolve; });
 const upstreamCursor = 'private-provider-cursor==';
 const memberId = smartAutomationContactId({ appId:'fixture_app', companyId:'company', userId:'directory-only' });
 const contact = { id:memberId, name:'企业成员' };
 const avatarUrl = 'https://example.wps.cn/contact-avatar.png';
 const directory = { async listContacts({ identity, cursor }) {
  calls.push({ identity, cursor });
  if (calls.length === 3) { entered(); await blocked; }
  return cursor ? { contacts:[{ ...contact, avatarUrl:`${avatarUrl}?private=secret` }] }
   : { contacts:[{ ...contact, avatarUrl, email:'internal@example.invalid' }], nextCursor:upstreamCursor };
 } };
 const f = await fixture(t, { wpsDepartmentDirectory:directory, wpsEnterpriseContacts:true });
 const owner = await f.login('owner'), reader = await f.login('reader'), outsider = await f.login('directory-only');
 const createProject = name => f.request('/api/projects', { cookie:owner.cookie, body:f.grants.seed({ name, accessMode:'wps',
  wpsMembers:[{ companyId:'company', userId:'reader', role:'reader' }] } )});
 const first=await createProject('企业目录'), second=await createProject('其他项目');
 assert.equal(first.status, 201);
 assert.equal(second.status, 201);
 const base = `/api/projects/${first.data.project.id}`, route = `${base}/wps-enterprise-contacts`;
 const token = first.data.token, sharedReader = await f.request(`${base}/join`, { cookie:reader.cookie, body:{} });
 assert.equal((await f.request(route)).status, 401);
 assert.equal((await f.request(route, { token:sharedReader.data.token })).status, 403);
 assert.equal((await f.request(`${base}/join`, { cookie:outsider.cookie, body:{} })).status, 403);
 assert.equal((await f.request(`${route}?deptId=other`, { token })).status, 400);
 assert.equal(calls.length, 0);
 const page = await f.request(route, { token });
 assert.equal(page.status, 200);
 assert.equal(page.headers.get('cache-control'), 'no-store');
 const { nextCursor } = page.data;
 assert.match(nextCursor, /^d_[a-f0-9]{32}$/u);
 assert.deepEqual(page.data, { available:true, contacts:[{ ...contact, avatarUrl }], nextCursor });
 assert.equal((await f.request(`/api/projects/${second.data.project.id}/wps-enterprise-contacts?cursor=${nextCursor}`, { token:second.data.token })).status, 400);
 assert.equal(calls.length, 1);
 assert.deepEqual((await f.request(`${route}?cursor=${nextCursor}`, { token })).data, { available:true, contacts:[contact] });
 assert.equal(calls[1].cursor, upstreamCursor);
 const pending = f.request(route, { token });
 await Promise.race([waiting, pending.then(response => assert.fail(`Directory lookup ended early (${response.status})`))]);
 try { assert.equal((await f.request('/api/auth/wps/logout', { cookie:owner.cookie, body:{} })).status, 200); }
 finally { release(); }
 assert.equal((await pending).status, 401);
});

test('enterprise contact search crosses the browsing limit and binds continuations to the query', async t=>{
 const member=i=>({id:smartAutomationContactId({appId:'fixture_app',companyId:'company',userId:'user'+i}),name:'张 三Ａ',email:'hidden'});
 const calls=[];
 const f=await fixture(t,{wpsEnterpriseContacts:true,wpsDepartmentDirectory:{async listContacts({identity,cursor}){
  const page=cursor?Number(cursor.slice(5)):0;
  calls.push([identity.userId,page]);
  return page<22?{contacts:Array.from({length:50},(_,i)=>({...member(i),name:'其他成员'})),nextCursor:'page-'+(page+1)}
   :{contacts:[member(1101),member(1102),member(1102)]};
 }}});
 const {cookie}=await f.login('owner');
 const {data}=await f.request('/api/projects',{cookie,body:{name:'跨页搜索',accessMode:'wps'}});
 const route='/api/projects/'+data.project.id+'/wps-enterprise-contacts',token=data.token;
 const search=route+'?q='+encodeURIComponent('张三a');
 const first=await f.request(search,{token});
 assert.equal(first.status,200);
 assert.deepEqual(first.data.contacts,[]);
 assert.ok(first.data.nextCursor);
 const cursor=first.data.nextCursor,n=calls.length;
 for(const path of [route+'?cursor='+cursor,route+'?q=x&cursor='+cursor,search+'&q=x',route+'?q=%00',route+'?q='+'a'.repeat(257)])
  assert.equal((await f.request(path,{token})).status,400);
 assert.equal(calls.length,n);
 let result=first;
 while(result.data.nextCursor)result=await f.request(search+'&cursor='+result.data.nextCursor,{token});
 assert.deepEqual(result.data.contacts,[member(1101),member(1102)].map(({id,name})=>({id,name})));
 assert.deepEqual(calls,Array.from({length:23},(_,i)=>['owner',i]));
 assert.doesNotMatch(JSON.stringify([first.data,result.data]),/page-|hidden|其他成员/);
});

test('related-organization navigation binds organization, department and page handles to the current WPS project session', async t => {
 const calls = [];
 const contact = { id:`wps-partner:${'a'.repeat(64)}`, name:'协作成员' };
 const directory = {
  async listPartners({ identity, cursor }) {
   calls.push({ kind:'partners', identity, cursor });
   return cursor ? { partners:[] } : { partners:[{ id:'raw-partner', name:'协作组织' }], nextCursor:'provider-page==' };
  },
  async listPartnerDepartments({ partnerId, departmentId }) {
   calls.push({ kind:'departments', partnerId, departmentId });
   return { departments:[{ id:'raw-department', name:'协作部门' }] };
  },
  async listPartnerContacts({ partnerId, departmentId }) {
   calls.push({ kind:'contacts', partnerId, departmentId });
   return { contacts:[{ ...contact, email:'ignore@example.invalid' }] };
  },
 };
 const f = await fixture(t, { wpsDepartmentDirectory:directory, wpsPartnerContacts:true });
 const owner = await f.login('owner'), reader = await f.login('reader');
 const created = await f.request('/api/projects', { cookie:owner.cookie, body:f.grants.seed({ name:'关联组织', accessMode:'wps',
  wpsMembers:[{ companyId:'company', userId:'reader', role:'reader' }] } )});
 assert.equal(created.status, 201);
 const base = `/api/projects/${created.data.project.id}`, route = `${base}/wps-partner-contacts`;
 const { token } = created.data;
 const read = (params, callerToken = token) => f.request(`${route}?${new URLSearchParams(params)}`, { token:callerToken });
 const joined = await f.request(`${base}/join`, { cookie:reader.cookie, body:{} });
 const newSession = await f.request(`${base}/join`, { cookie:owner.cookie, body:{} });
 assert.equal((await read({ kind:'partners' }, joined.data.token)).status, 403);
 assert.equal((await read({ kind:'contacts', parent:'raw-department' })).status, 400);
 assert.equal(calls.length, 0);
 const partners = await read({ kind:'partners' });
 assert.equal(partners.status, 200);
 assert.equal(partners.headers.get('cache-control'), 'no-store');
 assert.equal(partners.data.available, true);
 const [{ id:partner, name }] = partners.data.items;
 const cursor = partners.data.nextCursor;
 assert.equal(name, '协作组织');
 assert.match(partner, /^p_[a-f0-9]{32}$/u);
 assert.match(cursor, /^d_[a-f0-9]{32}$/u);
 assert.equal((await read({ kind:'departments', parent:partner }, newSession.data.token)).status, 400);
 assert.equal((await read({ kind:'departments', parent:partner, cursor })).status, 400);
 assert.deepEqual((await read({ kind:'partners', cursor })).data, { available:true, items:[] });
 const departments = await read({ kind:'departments', parent:partner });
 const [{ id:department }] = departments.data.items;
 assert.equal(departments.data.items[0].name, '协作部门');
 assert.match(department, /^p_[a-f0-9]{32}$/u);
 assert.deepEqual((await read({ kind:'contacts', parent:department })).data, { available:true, items:[contact] });
 assert.deepEqual(calls.map(({ kind, cursor, partnerId, departmentId }) => ({ kind, cursor, partnerId, departmentId })), [
  { kind:'partners', cursor:undefined, partnerId:undefined, departmentId:undefined },
  { kind:'partners', cursor:'provider-page==', partnerId:undefined, departmentId:undefined },
  { kind:'departments', cursor:undefined, partnerId:'raw-partner', departmentId:'0' },
  { kind:'contacts', cursor:undefined, partnerId:'raw-partner', departmentId:'raw-department' },
 ]);
 assert.equal(calls[0].identity.userId, 'owner');
});

test('people information checks current table configuration and project membership on both sides of the provider call', async t => {
 const calls = [];
 let entered, release;
 const waiting = new Promise(resolve => { entered = resolve; });
 const blocked = new Promise(resolve => { release = resolve; });
 const f = await fixture(t, { wpsDepartmentDirectory: { async readPersonInfo(options) {
  calls.push(options);
  if (calls.length === 2) { entered(); await blocked; }
  return { people: [{ id: options.requests[0].id,
   values: { employeeId: '0007', email: 'unrequested@example.invalid', secret: 'internal-test-data' } }] };
 } } });
 const owner = await f.login('owner'), reader = await f.login('reader');
 const created = await f.request('/api/projects', { cookie: owner.cookie, body: f.grants.seed({ name: '人员扩展', accessMode: 'wps',
  wpsMembers: [{ companyId: 'company', userId: 'reader', role: 'reader' }, { companyId: 'company', userId: 'unused', role: 'reader' }],
 } )});
 assert.equal(created.status, 201);
 const { id, revision } = created.data.project, token = created.data.token;
 const base = `/api/projects/${id}`, route = `${base}/smart-person-info`, ops = `/api/v1/projects/${id}/operations`;
 const joined = await f.request(`${base}/join`, { cookie: reader.cookie, body: {} });
 const contact = userId => smartAutomationContactId({ appId: 'fixture_app', companyId: 'company', userId });
 const read = (contactId, parts, session = token) => f.request(route, { token: session, body: { requests: [{ contactId, parts }] } });
 const target = contact('reader');
 assert.equal((await f.request(route, { body: { requests: [{ contactId: target, parts: ['employeeId'] }] } })).status, 401);
 assert.equal((await read('reader', ['employeeId'])).status, 400);
 assert.equal((await read(target, ['unexpected'])).status, 400);
 assert.equal((await read(target, ['employeeId'])).status, 403);
 assert.equal(calls.length, 0);
 const smartTable = { version: 1, activeTableId: 'table', tables: [{ id: 'table', title: '应用', fields: [
  { id: 'title', title: '名称', type: 'text' },
  { id: 'person', title: '联系人', type: 'contact', multipleContacts: false, personInfoSettings: { parts: ['employeeId'] } },
  { id: 'employee', title: '工号', type: 'personInfoResult', personInfoOutputSettings: { sourceFieldId: 'person', part: 'employeeId' } },
 ], records: [
  { id: 'row', values: { title: '示例', person: [{ id: target, name: '测试成员' }] } },
  { id: 'former', values: { title: '历史记录', person: [{ id: contact('former'), name: '已移除成员' }] } },
 ],
 views: [{ id: 'view', title: '数据表', type: 'grid', options: {} }] }] };
 const saved = await f.request(ops, { token, body: { requestId: 'setup_person_info', expectedRevision: revision,
  ops: [{ kind: 'resource:add', resource: { id: 'people', type: 'smartTable', name: '应用', smartTable } }],
 } });
 assert.equal(saved.status, 200, JSON.stringify(saved.data));
 assert.equal((await read(contact('unused'), ['employeeId'])).status, 403);
 assert.equal((await read(contact('outsider'), ['employeeId'])).status, 403);
 assert.equal((await read(target, ['employeeId', 'email'])).status, 403);
 assert.deepEqual((await read(contact('former'), ['employeeId'])).data, { people: [] });
 assert.equal(calls.length, 0);
 const viewed = await f.request(route, { token: joined.data.token, body: { requests: [
  { contactId: contact('former'), parts: ['employeeId'] }, { contactId: target, parts: ['employeeId'] },
 ] } });
 assert.equal(viewed.status, 200);
 assert.equal(viewed.headers.get('cache-control'), 'no-store');
 assert.deepEqual(viewed.data, { people: [{ id: target, values: { employeeId: '0007' } }] });
 assert.equal(calls[0].identity.userId, 'reader');
 assert.equal(calls[0].requests.length, 1);
 assert.equal(calls[0].requests[0].contactIdentity.userId, 'reader');
 const pending = read(target, ['employeeId']);
 await Promise.race([waiting, pending.then(response => assert.fail(`Lookup ended before contacting the fixture provider (${response.status})`))]);
 try {
  const removed = structuredClone(saved.data.project.resources[0].smartTable);
  delete removed.tables[0].records[0].values.person;
  const changed = await f.request(ops, { token, body: { requestId: 'replace_person_info', expectedRevision: saved.data.project.revision,
   ops: [{ kind: 'resource:update', resourceId: 'people', patch: { smartTable: removed },
    expected: { smartTable: saved.data.project.resources[0].smartTable } }],
  } });
  assert.equal(changed.status, 200, JSON.stringify(changed.data));
 } finally { release(); }
 assert.equal((await pending).status, 403);
 assert.doesNotMatch(await readFile(projectRecordPath(f.dataDir,id), 'utf8'), /0007|unrequested@example\.invalid/);
});
test('enterprise field templates follow the verified company across WPS projects and allow only the author to withdraw', async t => {
 const client = provider();
 const fetchUser = client.fetchUser;
 client.fetchUser = async token => ({ ...await fetchUser(token), companyId:token === 'other-company' ? 'other' : 'company' });
 const f = await fixture(t, { wpsOAuthClient:client });
 const create = async (user, name, wpsMembers = []) => {
  const { cookie } = await f.login(user);
  const result = await f.request('/api/projects', { cookie, body:f.grants.seed({ name, accessMode:'wps', wpsMembers } )});
  assert.equal(result.status, 201);
  return result.data;
 };
 const owner = await create('owner', '企业字段模板', [
  { companyId:'company', userId:'reader', role:'reader' },
  { companyId:'other', userId:'other-company', role:'editor' },
 ]);
 const peer = await create('peer', '同企业项目');
 const other = await create('other-company', '其他企业项目');
 const route = project => `/api/projects/${project.id}/smart-field-templates/enterprise`;
 const field = { title:'审批阶段', type:'select', options:['待处理', '完成'] };
 const share = body => f.request(route(owner.project), { token:owner.token, body });
 const list = caller => f.request(route(caller.project), { token:caller.token });
 const withdraw = (caller, id) => f.request(`${route(caller.project)}/unshare`, { token:caller.token, body:{ id } });
 const reader = await f.login('reader');
 const joined = await f.request(`/api/projects/${owner.project.id}/join`, { cookie:reader.cookie, body:{} });
 assert.equal((await list({ ...owner, token:joined.data.token })).status, 403);
 assert.equal((await share({ field:{ title:'私有附件', type:'attachment', defaultValue:[{ name:'项目资料', url:'https://fixture.invalid/private' }] } })).status, 400);
 for (const address of ['https://fixture.invalid/api/projects/private/assets/asset', 'https://fixture:private@fixture.invalid/share']) {
  assert.equal((await share({ field:{ title:'带引用的链接', type:'url', defaultValue:{ address, label:'查看' } } })).status, 400);
 }
 const [published, duplicate] = await Promise.all([share({ field }), share({ field })]);
 assert.equal(published.status, 200);
 const template = published.data.template;
 assert.match(template.id, /^fte_[a-f0-9]{32}$/u);
 assert.deepEqual(template.field.options, field.options);
 assert.equal(template.owned, true);
 assert.deepEqual(duplicate.data.template, template);
 assert.deepEqual((await list(peer)).data, { templates:[{ ...template, owned:false }] });
 assert.deepEqual((await list(other)).data, { templates:[] });
 const foreign = await f.login('other-company');
 const foreignEditor = await f.request(`/api/projects/${owner.project.id}/join`, { cookie:foreign.cookie, body:{} });
 assert.equal(foreignEditor.data.role, 'editor');
 assert.deepEqual((await list({ ...owner, token:foreignEditor.data.token })).data, { templates:[] });
 assert.equal((await withdraw(peer, template.id)).status, 403);
 await f.restart({ wpsOAuthClient:client });
 const signed = await f.login('owner');
 const refresh = await f.request(`/api/projects/${owner.project.id}/join`, { cookie:signed.cookie, body:{} });
 const current = { ...owner, token:refresh.data.token };
 assert.deepEqual((await list(current)).data, { templates:[template] });
 assert.deepEqual((await withdraw(current, template.id)).data, { removed:true });
 assert.deepEqual((await withdraw(current, template.id)).data, { removed:true });
 assert.deepEqual((await list(current)).data, { templates:[] });
});

test('WPS creation verifies the owner first and joining uses members rather than password, nickname or requested role',async t=>{
 const f=await fixture(t,{wpsEnterpriseContacts:true,wpsDepartmentDirectory:{
  async listAccessDirectory(){return {items:[{id:'reader',name:'项目读者'}]};}
 }});
 assert.equal((await f.request('/api/projects',{body:{name:'必须登录',accessMode:'wps'}})).status,401);
 const owner=await f.login('owner'),created=await f.request('/api/projects',{cookie:owner.cookie,body:{name:'WPS项目',accessMode:'wps'}});assert.equal(created.status,201,JSON.stringify(created.data));assert.equal(created.data.role,'editor');assert.equal(created.data.authProvider,'wps');assert.equal(created.data.nickname,'已验证owner');assert.equal(created.data.access.canManageAccess,true);
 const id=created.data.project.id,record=JSON.parse(await readFile(projectRecordPath(f.dataDir,id),'utf8'));assert.equal(record.password,null);assert.equal(record.readerPassword,null);assert.equal(record.wpsAccess.owner.userId,'owner');assert.equal(created.data.project.wpsAccess,undefined);
 assert.equal((await f.request(`/api/projects/${id}/join`,{body:{password:'old-secret',role:'editor'}})).status,401);
 const outsider=await f.login('outsider');assert.equal((await f.request(`/api/projects/${id}/join`,{cookie:outsider.cookie,body:{role:'editor'}})).status,403);
 assert.deepEqual(record.wpsAccess.members,[]);
 assert.equal((await f.grants.request(f.app,'/'+id+'/directory?kind=users')).status,200);
 const selected={companyId:'company',userId:'reader',role:'reader'};
 assert.equal((await f.grants.update(f.app,id,[selected])).status,200);
 const current=await f.request(`/api/projects/${id}/join`,{cookie:owner.cookie,body:{}});
 const reader=await f.login('reader'),joined=await f.request(`/api/projects/${id}/join`,{cookie:reader.cookie,body:{role:'editor',nickname:'冒充编辑者'}});assert.equal(joined.status,200);assert.equal(joined.data.role,'reader');assert.equal(joined.data.nickname,'已验证reader');assert.equal(joined.data.access.canManageAccess,false);
 const denied=await f.request(`/api/v1/projects/${id}/actions`,{token:joined.data.token,body:{requestId:'reader_write',expectedRevision:joined.data.project.revision,action:'project.rename',args:{name:'不能修改'}}});assert.equal(denied.status,403);
 const publicPolicy=await f.request(`/api/projects/${id}/access`);
 const privatePolicy=await f.request(`/api/projects/${id}/access`,{token:current.data.token});
 assert.equal(privatePolicy.data.access.canManageAccess,true);
 for(const policy of [publicPolicy.data.access,privatePolicy.data.access,created.data.access,current.data.access,joined.data.access]){
  for(const key of ['wpsOwner','wpsMembers','wpsGroups','wpsMemberNames'])assert.equal(Object.hasOwn(policy,key),false);
 }
 assert.equal((await f.grants.update(f.app,id,[{...selected,role:'editor'}])).status,200);
 assert.equal((await f.request(`/api/projects/${id}`,{token:joined.data.token})).status,401);
 const promoted=await f.request(`/api/projects/${id}/join`,{cookie:reader.cookie,body:{}});
 assert.equal(promoted.data.role,'editor');
 assert.equal(promoted.data.access.canManageAccess,false);
});
test('only server administration changes WPS policy and revokes old HTTP, WS and export capabilities',async t=>{
 const f=await fixture(t,{wpsEnterpriseContacts:true,wpsDepartmentDirectory:{
  async listAccessDirectory(){return {items:[{id:'editor',name:'工程编辑'}]};}
 }});
 const owner=await f.login('owner');
 const initial=await f.request('/api/projects',{cookie:owner.cookie,body:{name:'撤销测试',accessMode:'wps'}});
 assert.equal(initial.status,201);
 const id=initial.data.project.id,editor=await f.login('editor');
 const join=cookie=>f.request(`/api/projects/${id}/join`,{cookie,body:{}});
 assert.equal((await join(editor.cookie)).status,403);
 const members=[{companyId:'company',userId:'editor',role:'editor'}];
 assert.equal((await f.grants.update(f.app,id,members)).status,400);
 assert.equal((await f.grants.request(f.app,'/'+id+'/directory?kind=users')).status,200);
 const granted=await f.grants.update(f.app,id,members);
 assert.equal(granted.status,200);
 assert.equal(granted.data.token,undefined);
 assert.equal((await f.request(`/api/projects/${id}`,{token:initial.data.token})).status,401);
 const created=await join(owner.cookie),joined=await join(editor.cookie);
 assert.equal(joined.status,200);
 assert.equal(joined.data.role,'editor');
 assert.equal((await f.request(`/api/projects/${id}/access`,{cookie:editor.cookie,token:joined.data.token,method:'PUT',body:{expectedRevision:created.data.project.revision,accessMode:'open'}})).status,403);
 const socket=new WebSocket(`ws://127.0.0.1:${f.app.port}/ws`);t.after(()=>socket.terminate());await once(socket,'open');socket.send(JSON.stringify({type:'hello',projectId:id,token:joined.data.token,clientId:joined.data.clientId}));await once(socket,'message');const closed=once(socket,'close');
 const ticket=await f.request(`/api/projects/${id}/export-ticket`,{token:joined.data.token,body:{}});assert.equal(ticket.status,201);
 for(const fields of [{accessMode:'open'},{accessMode:'wps',wpsMembers:[]},{accessMode:'wps',wpsGroups:[]}]) {
  const denied=await f.request(`/api/projects/${id}/access`,{cookie:owner.cookie,token:created.data.token,method:'PUT',body:{expectedRevision:created.data.project.revision,...fields}});
  assert.equal(denied.status,403);
  assert.equal(denied.data.code,'WPS_ADMIN_REQUIRED');
 }
 const changed=await f.grants.update(f.app,id,[]);
 assert.equal(changed.status,200,JSON.stringify(changed.data));
 assert.equal(changed.data.token,undefined);
 assert.equal((await f.request(`/api/projects/${id}`,{token:created.data.token})).status,401);
 assert.equal((await closed)[0],4001);assert.equal((await f.request(`/api/projects/${id}`,{token:joined.data.token})).status,401);assert.notEqual((await f.request(ticket.data.url)).status,200);
 assert.equal((await f.request(`/api/projects/${id}/join`,{cookie:editor.cookie,body:{}})).status,403);
});
test('WPS logout revokes issued project sessions and restarting requires a new verified login',async t=>{
 const f=await fixture(t),owner=await f.login('owner'),created=await f.request('/api/projects',{cookie:owner.cookie,body:{name:'登出测试',accessMode:'wps'}});assert.equal(created.status,201);const id=created.data.project.id;
 assert.equal((await f.request('/api/auth/wps/logout',{cookie:owner.cookie,body:{}})).status,200);assert.equal((await f.request(`/api/projects/${id}`,{token:created.data.token})).status,401);
 await f.restart();assert.equal((await f.request(`/api/projects/${id}/join`,{cookie:owner.cookie,body:{}})).status,401);const fresh=await f.login('owner');assert.equal((await f.request(`/api/projects/${id}/join`,{cookie:fresh.cookie,body:{}})).status,200);
 await f.restart({wpsOAuthClient:provider({appId:'other_app'})});const other=await f.login('owner');const mismatch=await f.request(`/api/projects/${id}/join`,{cookie:other.cookie,body:{}});assert.equal(mismatch.data.code,'WPS_APP_MISMATCH');
});
test('WPS public schemas retain verified identity and omit administrative policy',()=>{
 const defs=getAutomationSchema().$defs,paths=getOpenAPI().paths;
 assert.ok(defs.ProjectAccess.properties.mode.enum.includes('wps'));
 assert.ok(defs.SessionResponse.properties.wpsIdentity);
 assert.ok(paths['/api/auth/wps/status']);
 for(const schema of [defs.ProjectAccess,defs.CreateProjectRequest,defs.UpdateProjectAccessRequest]){
  for(const field of ['wpsOwner','wpsGroups','wpsMembers','wpsMemberNames'])assert.equal(schema.properties[field],undefined);
 }
 assert.ok(!Object.keys(paths).some(path=>path.includes('wps-access-directory')||path.includes('local-admin')));
});
test('WPS member input and supplied owner/password values are rejected before project publication',async t=>{
 const f=await fixture(t),owner=await f.login('owner');
 const create=fields=>f.request('/api/projects',{cookie:owner.cookie,body:{name:'拒绝的工程',accessMode:'wps',...fields}});
 for(const bad of [{password:'bypass-secret'},{wpsOwner:{companyId:'company',userId:'other'}}]){
  assert.equal((await create(bad)).status,400);
 }
 for(const bad of [{wpsMembers:null},{wpsMembers:[{companyId:'company',userId:'reader',role:'reader'}]},
  {wpsGroups:[{companyId:'company',groupId:'group',role:'editor'}]},{wpsMembers:[{companyId:'company',userId:'reader',role:'admin'}]}]){
  const denied=await create(bad);
  assert.equal(denied.status,403);
  assert.equal(denied.data.code,'WPS_ADMIN_REQUIRED');
 }
 assert.deepEqual((await f.grants.request(f.app)).data.projects,[]);
 const workspace=await f.request('/api/workspace');assert.equal(workspace.data.projects.length,0);
});
test('WPS mode switches reject unverified owners and rotate all pre-WPS capabilities',async t=>{
 const f=await fixture(t),old=await f.request('/api/projects',{body:{name:'模式切换',accessMode:'open'}}),id=old.data.project.id;
 const body={expectedRevision:0,accessMode:'wps',wpsMembers:[]};assert.equal((await f.request(`/api/projects/${id}/access`,{token:old.data.token,method:'PUT',body})).status,401);
 const owner=await f.login('owner');
 const bind=fields=>f.request(`/api/projects/${id}/access`,{token:old.data.token,cookie:owner.cookie,method:'PUT',body:fields});
 const denied=await bind({...body,wpsMembers:[{companyId:'company',userId:'reader',role:'reader'}]});
 assert.equal(denied.status,403);
 assert.equal(denied.data.code,'WPS_ADMIN_REQUIRED');
 const changed=await bind(body);assert.equal(changed.status,200);assert.equal(changed.data.authProvider,'wps');assert.equal((await f.request(`/api/projects/${id}`,{token:old.data.token})).status,401);assert.equal((await f.request(`/api/projects/${id}/join`,{body:{role:'editor'}})).status,401);
 const back=await f.request(`/api/projects/${id}/access`,{token:changed.data.token,cookie:owner.cookie,method:'PUT',body:{expectedRevision:1,accessMode:'protected',password:'new-secret'}});assert.equal(back.status,403);
 assert.equal(back.data.code,'WPS_ADMIN_REQUIRED');
 assert.equal((await f.request(`/api/projects/${id}`,{token:changed.data.token})).status,200);
 assert.equal((await f.request(`/api/projects/${id}/join`,{body:{password:'new-secret'}})).status,401);
});
test('completed WPS imports require the verified importing account rather than an import ticket alone',async t=>{
 const f=await fixture(t),source=await f.request('/api/projects',{body:{name:'导入源',accessMode:'open'}});const origin=`http://127.0.0.1:${f.app.port}`,archive=await fetch(origin+`/api/projects/${source.data.project.id}/export`,{headers:{Authorization:'Bearer '+source.data.token}});assert.equal(archive.status,200);const bytes=await archive.arrayBuffer();
 const upload=await fetch(origin+'/api/project-imports',{method:'POST',headers:{'Content-Type':'application/zip'},body:bytes}),ticket=await upload.json();assert.equal(upload.status,201,JSON.stringify(ticket));const route=`/api/project-imports/${ticket.importId}`,body={name:'WPS导入',accessMode:'wps',wpsMembers:[]};assert.equal((await f.request(route+'/commit',{token:ticket.token,body})).status,401);
 const owner=await f.login('owner');
 const denied=await f.request(route+'/commit',{token:ticket.token,cookie:owner.cookie,body:{...body,wpsGroups:[{companyId:'company',groupId:'review',role:'editor'}]}});
 assert.equal(denied.status,403);
 assert.equal(denied.data.code,'WPS_ADMIN_REQUIRED');
 const saved=await f.request(route+'/commit',{token:ticket.token,cookie:owner.cookie,body});assert.equal(saved.status,201,JSON.stringify(saved.data));assert.equal(saved.data.authProvider,'wps');assert.equal((await f.request(route,{token:ticket.token})).status,401);
 const outsider=await f.login('outsider');assert.equal((await f.request(route,{token:ticket.token,cookie:outsider.cookie})).status,403);assert.equal((await f.request(route,{token:ticket.token,cookie:owner.cookie})).status,200);
});
test('expired WPS viewers receive no project broadcast before the heartbeat runs',async t=>{
 const f=await fixture(t),owner=await f.login('owner'),created=await f.request('/api/projects',{cookie:owner.cookie,body:f.grants.seed({name:'过期广播',accessMode:'wps',wpsMembers:[{companyId:'company',userId:'short',role:'reader'}]})}),id=created.data.project.id,reader=await f.login('short'),joined=await f.request(`/api/projects/${id}/join`,{cookie:reader.cookie,body:{}});assert.equal(joined.status,200);
 const socket=new WebSocket(`ws://127.0.0.1:${f.app.port}/ws`);t.after(()=>socket.terminate());const messages=[];socket.on('message',value=>messages.push(JSON.parse(String(value))));await once(socket,'open');socket.send(JSON.stringify({type:'hello',projectId:id,token:joined.data.token,clientId:joined.data.clientId}));await once(socket,'message');const closed=once(socket,'close');
 await new Promise(resolve=>setTimeout(resolve,1100));const changed=await f.request(`/api/v1/projects/${id}/actions`,{token:created.data.token,body:{requestId:'after_expiry',expectedRevision:0,action:'project.rename',args:{name:'不能泄漏的新名称'}}});assert.equal(changed.status,200,JSON.stringify(changed.data));assert.equal((await closed)[0],4001);assert.equal(messages.some(message=>message.type==='update'),false);assert.equal((await f.request(`/api/projects/${id}`,{token:joined.data.token})).status,401);
});
test('WPS media cookie access is revoked at logout and nonowner editors cannot delete the project',async t=>{
 const f=await fixture(t),owner=await f.login('owner'),created=await f.request('/api/projects',{cookie:owner.cookie,body:f.grants.seed({name:'媒体与删除',accessMode:'wps',wpsMembers:[{companyId:'company',userId:'editor',role:'editor'}]})}),id=created.data.project.id,editor=await f.login('editor'),joined=await f.request(`/api/projects/${id}/join`,{cookie:editor.cookie,body:{}}),origin=`http://127.0.0.1:${f.app.port}`;
 const upload=await fetch(origin+`/api/projects/${id}/assets?name=dot.gif`,{method:'POST',headers:{Authorization:'Bearer '+created.data.token,'Content-Type':'image/gif'},body:Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64')}),asset=await upload.json();assert.equal(upload.status,201,JSON.stringify(asset));const route=asset.asset.url;
 assert.equal((await f.request(route,{cookie:`lw_media_${id}=${created.data.token}`})).status,200);
 assert.equal((await f.request(`/api/projects/${id}`,{method:'DELETE',token:joined.data.token,body:{expectedRevision:0,confirmName:'媒体与删除',requestId:'not_owner_delete'}})).status,403);
 const ticket=await f.request(`/api/projects/${id}/export-ticket`,{body:{},token:created.data.token});assert.equal(ticket.status,201);await f.request('/api/auth/wps/logout',{cookie:owner.cookie,body:{}});assert.equal((await f.request(route,{cookie:`lw_media_${id}=${created.data.token}`})).status,401);assert.notEqual((await f.request(ticket.data.url)).status,200);
 assert.equal((await f.request(route,{cookie:`lw_media_${id}=${joined.data.token}`})).status,200);
});
test('WPS records retain strict scoped membership metadata and do not reopen without the configured app',async t=>{
 const f=await fixture(t),owner=await f.login('owner'),created=await f.request('/api/projects',{cookie:owner.cookie,body:{name:'记录验证',accessMode:'wps'}});assert.equal(created.status,201);const id=created.data.project.id;
 await f.restart({wpsOAuthClient:null});const unavailable=await f.request(`/api/projects/${id}/join`,{body:{password:'cannot-bypass'}});assert.equal(unavailable.status,503);assert.equal(unavailable.data.code,'WPS_UNAVAILABLE');
 await f.app.close();const filename=projectRecordPath(f.dataDir,id),record=JSON.parse(await readFile(filename,'utf8'));record.wpsAccess.members=[{companyId:'company',userId:'member',role:'admin'}];const malformed=JSON.stringify(record);await writeFile(filename,malformed);await assert.rejects(createApp({dataDir:f.dataDir,wpsOAuthClient:provider()}),/WPS|角色|数据/);assert.equal(await readFile(filename,'utf8'),malformed);
});
test('WPS logout during a durable write prevents a later authenticated snapshot response',async t=>{
 const f=await fixture(t),owner=await f.login('owner'),created=await f.request('/api/projects',{cookie:owner.cookie,body:{name:'保存时登出',accessMode:'wps'}}),id=created.data.project.id;
 const target=projectRecordPath(await fs.realpath(f.dataDir),id);
 const original=fs.rename;let begin,release;const entered=new Promise(resolve=>{begin=resolve;}),gate=new Promise(resolve=>{release=resolve;});
 fs.rename=async(from,to)=>{if(String(to)===target){begin();await gate;}return original(from,to);};syncBuiltinESMExports();
 try{
  const pending=f.request(`/api/v1/projects/${id}/actions`,{token:created.data.token,body:{requestId:'write_logout',expectedRevision:0,action:'project.rename',args:{name:'授权发起的保存'}}});
  const reachedRename=await Promise.race([entered.then(()=>true),pending.then(()=>false)]);
  assert.equal(reachedRename,true,'The save reached the project record rename before responding');
  assert.equal((await f.request('/api/auth/wps/logout',{cookie:owner.cookie,body:{}})).status,200);
  release();const response=await pending;assert.equal(response.status,401);assert.equal(response.data.project,undefined);
 }
 finally{release();fs.rename=original;syncBuiltinESMExports();}
});

test('WPS logout checks the selected account and promptly removes it from other editors’ presence',async t=>{
 const f=await fixture(t),owner=await f.login('owner'),editor=await f.login('editor');
 const headers={'X-WPS-Expected-Principal':encodeURIComponent(JSON.stringify(['fixture_app','company','editor']))};
 const wrong=await f.request('/api/projects',{cookie:owner.cookie,headers,body:{name:'身份已切换',accessMode:'wps'}});
 assert.equal(wrong.status,409);
 assert.equal(wrong.data.code,'WPS_IDENTITY_CHANGED');
 const created=await f.request('/api/projects',{cookie:owner.cookie,body:f.grants.seed({name:'协作状态',accessMode:'wps',wpsMembers:[{companyId:'company',userId:'editor',role:'editor'}]})});
 const projectId=created.data.project.id;
 const projectUrl='/api/projects/'+projectId;
 assert.equal((await f.request(projectUrl+'/join',{cookie:owner.cookie,headers,body:{}})).status,409);
 assert.equal((await f.request(projectUrl+'/access',{cookie:owner.cookie,token:created.data.token,method:'PUT',headers,body:{expectedRevision:0,accessMode:'wps',wpsMembers:[]}})).status,403);
 const joined=await f.request('/api/projects/'+projectId+'/join',{cookie:editor.cookie,body:{}});
 async function connect({token,clientId}){
  const socket=new WebSocket('ws://127.0.0.1:'+f.app.port+'/ws');
  t.after(()=>socket.terminate());
  await once(socket,'open');
  socket.send(JSON.stringify({type:'hello',projectId,token,clientId}));
  await once(socket,'message');
  return socket;
 }
 const observer=await connect(created.data);
 const peers=async expected=>{
  const signal=AbortSignal.timeout(3000);
  while(true){
   const message=JSON.parse(String((await once(observer,'message',{signal}))[0]));
   if(message.type==='peers'&&message.peers.length===expected)return message.peers;
  }
 };
 const both=peers(2);
 await connect(joined.data);
 await both;
 const logout=id=>f.request('/api/auth/wps/logout',{cookie:editor.cookie,body:{},headers:{
  'X-WPS-Expected-Principal':encodeURIComponent(JSON.stringify(['fixture_app','company',id])),
 }});
 assert.equal((await logout('owner')).status,409);
 assert.equal((await f.request('/api/auth/wps/status',{cookie:editor.cookie})).data.authenticated,true);
 const remaining=peers(1);
 assert.equal((await logout('editor')).status,200);
 assert.equal((await remaining)[0].clientId,created.data.clientId);
});

test('WPS names retain full Chinese characters at session and directory limits',async t=>{
 const name='周'.repeat(47)+'𠮷'+'吴'.repeat(78)+'𠮷';
 const f=await fixture(t,{wpsOAuthClient:{...provider(),async fetchUser(id){return {id,companyId:'company',name:'  '+name+'  '};}}});
 const owner=await f.login('owner');
 const result=await f.request('/api/projects',{cookie:owner.cookie,body:{name:'姓名验证',accessMode:'wps'}});
 assert.equal(result.status,201);
 assert.equal(result.data.wpsIdentity.name,name);
 assert.equal(result.data.nickname,'周'.repeat(47));
 const record=JSON.parse(await readFile(projectRecordPath(f.dataDir,result.data.project.id),'utf8'));
 assert.deepEqual(Object.values(record.wpsParticipantNames),[name.slice(0,127)]);
});

test('WPS server accepts isolated service configuration without changing the parent environment',async t=>{
 const env={WENSHU_WPS_APP_ID:'fixture',WENSHU_WPS_APP_SECRET:'private-test-value',WENSHU_WPS_REDIRECT_URI:'https://login.example/api/auth/wps/callback'};
 const f=await fixture(t,{wpsOAuthClient:undefined,wpsEnv:env});
 const status=await f.request('/api/auth/wps/status');
 assert.equal(status.data.available,false);
 assert.match(status.data.message,/https:\/\/login\.example/);
 assert.doesNotMatch(JSON.stringify(status.data),/private-test-value/);
});

async function accessDirectoryFixture(t) {
 const calls=[], groups=[{id:'design',name:'设计组'},{id:'review',name:'评审组'}];
 const options={wpsEnterpriseContacts:true,wpsDepartmentDirectory:{
  async listAccessDirectory({identity,kind,parentId,cursor}){
   calls.push({user:identity.userId,kind,parentId,cursor});
   if(kind==='departments')return {items:[{id:'dept',name:'研发部'}]};
   if(kind==='users')return cursor==='provider-page-2'
    ? {items:[{id:'direct',name:'指定人员'}]} : {items:[],nextCursor:'provider-page-2'};
   if(kind==='groups')return {items:groups};
   if(kind==='groupUsers')return {items:[{id:'both',name:'跨组人员'}]};
   if(kind==='myGroups'){
    if(identity.userId==='both'&&!cursor)return {items:[groups[0]],nextCursor:'next-group'};
    if(identity.userId==='both'||identity.userId==='direct')return {items:[groups[1]]};
    if(identity.userId==='designOnly')return {items:[groups[0]]};
   }
   return {items:[]};
  },
 }};
 const f=await fixture(t,options);
 const {cookie}=await f.login('owner');
 const create=async()=> {
  const result=await f.request('/api/projects',{cookie,body:{name:'组织权限',accessMode:'wps'}});
  assert.equal(result.status,201);
  const id=result.data.project.id;
  return {id,base:'/api/projects/'+id,token:result.data.token,cookie};
 };
 const owner=await create();
 const browse=(query,target=owner)=>f.grants.request(f.app,'/'+target.id+'/directory?'+query);
 const join=async user=>f.request(owner.base+'/join',{cookie:(await f.login(user)).cookie,body:{role:'editor'}});
 const direct={companyId:'company',userId:'direct',role:'reader'};
 const grant=(wpsGroups,target=owner)=>f.grants.update(f.app,target.id,[direct],wpsGroups);
 const selectDirect=async()=>{
  const first=await browse('kind=users');
  assert.ok(first.data.nextCursor);
  const next=await browse('kind=users&cursor='+first.data.nextCursor);
  assert.equal(next.data.items[0].id,direct.userId);
 };
 const grants=groups.map(({id},i)=>({companyId:'company',groupId:id,role:i?'editor':'reader'}));
 return {f,options,calls,owner,create,browse,join,grant,grants,selectDirect,direct};
}

test('only local administration browses grants and directory handles are project-bound',async t=>{
 const {f,calls,owner,create,browse,grant,grants}=await accessDirectoryFixture(t);
 const other=await create();
 for(const route of [owner.base+'/wps-access-directory?kind=groups','/api/local-admin/wps-projects','/api/local-admin/wps-projects/'+owner.id+'/directory?kind=users']){
  assert.equal((await f.request(route,{token:owner.token,cookie:owner.cookie})).status,404);
 }
 for(const headers of [{'X-Luojian-Monitor-Key':'0'.repeat(64)},{Origin:'http://127.0.0.1:'+f.app.port},{'X-Forwarded-For':'10.0.0.1'}]){
  assert.equal((await f.grants.request(f.app,'/'+owner.id+'/directory?kind=users',null,headers)).status,404);
 }
 assert.equal((await browse('kind=myGroups')).status,400);
 assert.equal(calls.length,0);
 const dept=(await browse('kind=departments')).data.items[0].handle;
 const group=(await browse('kind=groups')).data.items[0].handle;
 const query='kind=users&parentId='+dept,first=await browse(query);
 assert.equal(calls.at(-1).parentId,'dept');
 assert.ok(first.data.nextCursor);
 assert.doesNotMatch(JSON.stringify(first.data),/provider-page-2/);
 const next='&cursor='+first.data.nextCursor;
 const count=calls.length;
 for(const [invalid,target] of [[query,other],[query+next,other],['kind=users'+next,other],
  ['kind=users'+next],['kind=departments&parentId='+dept+next],['kind=groupUsers&parentId='+dept],
  ['kind=users&parentId='+group],['kind=users&parentId=dept'],['kind=users&cursor=provider-page-2']]){
  assert.equal((await browse(invalid,target)).status,400,invalid);
 }
 assert.equal(calls.length,count);
 assert.equal((await browse(query+next)).data.items[0].id,'direct');
 assert.equal(calls.at(-1).cursor,'provider-page-2');
 assert.equal((await browse('kind=groupUsers&parentId='+group)).data.items[0].id,'both');
 assert.equal(calls.at(-1).parentId,'design');
 assert.equal((await grant(grants,other)).status,400);
 for(const bad of [{groupId:'unknown'},{companyId:'other'},{name:'虚构组名'},{role:'admin'},{role:'owner'}]){
  assert.equal((await grant([{...grants[0],...bad}])).status,400);
 }
 assert.equal((await grant([grants[0],grants[0]])).status,400);
});

test('WPS department grants are dynamic, project-bound and overridden by individual rules',async t=>{
 const {f,owner,options,calls,browse,join,grants,selectDirect,direct}=await accessDirectoryFixture(t);
 const dept={companyId:'company',groupId:'dept',kind:'department',role:'editor'};
 const employees=new Set(['direct','both','newHire']);
 const checked=[];
 options.wpsDepartmentDirectory.departmentMemberships=async({identity})=>{
  checked.push(identity.userId);
  return new Set(employees.has(identity.userId)?['dept']:[]);
 };
 const save=(members,groups)=>f.grants.update(f.app,owner.id,members,groups);
 assert.equal((await save([],[dept])).status,400);
 await browse('kind=departments');
 await browse('kind=groups');
 await selectDirect();
 for(const invalid of [{kind:'group'},{groupId:'design'},{role:'owner'},{companyId:'foreign'},{name:'forged'}])
  assert.equal((await save([],[{...dept,...invalid}])).status,400);
 assert.equal((await save([],[dept,dept])).status,400);
 assert.equal((await save([direct],[dept])).status,200);
 await f.restart(options);
 const saved=(await f.grants.request(f.app,'/'+owner.id)).data.access;
 assert.deepEqual(saved.wpsGroups,[{...dept,name:'研发部'}]);
 assert.deepEqual(saved.wpsMembers,[direct]);
 assert.equal((await join('direct')).data.role,'reader');
 assert.equal((await join('owner')).data.role,'editor');
 assert.deepEqual(checked,[]);
 assert.equal((await join('both')).data.role,'editor');
 assert.equal((await join('outsider')).status,403);
 assert.equal(calls.some(c=>c.kind==='myGroups'),false);
 await browse('kind=groups');
 assert.equal((await save([{...direct,role:'deny'}],[dept,grants[0]])).status,200);
 assert.equal((await join('direct')).status,403);
 assert.ok(!checked.includes('direct'));
 assert.equal((await join('both')).data.role,'editor');
 assert.equal((await join('designOnly')).data.role,'reader');
 assert.equal((await save([],[dept])).status,200);
 assert.equal((await join('direct')).data.role,'editor');
 employees.delete('both');
 assert.equal((await join('both')).status,403);
 assert.equal((await join('newHire')).data.role,'editor');
 options.wpsDepartmentDirectory.departmentMemberships=async()=>{throw Error('private provider detail');};
 const failed=await join('newHire');
 assert.equal(failed.status,503);
 assert.doesNotMatch(JSON.stringify(failed.data),/private provider/);
 assert.equal((await save([],[])).status,200);
 assert.equal((await join('direct')).status,403);
});

test('WPS access grants survive restart, honor explicit roles and combine verified groups across pages',async t=>{
 const {f,owner,options,calls,browse,join,grant,grants}=await accessDirectoryFixture(t);
 const {base}=owner;
 await browse('kind=groups');
 const first=await browse('kind=users');
 await browse('kind=users&cursor='+first.data.nextCursor);
 assert.equal((await grant(grants)).status,200);
 await f.restart(options);
 const {cookie}=await f.login('owner');
 const resumed=await f.request(base+'/join',{cookie,body:{}});
 const token=resumed.data.token;
 assert.equal((await f.request(base+'/access',{token})).data.access.wpsGroups,undefined);
 const access=(await f.grants.request(f.app,'/'+owner.id)).data.access;
 assert.deepEqual(access.wpsGroups,grants.map((group,i)=>({...group,name:i?'评审组':'设计组'})));
 assert.equal(access.wpsMemberNames[0].name,'指定人员');
 assert.equal((await join('direct')).data.role,'reader');
 assert.equal(calls.some(call=>call.kind==='myGroups'&&call.user==='direct'),false);
 assert.equal((await join('designOnly')).data.role,'reader');
 const both=await join('both');
 assert.equal(both.data.role,'editor');
 assert.equal(both.data.access.canManageAccess,false);
 assert.equal((await f.request(base+'/access',{token:both.data.token})).data.access.wpsGroups,undefined);
 assert.equal((await join('outsider')).status,403);
 const changed=await grant([]);
 assert.equal(changed.status,200);
 assert.equal((await f.request(base,{token:both.data.token})).status,401);
 assert.equal((await join('both')).status,403);
 assert.equal((await join('direct')).data.role,'reader');
});

test('a denied WPS login can immediately join after an admin grants its department or group',async t=>{
 const {f,owner,options,browse,grants,selectDirect,direct}=await accessDirectoryFixture(t);
 const dept={companyId:'company',groupId:'dept',kind:'department',role:'reader'};
 const {cookie}=await f.login('direct');
 const retry=()=>f.request(owner.base+'/join',{cookie,body:{role:'editor'}});
 const save=(members,groups)=>f.grants.update(f.app,owner.id,members,groups);
 const provider=options.wpsDepartmentDirectory, list=provider.listAccessDirectory;
 let department=false,group=false;
 provider.departmentMemberships=async()=>new Set(department?['dept']:[]);
 provider.listAccessDirectory=async input=>input.kind==='myGroups'&&!group?{items:[]}:list(input);
 await browse('kind=groups');
 await browse('kind=departments');
 assert.equal((await save([],[grants[0],dept])).status,200);
 const refused=await retry();
 assert.equal(refused.data.code,'WPS_NOT_MEMBER');
 assert.match(refused.data.message,/未返回可核实的组织归属/);
 assert.equal(refused.data.project,undefined);
 assert.doesNotMatch(JSON.stringify(refused.data),/设计组|研发部/);
 // The admin changes the roster while this exact browser login is still valid.
 group=true;
 await browse('kind=groups');
 assert.equal((await save([],[...grants,dept])).status,200);
 const team=await retry();
 assert.equal(team.data.role,'editor');
 group=false;department=true;
 assert.equal((await retry()).data.role,'reader');
 assert.equal((await f.request(owner.base,{token:team.data.token})).status,401);
 department=false;
 assert.equal((await retry()).status,403);
 department=true;
 assert.equal((await retry()).data.role,'reader');
 group=true;
 await selectDirect();
 assert.equal((await save([{...direct,role:'deny'}],[...grants,dept])).status,200);
 const blocked=await retry();
 assert.equal(blocked.status,403);
 assert.match(blocked.data.message,/个人.*不可见/);
 assert.equal((await save([],[...grants,dept])).status,200);
 assert.equal((await retry()).data.role,'editor');
 provider.departmentMemberships=provider.listAccessDirectory=async()=>{throw Error('internal error');};
 const failed=await retry();
 assert.equal(failed.status,503);
 assert.equal(failed.data.code,'WPS_DIRECTORY_UNAVAILABLE');
 assert.doesNotMatch(JSON.stringify(failed.data),/internal error/);
});

test('WPS joins never reuse a membership lookup started before the administrator saved access',{timeout:8000},async t=>{
 const {f,owner,options,browse,grants}=await accessDirectoryFixture(t);
 await browse('kind=groups');
 const save=groups=>f.grants.update(f.app,owner.id,[],groups);
 assert.equal((await save([grants[0]])).status,200);
 const {cookie}=await f.login('direct');
 const retry=()=>f.request(owner.base+'/join',{cookie,body:{}});
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const provider=options.wpsDepartmentDirectory,list=provider.listAccessDirectory;
 provider.listAccessDirectory=async input=>{
  if(input.kind!=='myGroups')return list(input);
  entered.resolve();await release.promise;return {items:[]};
 };
 const pending=retry();
 await entered.promise;
 try{
  await browse('kind=groups');
  assert.equal((await save(grants)).status,200);
  provider.listAccessDirectory=list;
  assert.equal((await retry()).data.role,'editor');
 }finally{release.resolve();}
 const stale=await pending;
 assert.equal(stale.data.code,'ACCESS_CHANGED');
 assert.equal(stale.data.token,undefined);
});

test('WPS group access expires when membership disappears and unavailable directories never grant access',async t=>{
 let now=Date.now();
 t.mock.method(Date,'now',()=>now);
 const {f,owner,options,browse,join,grant,grants,selectDirect}=await accessDirectoryFixture(t);
 await selectDirect();
 const {base}=owner;
 await browse('kind=groups');
 assert.equal((await grant(grants)).status,200);
 const {cookie}=await f.login('both');
 const rejoin=()=>f.request(base+'/join',{cookie,body:{}});
 const member=await rejoin();
 assert.equal(member.data.role,'editor');
 options.wpsDepartmentDirectory.listAccessDirectory=async()=>({items:[]});
 now+=61000;
 assert.equal((await f.request(base,{token:member.data.token})).status,401);
 assert.equal((await rejoin()).status,403);
 await f.restart({wpsEnterpriseContacts:false});
 const manager=await join('owner');
 assert.equal(manager.data.access.canManageAccess,true);
 assert.equal((await browse('kind=groups')).data.available,false);
 assert.equal((await join('direct')).data.role,'reader');
 for(const user of ['both','outsider']){
  const denied=await join(user);
  assert.equal(denied.status,503);
  assert.equal(denied.data.code,'WPS_DIRECTORY_UNAVAILABLE');
  assert.equal(denied.data.project,undefined);
 }
});

test('WPS membership renewal disconnects an online former group editor and voids pending exports', {timeout:8000}, async t=>{
 t.mock.timers.enable({apis:['setInterval','Date'],now:Date.now()});
 const {f,owner,options,browse,grant,grants,calls,selectDirect,join}=await accessDirectoryFixture(t);
 await selectDirect();
 const {base}=owner;
 await browse('kind=groups');
 const updated=await grant(grants);
 assert.equal(updated.status,200);
 const {cookie}=await f.login('both');
 const rejoin=()=>f.request(base+'/join',{cookie,body:{}});
 // Keep a real lookup in flight. Sequential retries must now start a new one.
 const list=options.wpsDepartmentDirectory.listAccessDirectory;
 options.wpsDepartmentDirectory.listAccessDirectory=async input=>{
  if(input.kind==='myGroups'&&!input.cursor)await new Promise(resolve=>setTimeout(resolve,60));
  return list(input);
 };
 const [a,b]=await Promise.all([rejoin(),rejoin()]);
 assert.equal(a.data.role,'editor');
 assert.equal(b.data.role,'editor');
 assert.equal(calls.filter(c=>c.kind==='myGroups').length,2,'two pages only once for concurrent requests');
 const {project,token,clientId}=a.data;
 const socket=new WebSocket('ws://127.0.0.1:'+f.app.port+'/ws');
 t.after(()=>socket.terminate());
 await once(socket,'open');
 socket.send(JSON.stringify({type:'hello',projectId:project.id,token,clientId}));
 await once(socket,'message');
 const ticket=await f.request(base+'/export-ticket',{token,body:{}});
 assert.equal(ticket.status,201);
 let checks=0;
 options.wpsDepartmentDirectory.listAccessDirectory=async()=>{checks++;return {items:[]};};
 const closed=once(socket,'close');
 t.mock.timers.tick(30000);
 assert.equal((await closed)[0],4001);
 assert.equal(checks,1);
 for(const old of [a,b])assert.equal((await f.request(base,{token:old.data.token})).status,401);
 assert.notEqual((await f.request(ticket.data.url)).status,200);
 assert.equal((await rejoin()).status,403);
 assert.equal(updated.data.token,undefined);
 assert.equal((await join('owner')).status,200);
});

test('WPS admin saves race on the access revision independently of project edits and invalidate stale handles',async t=>{
 const {f,owner,browse,selectDirect,direct,join}=await accessDirectoryFixture(t);
 const route='/'+owner.id;
 const list=await f.grants.request(f.app);
 assert.equal(list.data.projects.length,1);
 assert.equal(list.data.projects[0].id,owner.id);
 assert.equal(list.data.projects[0].memberCount,0);
 assert.equal(list.data.projects[0].access,undefined);
 const initial=await f.grants.request(f.app,route);
 assert.equal(initial.data.accessRevision,0);
 assert.equal(initial.data.access.wpsOwner.userId,'owner');
 assert.equal(initial.data.project,undefined);
 const oldCursor=(await browse('kind=users')).data.nextCursor;
 await selectDirect();
 const rename=await f.request('/api/v1/projects/'+owner.id+'/actions',{token:owner.token,body:{
  requestId:'rename_before_admin_save',expectedRevision:0,action:'project.rename',args:{name:'正文修改仍保留'},
 }});
 assert.equal(rename.status,200,JSON.stringify(rename.data));
 const save=role=>f.grants.request(f.app,route,{expectedAccessRevision:0,wpsMembers:[{...direct,role}],wpsGroups:[]});
 const responses=await Promise.all([save('editor'),save('reader')]);
 const winner=responses.find(result=>result.status===200);
 assert.deepEqual(responses.map(result=>result.status).sort(),[200,409]);
 assert.equal(responses.find(result=>result.status===409).data.code,'ACCESS_CHANGED');
 assert.equal(winner.data.accessRevision,1);
 assert.equal(winner.data.name,'正文修改仍保留');
 assert.equal(winner.data.token,undefined);
 const [member]=winner.data.access.wpsMembers;
 const current=await join('direct');
 assert.equal(current.data.role,member.role);
 assert.equal(current.data.project.revision,2);
 assert.equal((await browse('kind=users&cursor='+oldCursor)).status,400);
 assert.equal((await save(member.role)).status,409);
 const same=await f.grants.update(f.app,owner.id,[member]);
 assert.equal(same.status,200);
 assert.equal(same.data.accessRevision,1);
 assert.equal((await f.request(owner.base,{token:current.data.token})).status,200);
 const revoked=await f.grants.update(f.app,owner.id,[]);
 assert.equal(revoked.data.accessRevision,2);
 assert.equal((await f.request(owner.base,{token:current.data.token})).status,401);
 assert.equal((await join('direct')).status,403);
 assert.equal((await f.grants.update(f.app,owner.id,[member])).status,400);
});

test('WPS administration discards a pending directory page after an access change',{timeout:8000},async t=>{
 const {f,owner,options,browse,selectDirect,direct}=await accessDirectoryFixture(t);
 await selectDirect();
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 options.wpsDepartmentDirectory.listAccessDirectory=async()=>{
  entered.resolve();
  await release.promise;
  return {items:[{id:'late',name:'过时的用户'}]};
 };
 const pending=browse('kind=users');
 await entered.promise;
 try{assert.equal((await f.grants.update(f.app,owner.id,[direct])).status,200);}
 finally{release.resolve();}
 const result=await pending;
 assert.equal(result.status,409);
 assert.equal(result.data.code,'ACCESS_CHANGED');
 assert.equal(result.data.items,undefined);
 assert.equal((await f.grants.update(f.app,owner.id,[{...direct,userId:'late'}])).status,400);
});

test('individual WPS rules restrict cached group editors, survive restart and restore inheritance only upon removal',async t=>{
 const {f,owner,options,browse,grants,selectDirect,direct,calls,join}=await accessDirectoryFixture(t);
 await browse('kind=groups');
 const setPersonal=role=>f.grants.update(f.app,owner.id,role?[{...direct,role}]:[],grants);
 assert.equal((await setPersonal(null)).status,200);
 const {cookie}=await f.login('direct');
 const rejoin=()=>f.request(owner.base+'/join',{cookie,body:{role:'editor'}});
 const inherited=await rejoin();
 assert.equal(inherited.data.role,'editor');
 const lookups=()=>calls.filter(item=>item.kind==='myGroups'&&item.user==='direct').length;
 assert.equal(lookups(),1);
 await selectDirect();
 assert.equal((await setPersonal('reader')).status,200);
 assert.equal((await f.request(owner.base,{token:inherited.data.token})).status,401);
 const limited=await rejoin();
 assert.equal(limited.data.role,'reader');
 const denied=await setPersonal('deny');
 assert.equal(denied.status,200);
 assert.equal(denied.data.access.wpsMembers[0].role,'deny');
 assert.equal(denied.data.memberCount,0);
 assert.equal(denied.data.deniedCount,1);
 assert.equal((await f.request(owner.base,{token:limited.data.token})).status,401);
 assert.equal((await rejoin()).status,403);
 assert.equal((await join('direct')).status,403);
 assert.equal(lookups(),1);
 await f.restart({wpsEnterpriseContacts:false});
 const unavailable=await join('direct');
 assert.equal(unavailable.status,403);
 assert.equal(unavailable.data.code,'WPS_NOT_MEMBER');
 await f.restart(options);
 assert.equal((await join('direct')).status,403);
 assert.equal(lookups(),1);
 assert.equal((await join('both')).data.role,'editor');
 assert.equal((await setPersonal(null)).status,200);
 assert.equal((await join('direct')).data.role,'editor');
 assert.equal(lookups(),2);
});

test('five WPS levels gate project exports, page grants, structural edits and version restore across restart',async t=>{
 const {f,owner,options,browse,join,grant,grants,selectDirect,direct}=await accessDirectoryFixture(t);
 const endpoint=owner.base+'/wps-permissions',pagePath=endpoint+'/pages/first';
 const ops='/api/v1/projects/'+owner.id+'/operations';
 const send=async(session,opsList)=>f.request(ops,{token:session.token,body:{requestId:crypto.randomUUID(),expectedRevision:session.project.revision,ops:opsList}});
 const page=(id,title)=>({id,title,blocks:[],createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});
 const init=await send((await join('owner')).data,[{kind:'page:add',page:page('first','原文')},{kind:'page:add',page:page('second','保密页')}]);
 assert.equal(init.status,200,JSON.stringify(init.data).slice(0,200));
 await selectDirect();await browse('kind=groups');
 assert.equal((await grant([{...grants[0],role:'downloader'},grants[1]])).status,200);
 const reader=(await join('direct')).data,editor=(await join('both')).data,downloader=(await join('designOnly')).data;
 assert.equal(reader.access.permission,'reader');
 assert.equal(editor.access.permission,'editor');
 assert.equal(downloader.access.permission,'downloader');
 const exportUrl='/api/v1/projects/'+owner.id+'/export.json';
 assert.equal((await f.request(exportUrl,reader)).status,403);
 assert.equal((await f.request(exportUrl,downloader)).status,200);
 assert.equal((await f.request(endpoint,editor)).status,403);
 assert.equal((await send(editor,[{kind:'page:archive',pageId:'first',archived:true}])).status,403);
 assert.equal((await send(editor,[{kind:'page:move',pageId:'first',parentId:'second'}])).status,403);
 const change=(pageId,title)=>({kind:'page:update',pageId,patch:{title}});
 assert.equal((await send(editor,[change('first','编辑内容')])).status,200);
 assert.equal((await f.request(pagePath+'/versions',editor)).status,403);
 const pick=async(session,base=pagePath)=>f.request(base+'/directory?kind=groups',session);
 const save=async(session,path,wpsGroups,wpsMembers=[])=>{
   const {data}=await f.request(path,session);
   return f.request(path,{token:session.token,method:'PUT',body:{expectedAccessRevision:data.accessRevision,wpsGroups,wpsMembers}});
 };
 assert.equal((await pick(editor)).status,200);
 assert.equal((await save(editor,pagePath,[grants[1]])).status,403);
 assert.equal((await save(editor,pagePath,[{...grants[0],role:'downloader'}])).status,200);
 assert.equal((await f.request(exportUrl,downloader)).status,401);
 const root=(await join('owner')).data;
 const first=await f.request(pagePath+'/directory?kind=users',root);
 await f.request(pagePath+'/directory?kind=users&cursor='+first.data.nextCursor,root);
 assert.equal((await save(root,pagePath,[],[{...direct,role:'deny'}])).status,200);
 const restricted=(await join('direct')).data;
 assert.deepEqual(restricted.project.pages.map(p=>p.id),['second']);
 assert.equal((await f.request(pagePath,restricted)).status,404);
 const ws=new WebSocket('ws://127.0.0.1:'+f.app.port+'/ws');
 t.after(()=>ws.terminate());
 await once(ws,'open');
 ws.send(JSON.stringify({type:'hello',projectId:owner.id,token:restricted.token,clientId:restricted.clientId,projectEncoding:'compact',liveBatch:true,liveDelta:true}));
 const [snapshot]=await once(ws,'message');
 assert.deepEqual(JSON.parse(snapshot).project.pages.map(item=>item.id),['second']);
 const update=new Promise(resolve=>ws.on('message',raw=>{if(JSON.parse(raw).type==='update')resolve(String(raw));}));
 assert.equal((await send((await join('owner')).data,[change('first','隐藏的更新')])).status,200);
 assert.doesNotMatch(await update,/隐藏的更新|编辑内容/);
 ws.terminate();
 assert.doesNotMatch(JSON.stringify((await f.request(ops.replace('/operations',''),restricted)).data),/编辑内容/);
 await f.restart(options);
 const manager=(await join('owner')).data;
 const versions=await f.request(pagePath+'/versions',manager);
 const version=versions.data.versions.find(v=>v.title==='原文');assert.ok(version);
 const restore=await f.request(pagePath+'/versions',{token:manager.token,body:{version:version.revision,expectedRevision:versions.data.revision}});
 assert.equal(restore.status,200,JSON.stringify(restore.data));
 assert.equal((await join('owner')).data.project.pages[0].title,'原文');
 assert.equal((await join('direct')).data.project.pages.length,1);
});

test('WPS page access to a host does not disclose the linked Markdown resource or allow editing it',async t=>{
 const {f,owner,join,grants}=await accessDirectoryFixture(t);
 const base='/api/v1/projects/'+owner.id;
 const host={id:'entry',title:'入口',blocks:[],createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
 const ops=(session,items)=>f.request(base+'/operations',{token:session.token,body:{
  requestId:crypto.randomUUID(),expectedRevision:session.project.revision,ops:items,
 }});
 const seeded=await ops((await join('owner')).data,[{kind:'page:add',page:host}]);
 assert.equal(seeded.status,200);
 const saved=await f.request(base+'/actions',{token:owner.token,body:{
  requestId:'wps_resource',expectedRevision:seeded.data.project.revision,action:'import.markdown',
  args:{asResource:true,filename:'仅内部.md',source:'# 内部标题\n\n未共享的正文',targetPageId:host.id},
 }});
 assert.equal(saved.status,200,JSON.stringify(saved.data).slice(0,200));
 const file=saved.data.project.pages.find(p=>p.markdownFile);
 assert.equal(file.updatedBy,'已验证owner');
 const share=async pageId=>{
  const root=(await join('owner')).data;
  const path=owner.base+'/wps-permissions/pages/'+pageId;
  await f.request(path+'/directory?kind=groups',root);
  const {accessRevision}= (await f.request(path,root)).data;
  const result=await f.request(path,{method:'PUT',token:root.token,body:{
   expectedAccessRevision:accessRevision,wpsMembers:[],wpsGroups:[{...grants[0],role:'editor'}],
  }});
  assert.equal(result.status,200);
 };
 await share(host.id);
 const member=(await join('designOnly')).data;
 assert.deepEqual(member.project.pages.map(p=>p.id),[host.id]);
 assert.doesNotMatch(JSON.stringify(member.project),/内部标题|仅内部\.md|未共享的正文/);
 assert.equal((await f.request(base+'/pages/'+file.id,member)).status,404);
 const edit=[{kind:'block:update',pageId:file.id,id:file.blocks[0].id,patch:{content:'组员修改'}}];
 assert.equal((await ops(member,edit)).status,403);
 await share(file.id);
 const editor=(await join('designOnly')).data;
 const link=args=>f.request(base+'/actions',{token:editor.token,body:{
  requestId:crypto.randomUUID(),expectedRevision:editor.project.revision,action:'import.markdown',
  args:{asResource:true,targetPageId:host.id,...args},
 }});
 const denied=await link({filename:'新文件.md',source:'# 需要管理权限'});
 assert.equal(denied.status,403);
 const linked=await link({filename:'仅内部.md',source:'# 内部标题\n\n未共享的正文'});
 assert.equal(linked.status,200);
 assert.deepEqual(linked.data.result.pageIds,[file.id]);
 assert.deepEqual(linked.data.result.createdPageIds,[]);
 assert.equal(linked.data.project.pages.find(p=>p.id===host.id).blocks.at(-1).pageId,file.id);
 const updated=await ops({...editor,project:linked.data.project},edit);
 assert.equal(updated.status,200,JSON.stringify(updated.data).slice(0,200));
 const latest=(await join('owner')).data.project.pages.find(p=>p.id===file.id);
 assert.equal(latest.blocks[0].content,'组员修改');
 assert.equal(latest.updatedBy,'已验证designOnly');
 assert.deepEqual(latest.markdownFile,file.markdownFile);
});

test('page-only group members see just the shared page, and page managers do not own the project',async t=>{
 const {f,owner,join,grants}=await accessDirectoryFixture(t);
 const path=owner.base+'/wps-permissions/pages/shared';
 const base='/api/v1/projects/'+owner.id;
 const ops=['shared','private'].map(id=>({kind:'page:add',page:{id,title:id,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),blocks:[]}}));
 assert.equal((await f.request(base+'/operations',{token:owner.token,body:{requestId:'seed',expectedRevision:0,ops}})).status,200);
 await f.request(path+'/directory?kind=groups',owner);
 assert.equal((await f.request(path,{method:'PUT',token:owner.token,body:{expectedAccessRevision:0,wpsMembers:[],wpsGroups:[{...grants[0],role:'manager'}]}})).status,200);
 const member=(await join('designOnly')).data;
 assert.equal(member.access.canDeleteProject,false);
 assert.equal(member.access.pagePermissions.shared,'manager');
 assert.deepEqual(member.project.pages.map(p=>p.title),['shared']);
 assert.equal((await f.request(owner.base+'/wps-permissions',member)).status,403);
 assert.equal((await f.request(base+'/export.json',member)).status,403);
 assert.equal((await f.request(base+'/pages/shared/markdown',member)).status,200);
 const edit=async pageId=>f.request(base+'/operations',{token:member.token,body:{requestId:crypto.randomUUID(),expectedRevision:member.project.revision,ops:[{kind:'page:archive',pageId,archived:true}]}});
 assert.equal((await edit('private')).status,403);
 const result=await edit('shared');
 assert.equal(result.status,200,JSON.stringify(result.data).slice(0,200));
 assert.deepEqual(result.data.project.pages.map(p=>p.title),['shared']);
});

test('explicit public discovery includes WPS names only, while WPS project deletion requires the server administrator',async t=>{
 const monitorKey='e'.repeat(64),f=await fixture(t,{monitorKey}),owner=await f.login('owner');
 const make=(name,discoverable)=>f.request('/api/projects',{cookie:owner.cookie,body:{name,discoverable,accessMode:'wps'}});
 const {data:created}=await make('公开的 WPS 工程',true),id=created.project.id;
 await make('保密的 WPS 工程',false);await make('旧版未声明可见范围');
 const visible=await f.request('/api/v1/workspace');
 assert.deepEqual(visible.data.projects.map(p=>p.id),[id]);
 assert.doesNotMatch(JSON.stringify(visible.data),/creatorHash|wpsAccess|members|已验证owner/);
 assert.equal((await f.request('/api/projects/'+id+'/join',{body:{}})).status,401);
 assert.equal(created.access.canDeleteProject,false);
 assert.equal(created.access.canManageAccess,true);
 const confirmName=created.project.name,expectedRevision=0;
 assert.equal((await f.request('/api/projects/'+id,{token:created.token,method:'DELETE',body:{confirmName,expectedRevision,requestId:'owner_delete'}})).status,403);
 const admin='/api/local-admin/server-projects',headers={'X-Luojian-Monitor-Key':monitorKey,'X-Luojian-Local-Monitor':'1'};
 assert.equal((await f.request(admin,{token:created.token})).status,404);
 const body={projectId:id,confirmName,expectedRevision};
 assert.equal((await f.request(admin+'/delete',{token:created.token,body})).status,404);
 const list=await f.request(admin,{headers});
 assert.equal(list.data.total,3);
 assert.doesNotMatch(JSON.stringify(list.data),/password|creatorHash|owner|wpsAccess/);
 for(const change of [{confirmName:'不匹配'},{expectedRevision:2}])
  assert.equal((await f.request(admin+'/delete',{headers,body:{...body,...change}})).status,409);
 const deleted=await f.request(admin+'/delete',{headers,body});
 assert.equal(deleted.status,200,JSON.stringify(deleted.data));
 assert.equal((await f.request('/api/projects/'+id,{token:created.token})).status,401);
 assert.equal((await f.request('/api/local-admin/recycle/restore',{headers,body:{trashId:deleted.data.trashId}})).status,200);
 assert.equal((await f.request('/api/projects/'+id+'/join',{cookie:owner.cookie,body:{}})).status,200);
});
