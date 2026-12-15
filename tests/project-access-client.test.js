import test from 'node:test';
import assert from 'node:assert/strict';
import {ProjectSession} from '../public/session.js';
import {validateImportFields} from '../public/project-import.js';
import {createProjectManager} from '../public/project-manager.js';
import {initializeWorkspace} from '../public/workspace-context.js';

const access=mode=>({mode,hasEditorPassword:mode!=='open',hasReaderPassword:false});
const project=()=>({id:'PROJECT1',name:'Access test',revision:0,createdAt:'2026-11-05T00:00:00.000Z',updatedAt:'2026-11-05T00:00:00.000Z',documents:[],pages:[]});
const result=(mode='open',token='first')=>({project:project(),token,clientId:'client',nickname:'Tester',role:'editor',access:access(mode)});
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
function globalValue(t,key,value){const descriptor=Object.getOwnPropertyDescriptor(globalThis,key);Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});t.after(()=>descriptor?Object.defineProperty(globalThis,key,descriptor):delete globalThis[key]);}
function storage(){const values=new Map();return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};}
function sessionFixture(t){globalValue(t,'localStorage',storage());globalValue(t,'sessionStorage',storage());globalValue(t,'location',new URL('http://localhost/'));const s=new ProjectSession();s.openSocket=()=>{};s.enter(result());return s;}

test('import validates the selected access policy and ignores passwords for passwordless roles',()=>{
 const base={name:'New',nickname:'Tester'};
 assert.throws(()=>validateImportFields(base),/密码/);
 assert.deepEqual(validateImportFields({...base,accessMode:'open',password:'x',confirmPassword:'different',readerPassword:'x'}),{...base,accessMode:'open'});
 assert.deepEqual(validateImportFields({...base,accessMode:'public-read',password:'secret',confirmPassword:'secret',readerPassword:'x'}),{...base,accessMode:'public-read',password:'secret'});
 assert.throws(()=>validateImportFields({...base,accessMode:'unexpected'}),/访问/);
 assert.equal(validateImportFields({...base,password:'secret',confirmPassword:'secret'}).accessMode,'protected');
});

test('create and join preserve server policy and allow the server to choose a safe default role',async t=>{
 const s=sessionFixture(t),calls=[];
 globalValue(t,'fetch',async(url,options)=>{calls.push({url,options,body:JSON.parse(options.body)});return Response.json(result('public-read','second'));});
 await s.create({name:'New',nickname:'Tester',accessMode:'public-read',password:'secret'});
 assert.equal(calls[0].body.accessMode,'public-read');assert.equal(s.room.access.mode,'public-read');
 await s.join({projectId:'project1',nickname:'Guest'});
 assert.equal(Object.hasOwn(calls[1].body,'role'),false);assert.equal(Object.hasOwn(calls[1].body,'password'),false);
 assert.equal(JSON.parse(sessionStorage.getItem('linkweave:session')).access.mode,'public-read');
});

for(const stage of ['flush','response','workspace'])test(`joining checks caller cancellation after waiting for ${stage}`,async t=>{
 const s=sessionFixture(t),gate=deferred(),refreshStarted=deferred(),calls=[];let current=true,entered=0;
 const originalRoom=s.room,originalProject=s.project;
 const assertCurrent=()=>{if(!current)throw Object.assign(new Error('加入表单已关闭'),{code:'DIALOG_CLOSED'});};
 s.callbacks.onChange=(_project,{origin})=>{if(origin==='enter')entered++;};
 if(stage==='flush'){
  s.room=null;s.activeLocalProjectId='LOCAL_SOURCE';s.localRepository={};
  s.localWriteStates.set('LOCAL_SOURCE',{tail:gate.promise,error:null});
 }
 if(stage==='workspace')s.workspace={workspaceId:'ws_'+'a'.repeat(64),projects:[project()]};
 globalValue(t,'fetch',async url=>{
  calls.push(url);
  if(url==='/api/v1/workspace'){refreshStarted.resolve();return gate.promise;}
  if(stage==='response')return gate.promise;
  return Response.json({...result('open','joined'),project:{...project(),id:'TARGET'}});
 });
 const pending=s.join({projectId:'TARGET',nickname:'Guest'},{assertCurrent});
 if(stage==='workspace')await refreshStarted.promise;
 current=false;
 gate.resolve(stage==='workspace'?Response.json(s.workspace):stage==='response'?Response.json({...result('open','joined'),project:{...project(),id:'TARGET'}}):undefined);
 await assert.rejects(pending,error=>error.code==='DIALOG_CLOSED');
 assert.equal(s.project,originalProject);assert.equal(s.room,stage==='flush'?null:originalRoom);assert.equal(entered,0);
 assert.deepEqual(calls,stage==='flush'?[]:stage==='workspace'?['/api/projects/TARGET/join','/api/v1/workspace']:['/api/projects/TARGET/join']);
});

