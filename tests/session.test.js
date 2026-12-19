import test from 'node:test';
import assert from 'node:assert/strict';
import { ProjectSession, reconcilePending } from '../public/session.js';
import { commitAutomation } from '../public/automation-session.js';
import { createDefaultHome } from '../public/core/home.js';
import { backupReadiness } from '../public/wiki-access.js';
import { beginHomeDraft, changeHomeDraft, prepareHomeSave, settleHomeSave, homeDraftDirty } from '../public/wiki-home-drafts.js';

function project(x=0, label='A') { return {id:'PROJECT1',name:'Test',revision:0,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),documents:[{id:'doc1',name:'Diagram',mode:'graph',source:'',graph:{direction:'LR',nodes:[{id:'n1',label,x,y:0,width:180,height:72,shape:'rounded',color:'mint'}],edges:[],groups:[]}}]}; }
test('pending local move is replayed over a remote label edit without losing either',()=>{
 const base=project(0,'Remote title');
 const pending=[{opId:'p1',ops:[{kind:'nodes:move',docId:'doc1',positions:[{id:'n1',x:150,y:80}]}]}];
 const r=reconcilePending(base,pending,[]);
 assert.equal(r.project.documents[0].graph.nodes[0].label,'Remote title');
 assert.equal(r.project.documents[0].graph.nodes[0].x,150);
 assert.equal(base.documents[0].graph.nodes[0].x,0);
 assert.equal(r.pending.length,1);
});
test('committed operation ids remove pending state on reconnect instead of replaying stale changes',()=>{
 const base=project(240);
 const pending=[{opId:'p1',ops:[{kind:'nodes:move',docId:'doc1',positions:[{id:'n1',x:150,y:80}]}]}];
 const r=reconcilePending(base,pending,['p1']);
 assert.equal(r.project.documents[0].graph.nodes[0].x,240);
 assert.equal(r.pending.length,0);
});
test('a rejected batch is surfaced without corrupting the authoritative project',()=>{
 const base=project();
 const pending=[{opId:'p_bad',ops:[{kind:'nonsense',docId:'doc1'}]}];
 const r=reconcilePending(base,pending,[]);
 assert.equal(r.errors.length,1);
 assert.equal(r.pending.length,0);
 assert.equal(r.project.documents[0].graph.nodes[0].x,0);
});

test('whole-document replacement cannot resurrect a peer deletion when a preceding pending op is dropped',async()=>{
 const {replacementGuards}=await import('../public/session.js');
 const original=project();original.documents[0].graph.nodes.push({...original.documents[0].graph.nodes[0],id:'n2',x:220});
 const edge={id:'e1',source:'n1',target:'n2',label:'',direction:'forward',style:'solid'};
 const beforeReplace=structuredClone(original);beforeReplace.documents[0].graph.edges.push(edge);
 const replacement=structuredClone(beforeReplace.documents[0].graph);replacement.nodes[0].label='Source edit';
 const ops=[{kind:'graph:replace',docId:'doc1',graph:replacement}];
 const pending=[{opId:'edge',ops:[{kind:'edge:add',docId:'doc1',edge}],baseRevision:0},{opId:'replace',ops,baseRevision:1,guards:replacementGuards(beforeReplace,ops)}];
 const remote=project();remote.revision=1;
 const r=reconcilePending(remote,pending,[]);
 assert.equal(r.project.documents[0].graph.nodes.length,1);
 assert.equal(r.project.documents[0].graph.nodes[0].label,'A');
 assert.equal(r.pending.length,0);
 assert.equal(r.errors.length,2);
});

test('a guarded source replacement remains valid after its own predecessor is acknowledged',async()=>{
 const {replacementGuards}=await import('../public/session.js');
 const base=project(150);base.revision=1;
 const next=structuredClone(base.documents[0].graph);next.nodes[0].label='Source edit';
 const ops=[{kind:'graph:replace',docId:'doc1',graph:next}];
 const pending=[{opId:'move',ops:[{kind:'nodes:move',docId:'doc1',positions:[{id:'n1',x:150,y:0}]}]}, {opId:'source',ops,guards:replacementGuards(base,ops)}];
 const r=reconcilePending(base,pending,['move']);
 assert.equal(r.pending.length,1);assert.equal(r.errors.length,0);assert.equal(r.project.documents[0].graph.nodes[0].label,'Source edit');
});

test('source draft is preserved after rejection and cleared only for its matching acknowledgement',async()=>{
 const {settleSourceDrafts}=await import('../public/drafts.js');
 const original={doc1:{text:'flowchart LR\n A-->B',base:'v1',pending:true}};
 const context={kind:'source-draft',docId:'doc1',draft:original.doc1};
 const failed=settleSourceDrafts(original,{context,status:'rejected'},'v2');
 assert.equal(failed.doc1.text,original.doc1.text);assert.equal(failed.doc1.pending,false);
 assert.deepEqual(settleSourceDrafts(original,{context,status:'ack'},'v2'),{});
 const newer={doc1:{text:'flowchart LR\n A-->C',base:'v1',pending:true}};
 const acknowledged=settleSourceDrafts(newer,{context,status:'ack'},'v2');
 assert.equal(acknowledged.doc1.text,newer.doc1.text);assert.equal(acknowledged.doc1.base,'v2');
});

