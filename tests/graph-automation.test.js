import test from 'node:test';
import assert from 'node:assert/strict';
import { createGraphAutomation } from '../public/graph-automation.js';
import { ProjectSession } from '../public/session.js';
import { createDemoProject } from '../public/wiki-demo.js';

function fixture(){
  const values=new Map();globalThis.localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};globalThis.sessionStorage=globalThis.localStorage;
  const session=new ProjectSession();session.loadLocal(createDemoProject());
  let active=session.project.documents[0].id,view='canvas',drafts={};
  const canvas={view:{x:0,y:0,zoom:1},selection:new Set(),selectedEdge:null,
    select(ids,edge){this.selection=new Set(ids);this.selectedEdge=edge;},fit(){this.view={x:3,y:4,zoom:.5};},transform(){},zoom(f){this.view.zoom*=f;},focusNode(id){this.select([id]);},exportSVG(){return '<svg></svg>';}};
  const adapter={session,canvas,getDocument:()=>session.project.documents.find(d=>d.id===active),getDrafts:()=>drafts,
    getUiState:()=>({view,undoCount:0,redoCount:0}),activateDocument:id=>{active=id;},setView:v=>{view=v;},setTool(){},setInspector(){},
    setSourceDraft:text=>{drafts[active]={text,base:'known'};},discardSourceDraft:()=>{delete drafts[active];},sourceApply:async()=>({status:'saved'}),
    undo(){},redo(){},commit:(ops,context)=>session.commit(ops,context)};
  return {session,canvas,bridge:createGraphAutomation(adapter)};
}

test('graph bridge exposes UI and content actions and never returns a live project object or credentials',async()=>{
  const {session,bridge}=fixture();
  assert.equal(bridge.surface,'graph');assert.ok(bridge.list().some(a=>a.name==='ui.view.fit'));assert.ok(bridge.list().some(a=>a.name==='edge.update'));
  assert.equal(bridge.list().find(a=>a.name==='page.create').requiresRevision,true);
  const copy=await bridge.call('project.get');copy.name='外部变更';assert.notEqual(session.project.name,copy.name);
  assert.equal(Object.hasOwn(bridge.state(),'token'),false);
});

test('graph bridge performs guarded content writes and can dry-run without mutating',async()=>{
  const {session,bridge}=fixture();
  await assert.rejects(bridge.call('project.rename',{name:'新项目'}),e=>e.code==='REVISION_REQUIRED');
  const before=structuredClone(session.project);
  const dry=await bridge.call('project.rename',{name:'新项目'},{expectedRevision:0,dryRun:true});
  assert.equal(dry.dryRun,true);assert.deepEqual(session.project,before);
  const result=await bridge.call('project.rename',{name:'新项目'},{expectedRevision:0});
  assert.equal(result.status,'saved');assert.equal(session.project.name,'新项目');
});

test('graph bridge preserves unsaved drafts and read-only permission before mutations',async()=>{
  const {session,bridge}=fixture();
  await bridge.call('ui.source.set',{text:'flowchart LR\na-->b'},{expectedRevision:0});
  await assert.rejects(bridge.call('node.create',{documentId:'welcome'},{expectedRevision:0}),e=>e.code==='DRAFTS_PRESENT');
  await assert.rejects(bridge.call('ui.source.discard',{}),e=>e.code==='CONFIRM_REQUIRED');
  await bridge.call('ui.source.discard',{confirm:true});
  session.room={projectId:'room',role:'reader',token:'SECRET'};
  await assert.rejects(bridge.call('project.rename',{name:'越权'},{expectedRevision:0}),e=>e.code==='READ_ONLY');
  assert.ok(!JSON.stringify(bridge.state()).includes('SECRET'));
});

test('graph local view controls validate target IDs and return actual view state',async()=>{
  const {canvas,bridge}=fixture();
  await bridge.call('ui.view.fit');assert.equal(bridge.state().viewport.zoom,.5);
  await bridge.call('ui.view.pan',{x:40,y:-20});assert.equal(canvas.view.x,40);
  await assert.rejects(bridge.call('ui.view.zoom',{factor:Infinity}),e=>e.code==='INVALID_ARGUMENT');
  await assert.rejects(bridge.call('ui.document.open',{documentId:'missing'}),e=>e.code==='ENTITY_NOT_FOUND');
  await assert.rejects(bridge.call('eval',{code:'alert(1)'}),e=>e.code==='ACTION_NOT_FOUND');
});

test('AI content writes do not interrupt a human inline node edit or active drag',async()=>{
  const {bridge,canvas}=fixture();
  canvas.editing={id:'idea',input:{value:'尚未完成的输入'}};
  await assert.rejects(bridge.call('node.update',{documentId:'welcome',nodeId:'idea',patch:{label:'覆盖'}},{expectedRevision:0}),e=>e.code==='EDITOR_BUSY');
  await assert.rejects(bridge.call('ui.document.open',{documentId:'welcome'}),e=>e.code==='EDITOR_BUSY');
  canvas.editing=null;canvas.gesture={type:'move'};
  await assert.rejects(bridge.call('graph.layout',{documentId:'welcome',mode:'circle'},{expectedRevision:0}),e=>e.code==='EDITOR_BUSY');
});

test('invalid dryRun values and unknown local parameters never silently perform actions',async()=>{
  const {bridge,session,canvas}=fixture(),name=session.project.name;
  await assert.rejects(bridge.call('project.rename',{name:'不能误保存'},{expectedRevision:0,dryRun:'true'}),e=>e.code==='INVALID_ARGUMENT');
  assert.equal(session.project.name,name);
  await assert.rejects(bridge.call('ui.view.pan',{x:30,y:20,wrongOption:true}),e=>e.code==='INVALID_ARGUMENT');
  assert.equal(canvas.view.x,0);
  await assert.rejects(bridge.call('export.mermaid',{metadata:'false'}),e=>e.code==='INVALID_ARGUMENT');
  await assert.rejects(bridge.call('ui.source.apply',{}, {expectedRevision:0,dryRun:true}),e=>e.code==='UNSUPPORTED_OPTION');
});
