import test from 'node:test';
import assert from 'node:assert/strict';
import {createWikiAutomation} from '../public/wiki-automation.js';
import {ProjectSession} from '../public/session.js';
import {createDemoProject} from '../public/wiki-demo.js';

function fixture(){
 const values=new Map();globalThis.localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};globalThis.sessionStorage=globalThis.localStorage;
 const session=new ProjectSession();session.loadLocal(createDemoProject());
 const ui={route:'home',pageId:'',mode:'read'},drafts={},flags={busy:false,home:false};let closes=0;
 const handlers={
  'ui.navigate':args=>Object.assign(ui,args),
  'ui.drafts.get':()=>drafts,
  'ui.drafts.discard':()=>{for(const key of Object.keys(drafts))delete drafts[key];},
  'ui.home.cancel':()=>{flags.home=false;},
  'ui.dialog.close':()=>{flags.busy=false;closes++;},
  'ui.bookmarks.get':()=>[],
 };
 const bridge=createWikiAutomation({session,getUiState:()=>ui,getDrafts:()=>drafts,hasHomeDraft:()=>flags.home,isBusy:()=>flags.busy,handlers});
 return {session,bridge,ui,drafts,flags,get closes(){return closes;}};
}

test('wiki bridge publishes schemas and returns copied state without credentials',async()=>{
 const {bridge,session}=fixture();
 assert.equal(bridge.version,'1.0');assert.equal(bridge.surface,'wiki');
 assert.ok(bridge.list().some(a=>a.name==='page.create'));
 assert.equal(bridge.list().find(a=>a.name==='ui.history.undo').requiresRevision,true);
 assert.deepEqual(bridge.list().find(a=>a.name==='ui.navigate').parameters.required,['route']);
 const snapshot=await bridge.call('project.get');snapshot.name='changed';assert.notEqual(session.project.name,snapshot.name);
 session.room={projectId:'room',role:'reader',token:'PRIVATE_TOKEN'};
 assert.ok(!JSON.stringify(bridge.state()).includes('PRIVATE_TOKEN'));
});

test('wiki content actions require revision and acknowledge local persistence',async()=>{
 const {bridge,session}=fixture();
 await assert.rejects(bridge.call('project.rename',{name:'资料'}),e=>e.code==='REVISION_REQUIRED');
 const original=structuredClone(session.project),dry=await bridge.call('project.rename',{name:'资料'},{expectedRevision:0,dryRun:true});
 assert.equal(dry.dryRun,true);assert.deepEqual(session.project,original);
 const saved=await bridge.call('project.rename',{name:'资料'},{expectedRevision:0});
 assert.equal(saved.status,'saved');assert.equal(session.project.name,'资料');
 await assert.rejects(bridge.call('project.rename',{name:'旧版本'},{expectedRevision:-1}),e=>e.code==='STALE_REVISION');
});

test('wiki UI navigation preserves page and homepage drafts',async()=>{
 const {bridge,ui,drafts,flags}=fixture();drafts.a={value:'未保存'};
 await assert.rejects(bridge.call('ui.navigate',{route:'recent'}),e=>e.code==='DRAFTS_PRESENT');assert.equal(ui.route,'home');
 assert.equal((await bridge.call('ui.drafts.get')).a.value,'未保存');
 await bridge.call('ui.drafts.discard',{confirm:true});flags.home=true;
 await assert.rejects(bridge.call('ui.navigate',{route:'recent'}),e=>e.code==='DRAFTS_PRESENT');
 await bridge.call('ui.home.cancel',{confirm:true});await bridge.call('ui.navigate',{route:'recent'});assert.equal(ui.route,'recent');
});

test('wiki bridge blocks focus/upload/modal interference but can close the existing modal',async()=>{
 const f=fixture();f.flags.busy=true;
 await assert.rejects(f.bridge.call('ui.navigate',{route:'recent'}),e=>e.code==='EDITOR_BUSY');
 await assert.rejects(f.bridge.call('project.rename',{name:'覆盖'},{expectedRevision:0}),e=>e.code==='EDITOR_BUSY');
 assert.deepEqual(await f.bridge.call('ui.bookmarks.get'),[]);
 await f.bridge.call('ui.dialog.close');assert.equal(f.closes,1);
 f.session.pending.push({requestId:'inflight'});
 await assert.rejects(f.bridge.call('ui.navigate',{route:'recent'}),e=>e.code==='SYNC_PENDING');
});

test('wiki bridge rejects unknown actions and invalid arguments before side effects',async()=>{
 const {bridge,ui}=fixture();
 await assert.rejects(bridge.call('eval',{code:'bad'}),e=>e.code==='ACTION_NOT_FOUND');
 await assert.rejects(bridge.call('ui.navigate',{route:'recent',unknown:true}),e=>e.code==='INVALID_ARGUMENT');
 await assert.rejects(bridge.call('ui.drafts.discard',{}),e=>e.code==='INVALID_ARGUMENT');
 await assert.rejects(bridge.call('ui.navigate',{route:'recent'},{dryRun:'true'}),e=>e.code==='INVALID_ARGUMENT');
 assert.equal(ui.route,'home');
});


test('wiki homepage edits require branch arguments and reject unknown patch fields',async()=>{
 const {bridge,session,flags}=fixture();flags.home=true;
 const invalid=[
  {kind:'title'}, {kind:'add'}, {kind:'remove'}, {kind:'move',id:'module_one'},
  {kind:'module',id:'module_one'}, {kind:'block',id:'module_one'},
  {kind:'module',id:'module_one',patch:{titlle:'typo'}},
  {kind:'block',id:'module_one',patch:{contennt:'typo'}},
  {kind:'module',id:'module_one',patch:{limit:25}},
  {kind:'move',id:'module_one',toIndex:-1},
  {kind:'module',id:'invalid id',patch:{title:'bad id'}},
  {kind:'add',type:'graphs',blockType:'code'},
 ];
 for(const edit of invalid)await assert.rejects(bridge.call('ui.home.update',{edit},{expectedRevision:session.project.revision}),e=>e.code==='INVALID_ARGUMENT',JSON.stringify(edit));
 await assert.rejects(bridge.call('ui.home.update',{edit:{kind:'module',id:'module_one',patch:{title:'Valid',limit:24}}},{expectedRevision:session.project.revision}),e=>e.code==='ACTION_UNAVAILABLE');
});