test('legacy pending full replacements without a document guard are rejected conservatively',()=>{
 const base=project();
 const r=reconcilePending(base,[{opId:'old',ops:[{kind:'graph:replace',docId:'doc1',graph:base.documents[0].graph}]}],[]);
 assert.equal(r.pending.length,0);assert.equal(r.errors.length,1);
});
test('restoring a shared room blocks mutations until its first authenticated snapshot',async()=>{
 const {ProjectSession}=await import('../public/session.js');const s=new ProjectSession();s.project=project();s.authoritative=project();s.room={projectId:'OTHER_ROOM'};s.ready=false;
 assert.equal(s.writable,false);
 assert.throws(()=>s.commit([{kind:'node:update',docId:'doc1',id:'n1',patch:{label:'Should not be queued'}}]),/等待/);
 assert.equal(s.pending.length,0);assert.equal(s.project.documents[0].graph.nodes[0].label,'A');
});

test('reader session prevents optimistic edits and queued mutations',async()=>{
 const {ProjectSession}=await import('../public/session.js');const s=new ProjectSession();s.project=project();s.authoritative=project();s.room={projectId:'PROJECT1',role:'reader'};s.ready=true;
 assert.equal(s.writable,false);
 assert.throws(()=>s.commit([{kind:'node:update',docId:'doc1',id:'n1',patch:{label:'Forbidden'}}]),/只读/);
 assert.equal(s.project.documents[0].graph.nodes[0].label,'A');assert.equal(s.pending.length,0);
});

function memoryStorage() {
 const values=new Map();
 return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};
}
function browserGlobals(t,values) {
 const previous=new Map(Object.keys(values).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
 for(const [key,value] of Object.entries(values))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
 t.after(()=>{for(const [key,descriptor] of previous){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}});
}
function wikiProject() {
 const value=project();
 value.pages=[{id:'guide',title:'Project handbook',createdAt:value.createdAt,updatedAt:value.updatedAt,
  blocks:[{id:'intro',type:'markdown',content:'Preserve this knowledge page'}]}];
 return value;
}

test('local page edits record the saved local nickname and keep it through persistence',t=>{
 const local=memoryStorage();local.setItem('linkweave:wiki-nickname',JSON.stringify('本机伙伴'));
 browserGlobals(t,{localStorage:local});
 const session=new ProjectSession();session.loadLocal(wikiProject());
 session.commit([{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'署名后的内容'}}]);
 assert.equal(session.project.pages[0].updatedBy,'本机伙伴');
 assert.equal(JSON.parse(local.getItem('linkweave:local:v1')).pages[0].updatedBy,'本机伙伴');
 const originalDate=session.project.pages[0].updatedAt;
 local.setItem('linkweave:wiki-nickname',JSON.stringify('另一昵称'));
 session.commit([{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'署名后的内容'}}]);
 assert.equal(session.project.pages[0].updatedBy,'本机伙伴');assert.equal(session.project.pages[0].updatedAt,originalDate);
});

test('stale queued home layouts keep recovery context and preserve a collaborators new layout',()=>{
 const base=wikiProject();base.home=createDefaultHome();
 const wanted=structuredClone(base.home);wanted.title='我的草稿';
 const remote=structuredClone(base);remote.home.title='同伴已保存';
 const context={kind:'home-draft',draft:wanted};
 const result=reconcilePending(remote,[{opId:'home_draft',ops:[{kind:'home:replace',home:wanted,expected:base.home}],context}],[]);
 assert.equal(result.pending.length,0);assert.equal(result.errors.length,1);
 assert.deepEqual(result.errors[0].context,context);assert.equal(result.project.home.title,'同伴已保存');
});

test('first local initialization persists wiki pages before a first graph edit',t=>{
 const local=memoryStorage();browserGlobals(t,{localStorage:local});
 const wiki=new ProjectSession();wiki.loadLocal(wikiProject());
 assert.equal(JSON.parse(local.getItem('linkweave:local:v1'))?.pages[0].blocks[0].content,'Preserve this knowledge page');
 const graph=new ProjectSession();graph.loadLocal(project());
 graph.commit([{kind:'node:update',docId:'doc1',id:'n1',patch:{label:'Edited in graph workspace'}}]);
 const returned=new ProjectSession();returned.loadLocal(wikiProject());
 assert.equal(returned.project.pages.length,1);
 assert.equal(returned.project.pages[0].blocks[0].content,'Preserve this knowledge page');
 assert.equal(returned.project.documents[0].graph.nodes[0].label,'Edited in graph workspace');
});

test('failed initial local persistence is reported as unsaved until a successful write',t=>{
 const local=memoryStorage(),write=local.setItem,statuses=[],notices=[];
 local.setItem=()=>{throw new DOMException('Storage is full','QuotaExceededError');};
 browserGlobals(t,{localStorage:local});
 const session=new ProjectSession({onStatus:status=>statuses.push(status),onNotice:(message,type)=>notices.push({message,type})});
 session.loadLocal(wikiProject());
 assert.equal(session.status,'local-unsaved');
 assert.ok(!statuses.includes('local'),'an unwritten fallback must not emit a saved status');
 assert.equal(session.project.pages[0].blocks[0].content,'Preserve this knowledge page');
 assert.equal(local.getItem('linkweave:local:v1'),null);
 assert.ok(notices.some(notice=>notice.type==='error'&&/存储|保存|备份/.test(notice.message)));
 local.setItem=write;
 session.commit([{kind:'node:update',docId:'doc1',id:'n1',patch:{label:'Storage recovered'}}]);
 assert.equal(session.status,'local');
 assert.equal(JSON.parse(local.getItem('linkweave:local:v1')).documents[0].graph.nodes[0].label,'Storage recovered');
});

