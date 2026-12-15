import test from 'node:test';
import assert from 'node:assert/strict';
import {createGraphResourceOpener} from '../public/graph-resource-access.js';
import {createDemoProject} from '../public/wiki-demo.js';
import {createPage} from '../public/core/wiki.js';
import {createDefaultHome,createHomeModule} from '../public/core/home.js';

const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
function fixture(){
 const project=createDemoProject();project.id='local_resources';project.documents[0].id='doc_target';
 project.pages=[createPage('资料页面',{id:'page_resources',blocks:[{id:'sheet_one',type:'spreadsheet'},{id:'plot_one',type:'plot'}]})];
 project.home=createDefaultHome();project.home.modules.push(createHomeModule('content',{id:'home_webgl',block:{id:'webgl_one',type:'webgl'}}));
 const session={project,workspace:{workspaceId:'workspace_one'},isShared:false,activeLocalProjectId:project.id,writable:true,pending:[],inflight:null,blocked:false,status:'local',async flushLocalWrites(){}};
 const graph={id:'graph:doc_target',kind:'graph',title:'图表',projectId:project.id,docId:'doc_target',pageId:'',blockId:'',homeModuleId:''};
 const page={id:'page:sheet_one',kind:'spreadsheet',title:'表格',projectId:project.id,docId:'',pageId:'page_resources',blockId:'sheet_one',homeModuleId:''};
 const home={id:'home:webgl_one',kind:'webgl',title:'WebGL',projectId:project.id,docId:'',pageId:'',blockId:'webgl_one',homeModuleId:'home_webgl'};
 const state={active:'doc_current',url:'https://wenshu.example/graph.html?local=local_resources&doc=doc_current',newTabs:[],drafts:{doc_current:{text:'unapplied source',base:'original'}},persisted:null,finished:0};
 const open=createGraphResourceOpener({getSession:()=>session,getOrigin:()=> 'https://wenshu.example',
  finishEditing:()=>{state.finished++;},persistDrafts:()=>{state.persisted=structuredClone(state.drafts);return true;},
  activateDocument:id=>{state.active=id;},navigate:url=>{state.url=url;},openWindow:url=>{state.newTabs.push(url);},
 });
 return {session,graph,page,home,state,open};
}

test('opening a graph resource waits for local saving and retains unapplied source drafts',async()=>{
 const h=fixture(),gate=deferred();h.session.flushLocalWrites=()=>gate.promise;
 const opening=h.open(h.graph);
 assert.equal(h.state.finished,1);assert.deepEqual(h.state.persisted,{doc_current:{text:'unapplied source',base:'original'}});
 assert.equal(h.state.active,'doc_current');
 gate.resolve();assert.equal(await opening,true);
 assert.equal(h.state.active,'doc_target');assert.deepEqual(h.state.drafts,h.state.persisted);
 assert.equal(h.state.newTabs.length,0);
});

for(const shared of [false,true])for(const kind of ['page','home'])test(`${shared?'server':'local'} ${kind} resource opens its standalone view without leaving its source`,async()=>{
 const h=fixture();h.session.isShared=shared;
 if(shared){h.session.room={projectId:'P_SERVER',token:'session-only',clientId:'client_one',role:'reader'};h.session.project.id='P_SERVER';h.session.activeLocalProjectId=null;h.session.writable=false;}
 const resource={...h[kind],projectId:h.session.project.id};
 assert.equal(await h.open(resource),true);
 const prefix=shared?'https://wenshu.example/?project=P_SERVER':'https://wenshu.example/?local=local_resources';
 assert.equal(h.state.url,kind==='page'?prefix+'#/resource/page%3Apage_resources%3Asheet_one':prefix+'#/resource/home%3Ahome_webgl%3Awebgl_one');
 assert.equal(h.state.active,'doc_current');
});

test('opening over another dialog creates its exact new tab synchronously and leaves current edits alone',async()=>{
 const h=fixture();h.session.pending=[{opId:'pending'}];h.session.flushLocalWrites=()=>{throw new Error('new-tab browsing must not wait for the current edit');};
 const opening=h.open(h.page,{newTab:true});
 assert.deepEqual(h.state.newTabs,['https://wenshu.example/?local=local_resources#/resource/page%3Apage_resources%3Asheet_one']);
 assert.equal(h.state.finished,0);assert.equal(h.state.persisted,null);assert.equal(h.state.active,'doc_current');
 assert.equal(await opening,true);
});

test('a graph opened in a new tab carries the server project and document without session credentials',async()=>{
 const h=fixture();h.session.isShared=true;h.session.project.id='P_SERVER';h.session.activeLocalProjectId=null;
 h.session.room={projectId:'P_SERVER',token:'session-only',clientId:'client_one',role:'reader'};
 const opening=h.open({...h.graph,projectId:'P_SERVER'},{newTab:true});
 assert.deepEqual(h.state.newTabs,['https://wenshu.example/graph.html?project=P_SERVER&doc=doc_target']);
 assert.equal(await opening,true);assert.equal(h.state.active,'doc_current');
});

