import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {projectURL} from '../public/project-navigation.js';
import {captureResourceSession,matchesResourceSession} from '../public/resource-actions.js';
import {readPageEditContext,pageEditState,waitForGraphNavigationWrites,capturePageEditContext,writePageEditContext} from '../public/page-edit-context.js';

// Exercise the application's actual return/sidebar handler without booting the
// canvas or a browser. Its closure dependencies are supplied by each fixture.
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
const start=app.indexOf('async function leaveGraph('),end=app.indexOf('\nasync function handoffResourceAction(',start);
assert.ok(start>=0&&end>start,'the application return handler must be available');
const handler=app.slice(start,end);
const returnHandler=app.slice(app.indexOf('function graphReturnContext('),app.indexOf('function activeGraphPage('));
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};

function fixture({shared=false}={}){
 const id=shared?'P_SHARED':'local_graph';
 const session={project:{id},workspace:{workspaceId:'workspace_one'},isShared:shared,activeLocalProjectId:shared?null:id,
  room:shared?{projectId:id,clientId:'client_one',token:'private-session-token',role:'reader'}:null,
  writable:!shared,pending:[],inflight:null,blocked:false,status:shared?'synced':'local',flushLocalWrites:async()=>{state.flushes++;}};
 const state={drafts:{doc_one:{text:'unapplied source',base:'saved source'}},persisted:null,writes:0,flushes:0,finished:0,persist:()=>true};
 const location={origin:'https://wenshu.example',href:`https://wenshu.example/graph.html?${shared?'project':'local'}=${id}&doc=doc_one`},originalURL=location.href;
 const projectManager={busy:false};
 const values=new Map(),sessionStorage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)};
 session.storageKey=key=>'workspace_one:'+key;
 const scope={session,location,projectManager,URL,projectURL,captureResourceSession,matchesResourceSession,readPageEditContext,pageEditState,sessionStorage,
  waitForGraphNavigationWrites:(session,validate)=>waitForGraphNavigationWrites(session,validate,{timeoutMs:25,intervalMs:1}),
  canvas:{finishEditing:()=>{state.finished++;}},
  persistDrafts:()=>{state.writes++;if(!state.persist())return false;state.persisted=structuredClone(state.drafts);return true;},
 };
 vm.runInNewContext(returnHandler+handler+'\nthis.leaveGraph=leaveGraph;',scope);
 return {session,state,location,originalURL,projectManager,sessionStorage,leave:scope.leaveGraph};
}

test('returning to a page stops before leaving when source drafts cannot be stored',async()=>{
 const h=fixture(),before=structuredClone(h.state.drafts);h.state.persist=()=>false;
 await assert.rejects(h.leave({pageId:'page_one'}),/草稿/);
 assert.equal(h.location.href,h.originalURL);assert.equal(h.state.flushes,0);
 assert.deepEqual(h.state.drafts,before);
});

test('drafts entered during the save wait must also persist before return navigation',async()=>{
 const h=fixture(),gate=deferred();h.session.flushLocalWrites=()=>gate.promise;
 const leaving=h.leave({pageId:'page_one'});
 h.state.drafts.doc_one.text='newer unapplied source';h.state.persist=()=>false;gate.resolve();
 await assert.rejects(leaving,/草稿/);
 assert.equal(h.location.href,h.originalURL);assert.equal(h.state.drafts.doc_one.text,'newer unapplied source');
 assert.equal(h.state.persisted.doc_one.text,'unapplied source');
});

for(const change of ['project','workspace','local-target','connection'])test(`returning after a ${change} replacement cannot navigate in the replacement context`,async()=>{
 const h=fixture({shared:change==='connection'}),gate=deferred();h.session.flushLocalWrites=()=>gate.promise;
 const leaving=h.leave({pageId:'page_one'});
 if(change==='project')h.session.project={id:'another_project'};
 if(change==='workspace')h.session.workspace={workspaceId:'workspace_two'};
 if(change==='local-target')h.session.activeLocalProjectId='another_local_record';
 if(change==='connection')h.session.room={...h.session.room,clientId:'client_two'};
 gate.resolve();await assert.rejects(leaving,/工程|工作空间|会话/);
 assert.equal(h.location.href,h.originalURL);
});

test('an unresolved write or project operation blocks the return/sidebar route',async()=>{
 for(const condition of [{pending:[{id:'pending'}]},{inflight:'inflight_one'},{blocked:true},{status:'local-saving'},{status:'local-unsaved'}]){
  const h=fixture(),gate=deferred();h.session.flushLocalWrites=()=>gate.promise;
  const leaving=h.leave({pageId:'page_one'});Object.assign(h.session,condition);gate.resolve();
  await assert.rejects(leaving,/保存|同步/);assert.equal(h.location.href,h.originalURL);
 }
 const busy=fixture();busy.projectManager.busy=true;
 await assert.rejects(busy.leave(),/工程操作/);assert.equal(busy.state.finished,0);assert.equal(busy.location.href,busy.originalURL);
 const later=fixture(),gate=deferred();later.session.flushLocalWrites=()=>gate.promise;
 const leaving=later.leave();later.projectManager.busy=true;gate.resolve();
 await assert.rejects(leaving,/工程操作|保存/);assert.equal(later.location.href,later.originalURL);
});

for(const shared of [false,true])test(`${shared?'read-only server':'local'} return preserves the project, page and action parameters after draft persistence`,async()=>{
 const h=fixture({shared}),gate=deferred();h.session.flushLocalWrites=()=>gate.promise;
 const leaving=h.leave({pageId:'page_one'},{view:'read'});
 assert.equal(h.location.href,h.originalURL);h.state.drafts.doc_one.text='latest draft';gate.resolve();await leaving;
 const destination=new URL(h.location.href);
 assert.equal(destination.origin,h.location.origin);
 assert.equal(destination.searchParams.get(shared?'project':'local'),h.session.project.id);
 assert.equal(destination.searchParams.get('view'),'read');assert.equal(destination.hash,'#/page/page_one');
 assert.equal(destination.searchParams.has(shared?'local':'project'),false);
 assert.doesNotMatch(h.location.href,/private-session-token|client_one/);
 assert.deepEqual(h.state.persisted,h.state.drafts);
});

test('return waits for a graph acknowledgement and then restores the source editor context',async()=>{
 const h=fixture({shared:true});h.session.project.pages=[{id:'page_one',blocks:[]}];h.session.role='editor';h.session.writable=true;
 const context=capturePageEditContext(h.session,{mode:'edit',selectedBlockId:''},{hash:'#/page/page_one',scrollTop:254});writePageEditContext(h.sessionStorage,h.session,context);
 h.location.href+='&returnContext='+context.id;const initial=h.location.href;
 h.session.pending=[{id:'graph_change'}];h.session.inflight='graph_change';
 const leaving=h.leave({pageId:'page_one'});await new Promise(resolve=>setTimeout(resolve,3));assert.equal(h.location.href,initial);
 h.session.pending=[];h.session.inflight=null;await leaving;
 assert.equal(new URL(h.location.href).searchParams.get('resumeContext'),context.id);assert.equal(new URL(h.location.href).hash,'#/page/page_one');
});