test('local resume reloads changes made in the other workspace before accepting more edits',t=>{
 const local=memoryStorage(),changes=[];browserGlobals(t,{localStorage:local});
 const cached=new ProjectSession({onChange:(_project,meta)=>changes.push(meta.origin)});cached.loadLocal(wikiProject());cached.disconnect();
 const other=new ProjectSession();other.loadLocal(project());
 other.commit([{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'New content saved while away'}}]);
 cached.resume();
 assert.equal(cached.project.pages[0].blocks[0].content,'New content saved while away');
 assert.equal(changes.at(-1),'snapshot','local refresh must invalidate graph undo history like any authoritative snapshot');
 cached.commit([{kind:'node:update',docId:'doc1',id:'n1',patch:{label:'Next graph edit'}}]);
 const saved=JSON.parse(local.getItem('linkweave:local:v1'));
 assert.equal(saved.pages[0].blocks[0].content,'New content saved while away');
 assert.equal(saved.documents[0].graph.nodes[0].label,'Next graph edit');
});

test('local resume retains unsaved memory instead of replacing it with an older stored project',t=>{
 const local=memoryStorage();browserGlobals(t,{localStorage:local});
 const session=new ProjectSession();session.loadLocal(wikiProject());
 local.setItem=()=>{throw new DOMException('Storage is full','QuotaExceededError');};
 session.commit([{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'Only surviving unsaved text'}}]);
 assert.equal(session.status,'local-unsaved');
 session.disconnect();session.resume();
 assert.equal(session.project.pages[0].blocks[0].content,'Only surviving unsaved text');
 assert.equal(session.status,'local-unsaved');
 assert.equal(JSON.parse(local.getItem('linkweave:local:v1')).pages[0].blocks[0].content,'Preserve this knowledge page');
});

// The transport boundary is controlled so the cached-page/snapshot order is deterministic.
// Session queue persistence, rebasing, permissions and outcome handling remain real.
class ControlledSocket {
 static CONNECTING=0;static OPEN=1;static CLOSED=3;
 constructor(url){this.url=url;this.readyState=ControlledSocket.CONNECTING;this.messages=[];}
 send(value){this.messages.push(JSON.parse(value));}
 close(){this.readyState=ControlledSocket.CLOSED;this.onclose?.({code:1000});}
 connect(){this.readyState=ControlledSocket.OPEN;this.onopen?.();}
 receive(message){this.onmessage?.({data:JSON.stringify(message)});}
}
function sharedSession(t,role='editor') {
 const local=memoryStorage(),tab=memoryStorage(),outcomes=[];
 browserGlobals(t,{localStorage:local,sessionStorage:tab,location:new URL('http://localhost:3210'),WebSocket:ControlledSocket});
 const session=new ProjectSession({onOutcome:outcome=>outcomes.push(outcome)});
 const personal=wikiProject();personal.id='local';personal.pages[0].blocks[0].content='Personal workspace content';
 session.loadLocal(personal);
 session.enter({project:wikiProject(),token:'t'.repeat(43),clientId:'c_test',nickname:'Tester',role});
 session.socket.connect();
 const snapshot=(target,value,recentOpIds=[])=>target.socket.receive({type:'snapshot',project:value,clientId:'c_test',role,peers:[],recentOpIds,
  authProvider:target.room.authProvider,wpsIdentity:target.room.wpsIdentity});
 snapshot(session,session.project);
 t.after(()=>session.disconnect());
 return {session,local,tab,outcomes,snapshot};
}

test('contact reminder metadata retries with the saved operation and receipts return only to its initiator',async t=>{
 const {session, snapshot, outcomes}=sharedSession(t);
 session.room.authProvider='wps';
 session.room.wpsIdentity={appId:'test-app',companyId:'test-org',userId:'test-user',name:'Tester'};
 const ops=[{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'Saved with reminders'}}];
 const contactReminders=[{sourceId:'page:guide:table',tableId:'grid',recordId:'row',fieldId:'owners',recipientIds:['wps:contact']}];
 const saved=commitAutomation({session,ops,contactReminders,timeoutMs:1000});
 const first=session.socket.messages.at(-1);
 assert.deepEqual(first.contactReminders,contactReminders);
 session.disconnect();session.openSocket();session.socket.connect();snapshot(session,session.authoritative);
 const retried=session.socket.messages.at(-1);
 assert.equal(retried.opId,first.opId);
 assert.deepEqual(retried.contactReminders,contactReminders);
 const receipt={batchId:'contact_batch',count:1,cancelUntil:Date.now()+10000};
 session.socket.receive({type:'update',project:session.authoritative,opId:first.opId,clientId:'peer',contactReminder:receipt});
 assert.equal(outcomes.length,0);
 session.socket.receive({type:'update',project:session.project,opId:first.opId,clientId:session.room.clientId,contactReminder:receipt});
 assert.deepEqual((await saved).contactReminder,receipt);
 assert.deepEqual(outcomes[0].contactReminder,receipt);
});

test('contact reminder metadata is suppressed when the queued WPS identity changes',t=>{
 const {session,snapshot}=sharedSession(t);
 session.room.authProvider='wps';
 session.room.wpsIdentity={appId:'test-app',companyId:'test-org',userId:'first',name:'Tester'};
 session.disconnect();
 session.commit([{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'Saved text'}}],{
  contactReminders:[{sourceId:'page:guide:table',tableId:'grid',recordId:'row',fieldId:'owners',recipientIds:['wps:contact']}],
 });
 session.room.wpsIdentity.userId='second';
 session.openSocket();session.socket.connect();snapshot(session,session.authoritative);
 assert.equal(session.socket.messages.at(-1).type,'op');
 assert.equal(session.socket.messages.at(-1).contactReminders,undefined);
});