for(const change of ['project','token','local','workspace'])test(`a join response cannot overwrite a changed ${change}`,async t=>{
 const s=sessionFixture(t),gate=deferred();
 if(change==='local'){s.room=null;s.localRepository={};s.activeLocalProjectId='LOCAL_SOURCE';}
 const requested=deferred();globalValue(t,'fetch',()=>{requested.resolve();return gate.promise;});
 const pending=s.join({projectId:'TARGET',nickname:'Guest'});await requested.promise;
 if(change==='project')s.enter({...result('open','other'),project:{...project(),id:'OTHER'}});
 else if(change==='token')s.room.token='rotated';
 else if(change==='local')s.activeLocalProjectId='LOCAL_OTHER';
 else s.workspace={workspaceId:'ws_'+'b'.repeat(64),projects:[project()]};
 const currentProject=s.project,currentRoom=s.room,currentLocal=s.activeLocalProjectId;
 gate.resolve(Response.json({...result('open','joined'),project:{...project(),id:'TARGET'}}));
 await assert.rejects(pending,error=>error.code==='STALE_PROJECT');
 assert.equal(s.project,currentProject);assert.equal(s.room,currentRoom);assert.equal(s.activeLocalProjectId,currentLocal);
 if(change==='token')assert.equal(s.room.token,'rotated');
});

test('a new same-project session during directory refresh prevents the old join from entering',async t=>{
 const s=sessionFixture(t),gate=deferred(),refreshStarted=deferred();s.workspace={workspaceId:'ws_'+'a'.repeat(64),projects:[project()]};
 globalValue(t,'fetch',async url=>{
  if(url==='/api/v1/workspace'){refreshStarted.resolve();return gate.promise;}
  return Response.json({...result('public-read','late'),role:'reader',project:{...project(),id:'TARGET'}});
 });
 const pending=s.join({projectId:'TARGET',nickname:'Guest'});await refreshStarted.promise;
 s.enter(result('open','fresh'));const freshRoom=s.room;
 gate.resolve(Response.json(s.workspace));
 await assert.rejects(pending,error=>error.code==='STALE_PROJECT');assert.equal(s.room,freshRoom);assert.equal(s.room.token,'fresh');
});

test('an active caller joins normally after deferred response and workspace refresh',async t=>{
 const s=sessionFixture(t),response=deferred(),refresh=deferred(),refreshStarted=deferred();let checked=0;
 s.workspace={workspaceId:'ws_'+'a'.repeat(64),projects:[project()]};
 const target={...result('public-read','joined'),role:'reader',project:{...project(),id:'TARGET'}};
 globalValue(t,'fetch',url=>{if(url==='/api/v1/workspace'){refreshStarted.resolve();return refresh.promise;}return response.promise;});
 const pending=s.join({projectId:'TARGET',nickname:'Guest'},{assertCurrent:()=>{checked++;}});
 response.resolve(Response.json(target));await refreshStarted.promise;
 assert.equal(s.room.token,'first');refresh.resolve(Response.json(s.workspace));
 assert.deepEqual(await pending,target);assert.equal(s.project.id,'TARGET');assert.equal(s.room.token,'joined');assert.equal(s.role,'reader');assert.ok(checked>=3);
 assert.equal(JSON.parse(sessionStorage.getItem(s.storageKey('linkweave:session'))).token,'joined');
});

