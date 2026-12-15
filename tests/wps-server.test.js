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
 const dataDir=await mkdtemp(path.join(tmpdir(),'wenshu-wps-'));let app=await createApp({dataDir,wpsOAuthClient:provider(),...options});
 t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
 const request=async(route,{body,token,cookie,method=body===undefined?'GET':'POST',headers={}}={})=>{const response=await fetch(`http://127.0.0.1:${app.port}${route}`,{method,redirect:'manual',headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{}),...(cookie?{Cookie:cookie}:{}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:{})});const text=await response.text();let data;try{data=JSON.parse(text);}catch{data=text;}return {status:response.status,data,headers:response.headers};};
 const login=async(user)=>{const start=await request('/api/auth/wps/start?returnTo=/wps-auth-complete.html');assert.equal(start.status,302);const state=new URL(start.headers.get('location')).searchParams.get('state'),binding=start.headers.getSetCookie()[0].split(';')[0];const result=await request('/api/auth/wps/callback?state='+state+'&code='+user,{cookie:binding});assert.equal(result.status,303);assert.equal(result.headers.get('location'),'/wps-auth-complete.html');const cookie=result.headers.getSetCookie().find(value=>value.startsWith('lw_wps_identity=')).split(';')[0];return {cookie,state,binding};};
 return {request,login,dataDir,get app(){return app;},async restart(options={}){await app.close();app=await createApp({dataDir,wpsOAuthClient:provider(),...options});}};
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
 const created=await f.request('/api/projects',{cookie:owner.cookie,body:{name:'头像测试',accessMode:'wps',wpsMembers:[{companyId:'company',userId:'reader',role:'reader'}]}});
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
 const project=await f.request('/api/projects',{cookie:owner.cookie,body:{name:'参与人测试',accessMode:'wps',wpsMembers:[
  {companyId:'company',userId:'reader',role:'reader'}, {companyId:'company',userId:'elsewhere',role:'reader'}, {companyId:'company',userId:'editor',role:'editor'},
 ]}});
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
 const revise=(currentToken,body)=>f.request(base+'/access',{method:'PUT',token:currentToken,cookie:fresh.cookie,body});
 const updated=await revise(resumed.data.token,{expectedRevision:0,accessMode:'wps',wpsMembers:[{companyId:'company',userId:'editor',role:'reader'}]});
 assert.equal(updated.status,200,JSON.stringify(updated.data));
 assert.deepEqual((await f.request(route,{token:updated.data.token})).data.contacts,[contacts[0],contacts[2]]);
 const open=await revise(updated.data.token,{expectedRevision:1,accessMode:'open'});
 assert.equal(open.status,200,JSON.stringify(open.data));
 assert.equal((await f.request(route,{token:open.data.token})).status,403);
 const wps=await revise(open.data.token,{expectedRevision:2,accessMode:'wps',wpsMembers:[
  {companyId:'company',userId:'reader',role:'reader'},{companyId:'company',userId:'editor',role:'reader'},
 ]});
 assert.equal(wps.status,200,JSON.stringify(wps.data));
 assert.deepEqual((await f.request(route,{token:wps.data.token})).data.contacts,[contacts[0]]);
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
 const created = await f.request('/api/projects', { cookie: owner.cookie, body: {
  name: '部门', accessMode: 'wps', wpsMembers: [{ companyId: 'company', userId: 'reader', role: 'reader' }],
 } });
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
 const createProject = name => f.request('/api/projects', { cookie:owner.cookie, body:{ name, accessMode:'wps',
  wpsMembers:[{ companyId:'company', userId:'reader', role:'reader' }] } });
 const [first, second] = await Promise.all([createProject('企业目录'), createProject('其他项目')]);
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
 const created = await f.request('/api/projects', { cookie:owner.cookie, body:{ name:'关联组织', accessMode:'wps',
  wpsMembers:[{ companyId:'company', userId:'reader', role:'reader' }] } });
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
 const created = await f.request('/api/projects', { cookie: owner.cookie, body: { name: '人员扩展', accessMode: 'wps',
  wpsMembers: [{ companyId: 'company', userId: 'reader', role: 'reader' }, { companyId: 'company', userId: 'unused', role: 'reader' }],
 } });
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
  const result = await f.request('/api/projects', { cookie, body:{ name, accessMode:'wps', wpsMembers } });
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
 const f=await fixture(t);assert.equal((await f.request('/api/projects',{body:{name:'必须登录',accessMode:'wps'}})).status,401);
 const owner=await f.login('owner'),created=await f.request('/api/projects',{cookie:owner.cookie,body:{name:'WPS项目',accessMode:'wps',wpsMembers:[{companyId:'company',userId:'reader',role:'reader'},{companyId:'company',userId:'editor',role:'editor'}]}});assert.equal(created.status,201,JSON.stringify(created.data));assert.equal(created.data.role,'editor');assert.equal(created.data.authProvider,'wps');assert.equal(created.data.nickname,'已验证owner');assert.equal(created.data.access.canManageAccess,true);
 const id=created.data.project.id,record=JSON.parse(await readFile(projectRecordPath(f.dataDir,id),'utf8'));assert.equal(record.password,null);assert.equal(record.readerPassword,null);assert.equal(record.wpsAccess.owner.userId,'owner');assert.equal(created.data.project.wpsAccess,undefined);
 assert.equal((await f.request(`/api/projects/${id}/join`,{body:{password:'old-secret',role:'editor'}})).status,401);
 const outsider=await f.login('outsider');assert.equal((await f.request(`/api/projects/${id}/join`,{cookie:outsider.cookie,body:{role:'editor'}})).status,403);
 const reader=await f.login('reader'),joined=await f.request(`/api/projects/${id}/join`,{cookie:reader.cookie,body:{role:'editor',nickname:'冒充编辑者'}});assert.equal(joined.status,200);assert.equal(joined.data.role,'reader');assert.equal(joined.data.nickname,'已验证reader');assert.equal(joined.data.access.canManageAccess,false);
 const denied=await f.request(`/api/v1/projects/${id}/actions`,{token:joined.data.token,body:{requestId:'reader_write',expectedRevision:0,action:'project.rename',args:{name:'不能修改'}}});assert.equal(denied.status,403);
 const publicPolicy=await f.request(`/api/projects/${id}/access`);assert.equal(publicPolicy.data.access.wpsMembers,undefined);const privatePolicy=await f.request(`/api/projects/${id}/access`,{token:created.data.token});assert.equal(privatePolicy.data.access.wpsOwner.userId,'owner');assert.equal(privatePolicy.data.access.wpsMembers.length,2);
});
test('only WPS owner manages access and membership changes revoke old HTTP, WS and export capabilities',async t=>{
 const f=await fixture(t),owner=await f.login('owner'),created=await f.request('/api/projects',{cookie:owner.cookie,body:{name:'撤销测试',accessMode:'wps',wpsMembers:[{companyId:'company',userId:'editor',role:'editor'}]}});assert.equal(created.status,201);const id=created.data.project.id,editor=await f.login('editor'),joined=await f.request(`/api/projects/${id}/join`,{cookie:editor.cookie,body:{}});assert.equal(joined.status,200);
 assert.equal((await f.request(`/api/projects/${id}/access`,{cookie:editor.cookie,token:joined.data.token,method:'PUT',body:{expectedRevision:0,accessMode:'open'}})).status,403);
 const socket=new WebSocket(`ws://127.0.0.1:${f.app.port}/ws`);t.after(()=>socket.terminate());await once(socket,'open');socket.send(JSON.stringify({type:'hello',projectId:id,token:joined.data.token,clientId:joined.data.clientId}));await once(socket,'message');const closed=once(socket,'close');
 const ticket=await f.request(`/api/projects/${id}/export-ticket`,{token:joined.data.token,body:{}});assert.equal(ticket.status,201);
 const changed=await f.request(`/api/projects/${id}/access`,{token:created.data.token,cookie:owner.cookie,method:'PUT',body:{expectedRevision:0,accessMode:'wps',wpsMembers:[]}});assert.equal(changed.status,200,JSON.stringify(changed.data));assert.notEqual(changed.data.token,created.data.token);assert.equal((await closed)[0],4001);assert.equal((await f.request(`/api/projects/${id}`,{token:joined.data.token})).status,401);assert.notEqual((await f.request(ticket.data.url)).status,200);
 assert.equal((await f.request(`/api/projects/${id}/join`,{cookie:editor.cookie,body:{}})).status,403);
});
test('WPS logout revokes issued project sessions and restarting requires a new verified login',async t=>{
 const f=await fixture(t),owner=await f.login('owner'),created=await f.request('/api/projects',{cookie:owner.cookie,body:{name:'登出测试',accessMode:'wps'}});assert.equal(created.status,201);const id=created.data.project.id;
 assert.equal((await f.request('/api/auth/wps/logout',{cookie:owner.cookie,body:{}})).status,200);assert.equal((await f.request(`/api/projects/${id}`,{token:created.data.token})).status,401);
 await f.restart();assert.equal((await f.request(`/api/projects/${id}/join`,{cookie:owner.cookie,body:{}})).status,401);const fresh=await f.login('owner');assert.equal((await f.request(`/api/projects/${id}/join`,{cookie:fresh.cookie,body:{}})).status,200);
 await f.restart({wpsOAuthClient:provider({appId:'other_app'})});const other=await f.login('owner');const mismatch=await f.request(`/api/projects/${id}/join`,{cookie:other.cookie,body:{}});assert.equal(mismatch.data.code,'WPS_APP_MISMATCH');
});
test('WPS request schemas expose members and identity without requiring password credentials',()=>{
 const defs=getAutomationSchema().$defs;assert.ok(defs.ProjectAccess.properties.mode.enum.includes('wps'));assert.ok(defs.CreateProjectRequest.properties.wpsMembers);assert.ok(defs.UpdateProjectAccessRequest.properties.wpsMembers);assert.ok(defs.SessionResponse.properties.wpsIdentity);assert.ok(getOpenAPI().paths['/api/auth/wps/status']);
});
test('WPS member input and supplied owner/password values are rejected before project publication',async t=>{
 const f=await fixture(t),owner=await f.login('owner');
 for(const bad of [{wpsMembers:null},{password:'bypass-secret'},{wpsOwner:{companyId:'company',userId:'other'}},{wpsMembers:[{companyId:'company',userId:'reader',role:'admin'}]},{wpsMembers:[{companyId:'company',userId:'owner',role:'editor'}]},{wpsMembers:[{companyId:'company',userId:'reader',role:'reader'},{companyId:'company',userId:'reader',role:'editor'}]}])assert.equal((await f.request('/api/projects',{cookie:owner.cookie,body:{name:'拒绝的工程',accessMode:'wps',...bad}})).status,400,JSON.stringify(bad));
 const workspace=await f.request('/api/workspace');assert.equal(workspace.data.projects.length,0);
});
test('WPS mode switches reject unverified owners and rotate all pre-WPS capabilities',async t=>{
 const f=await fixture(t),old=await f.request('/api/projects',{body:{name:'模式切换',accessMode:'open'}}),id=old.data.project.id;
 const body={expectedRevision:0,accessMode:'wps',wpsMembers:[]};assert.equal((await f.request(`/api/projects/${id}/access`,{token:old.data.token,method:'PUT',body})).status,401);
 const owner=await f.login('owner'),changed=await f.request(`/api/projects/${id}/access`,{token:old.data.token,cookie:owner.cookie,method:'PUT',body});assert.equal(changed.status,200);assert.equal(changed.data.authProvider,'wps');assert.equal((await f.request(`/api/projects/${id}`,{token:old.data.token})).status,401);assert.equal((await f.request(`/api/projects/${id}/join`,{body:{role:'editor'}})).status,401);
 const back=await f.request(`/api/projects/${id}/access`,{token:changed.data.token,cookie:owner.cookie,method:'PUT',body:{expectedRevision:1,accessMode:'protected',password:'new-secret'}});assert.equal(back.status,200);assert.equal(back.data.authProvider,undefined);assert.equal((await f.request(`/api/projects/${id}`,{token:changed.data.token})).status,401);assert.equal((await f.request(`/api/projects/${id}/join`,{body:{password:'new-secret'}})).status,200);
});
test('completed WPS imports require the verified importing account rather than an import ticket alone',async t=>{
 const f=await fixture(t),source=await f.request('/api/projects',{body:{name:'导入源',accessMode:'open'}});const origin=`http://127.0.0.1:${f.app.port}`,archive=await fetch(origin+`/api/projects/${source.data.project.id}/export`,{headers:{Authorization:'Bearer '+source.data.token}});assert.equal(archive.status,200);const bytes=await archive.arrayBuffer();
 const upload=await fetch(origin+'/api/project-imports',{method:'POST',headers:{'Content-Type':'application/zip'},body:bytes}),ticket=await upload.json();assert.equal(upload.status,201,JSON.stringify(ticket));const route=`/api/project-imports/${ticket.importId}`,body={name:'WPS导入',accessMode:'wps',wpsMembers:[]};assert.equal((await f.request(route+'/commit',{token:ticket.token,body})).status,401);
 const owner=await f.login('owner'),saved=await f.request(route+'/commit',{token:ticket.token,cookie:owner.cookie,body});assert.equal(saved.status,201,JSON.stringify(saved.data));assert.equal(saved.data.authProvider,'wps');assert.equal((await f.request(route,{token:ticket.token})).status,401);
 const outsider=await f.login('outsider');assert.equal((await f.request(route,{token:ticket.token,cookie:outsider.cookie})).status,403);assert.equal((await f.request(route,{token:ticket.token,cookie:owner.cookie})).status,200);
});
test('expired WPS viewers receive no project broadcast before the heartbeat runs',async t=>{
 const f=await fixture(t),owner=await f.login('owner'),created=await f.request('/api/projects',{cookie:owner.cookie,body:{name:'过期广播',accessMode:'wps',wpsMembers:[{companyId:'company',userId:'short',role:'reader'}]}}),id=created.data.project.id,reader=await f.login('short'),joined=await f.request(`/api/projects/${id}/join`,{cookie:reader.cookie,body:{}});assert.equal(joined.status,200);
 const socket=new WebSocket(`ws://127.0.0.1:${f.app.port}/ws`);t.after(()=>socket.terminate());const messages=[];socket.on('message',value=>messages.push(JSON.parse(String(value))));await once(socket,'open');socket.send(JSON.stringify({type:'hello',projectId:id,token:joined.data.token,clientId:joined.data.clientId}));await once(socket,'message');const closed=once(socket,'close');
 await new Promise(resolve=>setTimeout(resolve,1100));const changed=await f.request(`/api/v1/projects/${id}/actions`,{token:created.data.token,body:{requestId:'after_expiry',expectedRevision:0,action:'project.rename',args:{name:'不能泄漏的新名称'}}});assert.equal(changed.status,200,JSON.stringify(changed.data));assert.equal((await closed)[0],4001);assert.equal(messages.some(message=>message.type==='update'),false);assert.equal((await f.request(`/api/projects/${id}`,{token:joined.data.token})).status,401);
});
test('WPS media cookie access is revoked at logout and nonowner editors cannot delete the project',async t=>{
 const f=await fixture(t),owner=await f.login('owner'),created=await f.request('/api/projects',{cookie:owner.cookie,body:{name:'媒体与删除',accessMode:'wps',wpsMembers:[{companyId:'company',userId:'editor',role:'editor'}]}}),id=created.data.project.id,editor=await f.login('editor'),joined=await f.request(`/api/projects/${id}/join`,{cookie:editor.cookie,body:{}}),origin=`http://127.0.0.1:${f.app.port}`;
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
 const created=await f.request('/api/projects',{cookie:owner.cookie,body:{name:'协作状态',accessMode:'wps',wpsMembers:[{companyId:'company',userId:'editor',role:'editor'}]}});
 const projectId=created.data.project.id;
 const projectUrl='/api/projects/'+projectId;
 assert.equal((await f.request(projectUrl+'/join',{cookie:owner.cookie,headers,body:{}})).status,409);
 assert.equal((await f.request(projectUrl+'/access',{cookie:owner.cookie,token:created.data.token,method:'PUT',headers,body:{expectedRevision:0,accessMode:'wps',wpsMembers:[]}})).status,409);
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