for(const {scope,allowed} of [
 {scope:'original WPS initiator',allowed:true},
 {scope:'changed WPS account',allowed:false},
 {scope:'different client snapshot',allowed:false},
]) test(`reconnecting the ${scope} resolves a lost contact receipt at most once`,async t=>{
 const {session,outcomes}=sharedSession(t);
 session.room.authProvider='wps';
 session.room.wpsIdentity={appId:'test-app',companyId:'test-org',userId:'first',name:'Tester'};
 const ops=[{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'Saved before disconnect'}}];
 const contactReminders=[{sourceId:'page:guide:table',tableId:'grid',recordId:'row',fieldId:'owners',recipientIds:['wps:contact']}];
 const pending=await commitAutomation({session,ops,contactReminders,timeoutMs:5});
 assert.equal(pending.status,'pending');
 const opId=pending.requestId, saved=structuredClone(session.project);
 assert.equal(session.socket.messages.at(-1).opId,opId);
 session.disconnect();
 if(scope==='changed WPS account')session.room.wpsIdentity.userId='second';
 session.openSocket();session.socket.connect();
 const receipt={batchId:'contact_batch',count:1,cancelUntil:Date.now()+5000};
 const snapshot={type:'snapshot',project:saved,authProvider:'wps',wpsIdentity:session.room.wpsIdentity,clientId:scope==='different client snapshot'?'other-client':session.room.clientId,
  role:'editor',recentOpIds:[opId],contactReminderReceipts:[{opId:'other-op',...receipt,batchId:'other-batch'},{opId,...receipt}]};
 session.socket.receive(snapshot);
 assert.equal(session.pending.length,0);
 assert.deepEqual(session.socket.messages.map(message=>message.type),['hello']);
 assert.equal(outcomes.length,1);
 assert.deepEqual(outcomes[0].contactReminder,allowed?receipt:undefined);
 session.socket.receive(snapshot);
 assert.equal(outcomes.length,1);
});

for (const rejection of [
 {code:'CONFLICT',remoteTitle:'伙伴已保存的首页',readiness:'home-conflict'},
 {code:'STORAGE_ERROR',remoteTitle:'',readiness:'home-unsaved'},
]) test(`download waiting on a home save stops after ${rejection.code} even when the real session queue becomes synced`,t=>{
 const {session}=sharedSession(t),baseHome=createDefaultHome();
 let draft=beginHomeDraft(session.project.id,baseHome);
 draft=changeHomeDraft(draft,{...draft.value,title:'正在等待备份的首页'});
 const save=prepareHomeSave(draft);draft=save.draft;
 session.callbacks.onOutcome=outcome=>{draft=settleHomeSave(draft,outcome);};
 session.commit([save.operation],save.context);
 const opId=session.pending[0].opId;
 assert.equal(backupReadiness(session,{},draft),'waiting');
 const server=structuredClone(session.authoritative);server.home={...baseHome,title:rejection.remoteTitle};server.revision=1;
 session.socket.receive({type:'error',opId,code:rejection.code,message:'首页修改未保存',project:server});
 assert.equal(session.status,'synced');assert.equal(session.pending.length,0);assert.equal(session.inflight,null);
 assert.equal(draft.pending,null);assert.equal(homeDraftDirty(draft),true);
 assert.equal(draft.value.title,'正在等待备份的首页');assert.equal(session.project.home.title,rejection.remoteTitle);
 assert.equal(backupReadiness(session,{},draft),rejection.readiness);
});

test('download waiting on a home save becomes ready only after its matching acknowledgement settles the draft',t=>{
 const {session}=sharedSession(t);
 let draft=beginHomeDraft(session.project.id,createDefaultHome());
 draft=changeHomeDraft(draft,{...draft.value,title:'确认保存的首页'});
 const save=prepareHomeSave(draft);draft=save.draft;
 session.callbacks.onOutcome=outcome=>{draft=settleHomeSave(draft,outcome);};
 session.commit([save.operation],save.context);
 assert.equal(backupReadiness(session,{},draft),'waiting');
 const opId=session.pending[0].opId,saved=structuredClone(session.project);saved.revision=1;
 session.socket.receive({type:'update',opId,clientId:session.room.clientId,project:saved,recentOpIds:[opId]});
 assert.equal(draft,null);assert.equal(session.pending.length,0);assert.equal(session.status,'synced');
 assert.equal(session.project.home.title,'确认保存的首页');assert.equal(backupReadiness(session,{},draft),'ready');
});

test('optimistic and rebased page edits use the authenticated room nickname',t=>{
 const {session,snapshot}=sharedSession(t);
 session.commit([{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'待保存内容'},actor:'伪造名字'}]);
 assert.equal(session.project.pages[0].updatedBy,'Tester');
 const remote=structuredClone(session.authoritative);remote.pages[0].title='同伴标题';remote.pages[0].updatedBy='同伴';remote.revision=1;
 snapshot(session,remote);
 assert.equal(session.project.pages[0].title,'同伴标题');assert.equal(session.project.pages[0].updatedBy,'Tester');
});