for(const owner of ['page','home'])test(`an inline graph in a ${owner} opens a standalone view of the original source without requiring a graph document`,async()=>{
 const h=fixture(),block={id:'diagram_inline',type:'diagram',content:'flowchart LR\n A-->B',docId:''};
 const resource={...h.graph,docId:'',blockId:block.id,pageId:owner==='page'?'page_resources':'',homeModuleId:owner==='home'?'home_inline':''};
 if(owner==='page')h.session.project.pages[0].blocks.push(block);
 else h.session.project.home.modules.push(createHomeModule('content',{id:'home_inline',block}));
 assert.equal(await h.open(resource),true);
 assert.equal(h.state.url,owner==='page'?'https://wenshu.example/?local=local_resources#/resource/page%3Apage_resources%3Adiagram_inline':'https://wenshu.example/?local=local_resources#/resource/home%3Ahome_inline%3Adiagram_inline');
 assert.equal(h.state.active,'doc_current');
});

for(const condition of [{pending:[{opId:'pending'}]},{inflight:'operation_one'},{blocked:true},{status:'local-unsaved'}])test(`unsaved graph state ${Object.keys(condition)[0]} prevents resource navigation`,async()=>{
 const h=fixture();Object.assign(h.session,condition);
 await assert.rejects(h.open(h.graph),/保存|同步/);
 assert.equal(h.state.active,'doc_current');assert.equal(h.state.newTabs.length,0);
});

test('a failed draft write keeps the resource picker in the current graph',async()=>{
 const h=fixture();let activated=false;
 const open=createGraphResourceOpener({getSession:()=>h.session,getOrigin:()=> 'https://wenshu.example',finishEditing(){},persistDrafts:()=>false,activateDocument(){activated=true;}});
 await assert.rejects(open(h.graph),/草稿/);assert.equal(activated,false);
});

test('project operations prevent resource navigation before editing and after an awaited save',async()=>{
 const h=fixture(),gate=deferred();let busy=true;
 const open=createGraphResourceOpener({getSession:()=>h.session,getOrigin:()=> 'https://wenshu.example',
  finishEditing:()=>{h.state.finished++;},persistDrafts:()=>true,isBusy:()=>busy,activateDocument:id=>{h.state.active=id;},
 });
 await assert.rejects(open(h.graph),/工程操作/);assert.equal(h.state.finished,0);
 busy=false;h.session.flushLocalWrites=()=>gate.promise;
 const opening=open(h.graph);busy=true;gate.resolve();
 await assert.rejects(opening,/工程操作/);assert.equal(h.state.active,'doc_current');
});

test('resource targets are revalidated after saving, including project and workspace changes',async()=>{
 for(const mutate of [h=>{h.session.project={...h.session.project,id:'other_project'};},h=>{h.session.workspace={workspaceId:'other_workspace'};},h=>{h.session.project.pages[0].blocks=[];}]){
  const h=fixture(),gate=deferred();h.session.flushLocalWrites=()=>gate.promise;
  const opening=h.open(h.page);mutate(h);gate.resolve();
  await assert.rejects(opening,/改变|不存在/);
  assert.equal(h.state.url,'https://wenshu.example/graph.html?local=local_resources&doc=doc_current');
 }
});

for(const shared of [false,true])test(`a delayed resource opening rejects a replaced ${shared?'server connection':'local storage target'} with the same project ID`,async()=>{
 const h=fixture(),gate=deferred();h.session.flushLocalWrites=()=>gate.promise;
 if(shared){h.session.isShared=true;h.session.activeLocalProjectId=null;h.session.room={projectId:h.session.project.id,token:'session-only',clientId:'client_one',role:'editor'};}
 const opening=h.open(h.page);
 if(shared)h.session.room={...h.session.room,clientId:'client_two'};else h.session.activeLocalProjectId='local_replacement';
 gate.resolve();await assert.rejects(opening,/改变/);
 assert.equal(h.state.url,'https://wenshu.example/graph.html?local=local_resources&doc=doc_current');
});

test('foreign, missing, archived and changed-type resources cannot open a new tab',async()=>{
 const h=fixture();
 for(const resource of [{...h.graph,projectId:'other_project'},{...h.graph,docId:'missing'},{...h.page,blockId:'missing'},{...h.page,kind:'webgl'},{...h.home,homeModuleId:'missing'}])await assert.rejects(h.open(resource,{newTab:true}),/工程|不存在|改变/);
 h.session.project.pages[0].archived=true;await assert.rejects(h.open(h.page,{newTab:true}),/不存在/);
 assert.equal(h.state.newTabs.length,0);
});