test('access settings use bearer and revision, rotate the stored session, and discard no pending edits',async t=>{
 const s=sessionFixture(t),calls=[],writableAtChange=[];s.callbacks.onChange=()=>writableAtChange.push(s.writable);
 globalValue(t,'fetch',async(url,options)=>{calls.push({url,options});return Response.json({...result('protected','rotated'),project:{...project(),revision:1}});});
 await s.updateAccess({accessMode:'protected',password:'secret'});
 assert.equal(calls[0].options.method,'PUT');assert.equal(calls[0].options.headers.Authorization,'Bearer first');
 assert.equal(JSON.parse(calls[0].options.body).expectedRevision,0);assert.equal(s.room.token,'rotated');assert.equal(s.room.access.mode,'protected');assert.equal(writableAtChange.at(-1),true);
 s.pending=[{opId:'unsent',ops:[]}];await assert.rejects(s.updateAccess({accessMode:'open'}),/同步/);assert.equal(s.pending.length,1);assert.equal(calls.length,1);
 s.pending=[];s.room.role='reader';await assert.rejects(s.updateAccess({accessMode:'open'}),/编辑/);assert.equal(calls.length,1);
});

test('a settings response cannot replace a newer project or accept edits during rotation',async t=>{
 const s=sessionFixture(t),gate=deferred();globalValue(t,'fetch',()=>gate.promise);
 const pending=s.updateAccess({accessMode:'protected',password:'secret'});
 assert.equal(s.writable,false);assert.throws(()=>s.commit([]),/访问设置/);
 s.enter({...result('open','other'),project:{...project(),id:'PROJECT2'}});
 gate.resolve(Response.json(result('protected','old-response')));
 await assert.rejects(pending,error=>error.code==='STALE_PROJECT');assert.equal(s.project.id,'PROJECT2');assert.equal(s.room.token,'other');
});

test('workspace metadata retains safe public policies and old entries remain protected',async t=>{
 const p=project();globalValue(t,'fetch',async()=>Response.json({workspaceId:'ws_'+'a'.repeat(64),projects:[{...p,access:access('public-read')},{...p,id:'PROJECT2'}]}));
 const workspace=await initializeWorkspace();assert.deepEqual(workspace.projects[0].access,access('public-read'));assert.equal(workspace.projects[1].access.mode,'protected');
});

for(const [mode,view,expectedRole] of [['public-read','','reader'],['open','','editor'],['open','read','reader']])test(`${mode} ${view||'default'} link joins directly and reports restored`,async t=>{
 globalValue(t,'location',new URL(`http://localhost/?project=PROJECT1${view?'&view='+view:''}`));let demoOpened=false,joined;
 const s={initializeLocalProjects:async()=>{},currentSavedRoom:()=>null,getAccess:async()=>access(mode),nickname:'本机用户',join:async fields=>{joined=fields;s.room={projectId:'PROJECT1',role:fields.role};},openDemo:async()=>{demoOpened=true;}};
 const manager=createProjectManager({session:s,show:()=>{},close:()=>{},getDialog:()=>({})});
 assert.deepEqual(await manager.start(project()),{restored:true});assert.equal(joined.role,expectedRole);assert.equal(joined.nickname,'访客');assert.equal(joined.password,undefined);assert.equal(demoOpened,false);
});

test('protected or unreadable policies keep the password join flow',async t=>{
 globalValue(t,'location',new URL('http://localhost/?project=PROJECT1&view=read'));
 for(const fail of [false,true]){let joined=false;const s={initializeLocalProjects:async()=>{},currentSavedRoom:()=>null,getAccess:async()=>{if(fail)throw new Error('offline');return access('protected');},join:async()=>{joined=true;},openDemo:async()=>{}};
 const manager=createProjectManager({session:s,show:()=>{},close:()=>{},getDialog:()=>({})});assert.deepEqual(await manager.start(project()),{restored:false,join:'PROJECT1'});assert.equal(joined,false);}
});