test('shared resume reconnects once and rebases retained queued edits after authentication',t=>{
 const {session,snapshot,outcomes}=sharedSession(t);
 const room=session.room,base=structuredClone(session.authoritative),oldSocket=session.socket;
 session.commit([{kind:'nodes:move',docId:'doc1',positions:[{id:'n1',x:150,y:80}]}]);
 const opId=session.pending[0].opId;
 session.disconnect();session.resume();
 assert.equal(session.room,room);assert.equal(session.pending[0].opId,opId);
 assert.equal(session.ready,false);assert.equal(session.writable,false);
 assert.throws(()=>session.commit([{kind:'node:update',docId:'doc1',id:'n1',patch:{label:'Too soon'}}]),/等待/);
 const socket=session.socket;session.resume();assert.equal(session.socket,socket,'resuming an active handshake must not replace its connection');
 socket.connect();assert.equal(socket.messages[0].type,'hello');assert.equal(socket.messages[0].clientId,'c_test');
 const remote=structuredClone(base);remote.revision=1;remote.documents[0].graph.nodes[0].label='Peer changed this while away';
 snapshot(session,remote);
 assert.equal(session.project.documents[0].graph.nodes[0].label,'Peer changed this while away');
 assert.equal(session.project.documents[0].graph.nodes[0].x,150);
 assert.deepEqual(socket.messages.filter(message=>message.type==='op').map(message=>message.opId),[opId]);
 oldSocket.receive({type:'snapshot',project:base,role:'editor',peers:[],recentOpIds:[]});
 assert.equal(session.project.documents[0].graph.nodes[0].label,'Peer changed this while away','callbacks from the abandoned socket must stay inert');
 const saved=structuredClone(session.project);saved.revision=2;
 socket.receive({type:'update',opId,clientId:'c_test',project:saved,recentOpIds:[opId]});
 assert.equal(session.pending.length,0);assert.equal(session.status,'synced');
 assert.deepEqual(outcomes.map(outcome=>outcome.status),['ack']);
});

test('shared resume uses the latest same-client queue written by the graph workspace',t=>{
 const {session,snapshot}=sharedSession(t);
 session.commit([{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'Acknowledged while away'}}]);
 const oldId=session.pending[0].opId,acknowledged=structuredClone(session.project);acknowledged.revision=1;
 session.disconnect();
 const graph=new ProjectSession();t.after(()=>graph.disconnect());assert.equal(graph.restore(),true);
 graph.socket.connect();snapshot(graph,acknowledged,[oldId]);
 graph.commit([{kind:'nodes:move',docId:'doc1',positions:[{id:'n1',x:275,y:90}]}]);
 const graphId=graph.pending[0].opId;graph.disconnect();
 session.resume();
 assert.deepEqual(session.pending.map(item=>item.opId),[graphId],'a cached queue must neither erase a newer operation nor resurrect an acknowledged one');
 session.socket.connect();snapshot(session,acknowledged,[oldId]);
 assert.equal(session.project.pages[0].blocks[0].content,'Acknowledged while away');
 assert.equal(session.project.documents[0].graph.nodes[0].x,275);
 assert.deepEqual(session.socket.messages.filter(message=>message.type==='op').map(message=>message.opId),[graphId]);
});

test('shared resume preserves an unpersisted edit alongside the newer durable queue',t=>{
 const {session,local,snapshot}=sharedSession(t),write=local.setItem,base=structuredClone(session.authoritative);
 local.setItem=(key,value)=>{if(key===session.pendingKey)throw new DOMException('Storage is full','QuotaExceededError');return write(key,value);};
 session.commit([{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'Unsaved queue text'}}]);
 const memoryId=session.pending[0].opId;session.disconnect();local.setItem=write;
 const graph=new ProjectSession();t.after(()=>graph.disconnect());assert.equal(graph.restore(),true);
 graph.socket.connect();snapshot(graph,base);
 graph.commit([{kind:'nodes:move',docId:'doc1',positions:[{id:'n1',x:310,y:40}]}]);
 const graphId=graph.pending[0].opId;graph.disconnect();
 session.resume();session.socket.connect();snapshot(session,base);
 assert.deepEqual(new Set(session.pending.map(item=>item.opId)),new Set([memoryId,graphId]));
 assert.equal(session.project.pages[0].blocks[0].content,'Unsaved queue text');
 assert.equal(session.project.documents[0].graph.nodes[0].x,310);
 assert.equal(JSON.parse(local.getItem(session.pendingKey)).length,2);
});

test('shared resume preserves reader authorization and does not reopen an expired session',t=>{
 const {session,snapshot}=sharedSession(t,'reader'),room=session.room;
 session.disconnect();session.resume();
 assert.equal(session.room,room);assert.equal(session.role,'reader');assert.equal(session.writable,false);
 session.socket.connect();snapshot(session,session.authoritative);
 assert.equal(session.writable,false);
 assert.throws(()=>session.commit([{kind:'node:update',docId:'doc1',id:'n1',patch:{label:'Forbidden'}}]),/只读/);
 session.blocked=true;session.setStatus('expired');session.disconnect();session.resume();
 assert.equal(session.socket,null);assert.equal(session.status,'expired');assert.equal(session.room,room);
});

test('resume follows a project switch while keeping the previous project queue isolated',t=>{
 const {session,local}=sharedSession(t);
 session.sendPresence({docId:'doc1',pageId:'guide',blockId:'intro',cursor:null,selection:[]});
 session.commit([{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'Project A pending text'}}]);
 const oldKey=session.pendingKey,oldId=session.pending[0].opId;session.disconnect();
 const projectB=wikiProject();projectB.id='PROJECT2';projectB.pages[0].blocks[0].content='Project B own text';
 const graph=new ProjectSession();t.after(()=>graph.disconnect());
 graph.enter({project:projectB,token:'b'.repeat(43),clientId:'c_b',nickname:'B editor',role:'editor'});
 graph.socket.connect();graph.socket.receive({type:'snapshot',project:projectB,clientId:'c_b',role:'editor',peers:[],recentOpIds:[]});
 graph.commit([{kind:'nodes:move',docId:'doc1',positions:[{id:'n1',x:500,y:70}]}]);
 const newId=graph.pending[0].opId;graph.disconnect();
 session.resume();
 assert.equal(session.room.projectId,'PROJECT2');assert.equal(session.room.clientId,'c_b');
 assert.equal(session.presence,null,'presence from A must not be submitted to B');
 assert.equal(session.writable,false);assert.deepEqual(session.pending.map(item=>item.opId),[newId]);
 session.socket.connect();assert.equal(session.socket.messages[0].projectId,'PROJECT2');
 session.socket.receive({type:'snapshot',project:projectB,clientId:'c_b',role:'editor',peers:[],recentOpIds:[]});
 assert.equal(session.project.pages[0].blocks[0].content,'Project B own text');
 assert.equal(session.project.documents[0].graph.nodes[0].x,500);
 assert.deepEqual(JSON.parse(local.getItem(oldKey)).map(item=>item.opId),[oldId]);
 assert.equal(JSON.parse(local.getItem('linkweave:recoveries')).PROJECT1.project.pages[0].blocks[0].content,'Project A pending text');
});

test('resume follows leaving a shared workspace without copying shared content into local storage',t=>{
 const {session,local,snapshot}=sharedSession(t);
 session.commit([{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'Shared A pending content'}}]);
 const oldKey=session.pendingKey,oldId=session.pending[0].opId,serverProject=structuredClone(session.authoritative);session.disconnect();
 const graph=new ProjectSession();t.after(()=>graph.disconnect());graph.restore();graph.socket.connect();snapshot(graph,serverProject);
 graph.leave();graph.loadLocal(project());
 graph.commit([{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'Latest personal content'}}]);
 session.resume();
 assert.equal(session.room,null);assert.equal(session.socket,null);assert.equal(session.project.id,'local');
 assert.equal(session.project.pages[0].blocks[0].content,'Latest personal content');assert.equal(session.pending.length,0);
 assert.equal(JSON.parse(local.getItem('linkweave:local:v1')).pages[0].blocks[0].content,'Latest personal content');
 assert.deepEqual(JSON.parse(local.getItem(oldKey)).map(item=>item.opId),[oldId]);
 assert.equal(JSON.parse(local.getItem('linkweave:recoveries')).PROJECT1.project.pages[0].blocks[0].content,'Shared A pending content');
});

test('a cached local workspace adopts a shared session joined in the other workspace',t=>{
 const {local}=sharedSession(t),cached=new ProjectSession();t.after(()=>cached.disconnect());
 cached.loadLocal(project());cached.disconnect();
 const projectB=wikiProject();projectB.id='PROJECT2';projectB.pages[0].blocks[0].content='Project B latest content';
 const graph=new ProjectSession();t.after(()=>graph.disconnect());
 graph.enter({project:projectB,token:'b'.repeat(43),clientId:'c_b',nickname:'B editor',role:'editor'});graph.disconnect();
 cached.resume();assert.equal(cached.room.projectId,'PROJECT2');assert.equal(cached.writable,false);
 cached.socket.connect();cached.socket.receive({type:'snapshot',project:projectB,clientId:'c_b',role:'editor',peers:[],recentOpIds:[]});
 assert.equal(cached.project.id,'PROJECT2');assert.equal(cached.project.pages[0].blocks[0].content,'Project B latest content');
 assert.equal(JSON.parse(local.getItem('linkweave:local:v1')).id,'local');
});

test('resume adopts fresh reader credentials for the same project without replaying the old editor queue',t=>{
 const {session,local}=sharedSession(t),serverProject=structuredClone(session.authoritative);
 session.commit([{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'Old editor pending content'}}]);
 const oldKey=session.pendingKey,oldId=session.pending[0].opId;session.disconnect();session.blocked=true;session.setStatus('expired');
 const reader=new ProjectSession();t.after(()=>reader.disconnect());
 reader.enter({project:serverProject,token:'r'.repeat(43),clientId:'c_reader',nickname:'Reader',role:'reader'});reader.disconnect();
 session.resume();
 assert.equal(session.room.clientId,'c_reader');assert.equal(session.role,'reader');assert.equal(session.blocked,false);
 assert.equal(session.pending.length,0);assert.equal(session.writable,false);
 session.socket.connect();session.socket.receive({type:'snapshot',project:serverProject,clientId:'c_reader',role:'reader',peers:[],recentOpIds:[]});
 assert.equal(session.project.pages[0].blocks[0].content,'Preserve this knowledge page');
 assert.equal(session.socket.messages.filter(message=>message.type==='op').length,0);
 assert.throws(()=>session.commit([{kind:'node:update',docId:'doc1',id:'n1',patch:{label:'Forbidden'}}]),/只读/);
 assert.deepEqual(JSON.parse(local.getItem(oldKey)).map(item=>item.opId),[oldId]);
});

test('returning to local after its stored snapshot disappears uses the cached local fallback, never shared data',t=>{
 const {session,local,tab}=sharedSession(t);
 session.commit([{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'Must stay in shared A'}}]);
 const oldKey=session.pendingKey;session.disconnect();
 local.removeItem('linkweave:local:v1');tab.removeItem('linkweave:session');
 session.resume();
 assert.equal(session.project.id,'local');
 assert.equal(session.project.pages[0].blocks[0].content,'Personal workspace content');
 assert.equal(JSON.parse(local.getItem('linkweave:local:v1')).pages[0].blocks[0].content,'Personal workspace content');
 assert.equal(JSON.parse(local.getItem(oldKey))[0].ops[0].patch.content,'Must stay in shared A');
});

test('a workspace switch retains unpersisted old-project operations until storage can preserve their queue',t=>{
 const {session,local,tab}=sharedSession(t),write=local.setItem,oldKey=session.pendingKey;
 local.setItem=(key,value)=>{if(key===oldKey)throw new DOMException('Storage is full','QuotaExceededError');return write(key,value);};
 session.commit([{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'Only in A memory'}}]);
 const oldId=session.pending[0].opId;session.disconnect();
 tab.setItem('linkweave:session',JSON.stringify({projectId:'PROJECT2',token:'b'.repeat(43),clientId:'c_b',nickname:'B editor',role:'editor'}));
 session.resume();
 assert.equal(session.socket,null,'failed preservation must not reconnect the superseded A session');
 assert.equal(session.writable,false);assert.equal(session.pending[0].opId,oldId);
 assert.equal(session.project.pages[0].blocks[0].content,'Only in A memory');
 local.setItem=write;session.resume();
 assert.equal(session.room.projectId,'PROJECT2');assert.equal(session.pending.length,0);
 assert.deepEqual(JSON.parse(local.getItem(oldKey)).map(item=>item.opId),[oldId]);
 assert.equal(JSON.parse(local.getItem('linkweave:recoveries')).PROJECT1.project.pages[0].blocks[0].content,'Only in A memory');
});

test('a stale pre-upgrade editor keeps unconfirmed edits for export under the old client only',async t=>{
 const {session,local}=sharedSession(t);
 session.commit([{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'旧版未确认文字'}}]);
 const oldKey=session.pendingKey,oldOp=session.pending[0].opId;
 session.disconnect();
 let offered;
 const page=new ProjectSession({onRejoin:room=>{offered=room.projectId;}});
 t.after(()=>page.disconnect());
 assert.equal(page.restore(),true);
 browserGlobals(t,{fetch:async(url,opts)=>{
   assert.equal(url,'/api/projects/PROJECT1/access');
   assert.equal(opts.headers.Authorization,undefined);
   return Response.json({access:{mode:'protected'}});
 }});
 page.socket.connect();page.socket.receive({type:'error',code:'AUTH_REQUIRED'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(page.status,'expired');
 assert.equal(offered,'PROJECT1');
 assert.equal(page.pending.length,0);
 assert.equal(JSON.parse(local.getItem(oldKey))[0].opId,oldOp);
 page.enter({project:wikiProject(),clientId:'c_other',nickname:'Tester',role:'editor',token:'new'});
 page.socket.connect();
 page.socket.receive({type:'snapshot',role:'editor',clientId:'c_other',project:wikiProject()});
 assert.equal(page.socket.messages.some(m=>m.type==='op'),false);
 page.commit([{kind:'project:rename',name:'新修改'}]);
 const [entry]=page.priorEdits();
 assert.equal(entry.pending[0].opId,oldOp);
 assert.equal(entry.project.pages[0].blocks[0].content,'旧版未确认文字');
 assert.equal(entry.clientId,'c_test');
 assert.equal(JSON.stringify(entry).includes('t'.repeat(43)),false);
});

test('a superseded connection does not compete for the new tab’s session',async t=>{
 const {session}=sharedSession(t);
 session.room.resumeTicket='proof';
 let attempts=0;
 session.request=async()=>{attempts++;};
 session.callbacks.onRejoin=()=>{attempts++;};
 session.socket.receive({type:'error',code:'AUTH_REPLACED'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(session.status,'expired');assert.equal(session.blocked,true);
 assert.equal(attempts,0);assert.equal(session.resume(),false);
});

test('a late renewal cannot replace a different open project or its tab credentials',async t=>{
 const {session,tab}=sharedSession(t);
 session.disconnect();session.room.resumeTicket='proof';
 const response=Promise.withResolvers();
 session.request=()=>response.promise;
 session.openSocket();session.socket.connect();
 session.socket.receive({type:'error',code:'AUTH_REQUIRED'});
 const other={project:{...wikiProject(),id:'PROJECT2'},clientId:'c_other',nickname:'Tester',role:'reader',token:'other'};
 session.enter(other);
 response.resolve({token:'renewed',clientId:'c_test',nickname:'Tester',role:'editor',resumeTicket:'renewed-proof'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(session.room.projectId,'PROJECT2');assert.equal(session.room.token,'other');
 assert.equal(JSON.parse(tab.getItem('linkweave:session')).token,'other');
 assert.equal(session.writable,false);
});

test('expired revision history rejects only the stale operation and continues receiving and sending edits',t=>{
 const {session,outcomes}=sharedSession(t);
 const ws=session.socket;
 session.commit([{kind:'project:rename',name:'过期待处理修改'}]);
 const opId=ws.messages.at(-1).opId;
 ws.receive({type:'error',code:'HISTORY_EXPIRED',message:'此修改对应的历史过旧，凭据已过期',opId});
 assert.equal(session.blocked,false);
 assert.equal(session.status,'synced');
 assert.equal(outcomes.at(-1).status,'rejected');
 assert.equal(session.pending.length,0);
 const latest={...session.authoritative,name:'伙伴的修改',revision:session.authoritative.revision+1};
 ws.receive({type:'update',project:latest,clientId:'another'});
 assert.equal(session.project.name,latest.name);
 session.commit([{kind:'project:rename',name:'继续编辑'}]);
 assert.equal(ws.messages.at(-1).baseRevision,latest.revision);
 assert.notEqual(ws.messages.at(-1).opId,opId);
});

test('server capabilities distinguish an older flow editor from a server that accepts positions and AI rules',async()=>{
 const {serverCapabilities,incompatibleWrite}=await import('../public/core/project-capabilities.js');
 const old=serverCapabilities({version:'1.25.0'});
 const flowOnly=serverCapabilities({version:'1.26.19'});
 const pdf=serverCapabilities({version:'1.27.0'});
 const current=serverCapabilities({version:'1.28.0',features:['flow','flowPositions','pdf','aiRules']});
 const add=[{kind:'block:add',block:{type:'pdf'}}];
 const update=options=>[{kind:'resource:update',patch:{smartTable:{tables:[{views:[{type:'flow',options}]}]}}}];
 assert.match(incompatibleWrite(old,update({})),/1\.25\.0.*流程图/);
 assert.equal(incompatibleWrite(flowOnly,update({})),undefined);
 assert.match(incompatibleWrite(flowOnly,add),/PDF/);
 assert.equal(incompatibleWrite(pdf,add),undefined);
 assert.match(incompatibleWrite(pdf,update({flowPositions:[]})),/节点位置/);
 assert.equal(incompatibleWrite(current,update({flowPositions:[]})),undefined);
 assert.match(incompatibleWrite(pdf,[{kind:'project:ai-rules'}]),/AI/);
 assert.match(incompatibleWrite(old,[{kind:'history:apply',changes:{home:{modules:[{block:add[0].block}]}}}]),/PDF/);
 assert.equal(incompatibleWrite(old,[{kind:'block:update',patch:{content:'smartTable flow, pdf'}}]),undefined);
 // A proxy returning an unknown or malformed health response is not proof of support.
 assert.match(incompatibleWrite(serverCapabilities({version:'invalid'}),add),/无法确认/);
});

test('after server rollback the pending PDF is recoverable and unrelated edits continue normally',async t=>{
 const {session,local,outcomes}=sharedSession(t);
 const {createBlock}=await import('../public/core/wiki.js');
 const notices=[];
 session.callbacks.onNotice=message=>notices.push(message);
 const saved=structuredClone(session.authoritative);
 session.disconnect();
 session.commit([{kind:'block:add',pageId:'guide',block:createBlock('pdf',{id:'pending_pdf'})}]);
 session.commit([{kind:'page:update',pageId:'guide',patch:{title:'可继续保存'}}]);
 const [pdf,ordinary]=session.pending;
 session.openSocket();session.socket.connect();
 assert.equal(session.socket.messages[0].requestProjectCapabilities,true);
 session.socket.receive({type:'snapshot',project:saved,clientId:'c_test',role:'editor',peers:[],recentOpIds:[],
  projectCapabilities:{version:'1.26.19',features:['flow']}});
 assert.deepEqual(session.socket.messages.filter(op=>op.type==='op').map(op=>op.opId),[ordinary.opId]);
 assert.deepEqual(JSON.parse(local.getItem(session.pendingKey)).map(op=>op.opId),[ordinary.opId]);
 const [copy]=session.priorEdits();
 assert.deepEqual(copy.pending.map(op=>op.opId),[pdf.opId]);
 assert.equal(copy.project.pages[0].blocks.some(block=>block.type==='pdf'),true);
 assert.equal(outcomes.find(result=>result.opId===pdf.opId).status,'rejected');
 assert.equal(session.project.pages[0].title,'可继续保存');
 assert.equal(session.project.pages[0].blocks.some(block=>block.type==='pdf'),false);
 assert.equal(notices.filter(message=>message.includes('PDF')).length,1);
 assert.throws(()=>session.commit(pdf.ops),/1\.26\.19.*PDF/);
});

test('a full browser recovery store never discards a queued incompatible write',async t=>{
 const {session,local}=sharedSession(t);
 const {createBlock}=await import('../public/core/wiki.js');
 session.disconnect();
 session.commit([{kind:'block:add',pageId:'guide',block:createBlock('pdf',{id:'pending_pdf'})}]);
 const [pending]=session.pending, set=local.setItem;
 local.setItem=(key,value)=>{if(key.includes('prior-edits:'))throw Error('full');set(key,value);};
 session.openSocket();session.socket.connect();
 session.socket.receive({type:'snapshot',project:session.authoritative,clientId:'c_test',role:'editor',peers:[],recentOpIds:[],
  projectCapabilities:{version:'1.26.19',features:['flow']}});
 assert.equal(session.socket.messages.some(op=>op.type==='op'),false);
 assert.equal(session.pending[0].opId,pending.opId);
 assert.equal(JSON.parse(local.getItem(session.pendingKey))[0].opId,pending.opId);
 assert.equal(session.project.pages[0].blocks.some(block=>block.type==='pdf'),true);
});

test('AI-constrained writes retain their marker and full operation across reconnects',t=>{
 const {session,snapshot}=sharedSession(t);
 const before=structuredClone(session.authoritative);
 const ops=[{kind:'block:update',pageId:'guide',id:'intro',patch:{content:'自动整理'}}];
 session.liveBatch=true;
 session.commit(ops,{enforceAiRules:true,sharedText:true});
 const first=session.socket.messages.at(-1);
 assert.equal(first.enforceAiRules,true);
 assert.equal(first.liveEdit,undefined);
 assert.deepEqual(first.ops,ops);
 session.disconnect();session.openSocket();session.socket.connect();snapshot(session,before);
 const resent=session.socket.messages.at(-1);
 assert.equal(resent.opId,first.opId);
 assert.equal(resent.enforceAiRules,true);
 assert.deepEqual(resent.ops,ops);
});
