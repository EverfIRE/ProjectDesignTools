import test from 'node:test';
import assert from 'node:assert/strict';
import {ProjectSession} from '../public/session.js';
import {createLocalProject} from '../public/wiki-demo.js';
import {createProjectManager} from '../public/project-manager.js';
import {withProjectAutomation} from '../public/project-automation.js';
import {prepareLocalBackup} from '../public/project-transfer.js';

const firstId='local_'+'1'.repeat(32),secondId='local_'+'2'.repeat(32);
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const outcome=promise=>promise.then(value=>({value}),error=>({error}));
function storage(){const values=new Map();return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};}
function globalValue(t,key,value){const descriptor=Object.getOwnPropertyDescriptor(globalThis,key);Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});t.after(()=>{if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];});}

// Only the IndexedDB boundary is replaced. ProjectSession, the manager and the
// public automation bridge all run their real switching/deletion code.
async function fixture(t,{beforeSwitch=()=>{},ui={}}={}){
 globalValue(t,'localStorage',storage());globalValue(t,'sessionStorage',storage());
 const workspaceId='ws_'+'a'.repeat(64),rows=new Map();let next=3;
 for(const id of [firstId,secondId])rows.set(id,{id,version:1,kind:'local',name:'同名工程',project:{...createLocalProject(),id,name:'同名工程',revision:0},assets:[]});
 const repo={workspaceId,async list(){return [...rows.values()].map(value=>structuredClone(value));},async read(id){return structuredClone(rows.get(id));},
  async create({name,project,kind}){const id='local_'+String(next++).repeat(32),record={id,version:1,kind,name,project:{...structuredClone(project),id,name},assets:[]};rows.set(id,record);return structuredClone(record);},
  async remove(id,{expectedVersion}={}){if(rows.get(id)?.version!==expectedVersion)throw Object.assign(new Error('版本冲突'),{code:'LOCAL_CONFLICT'});rows.delete(id);return {deleted:true};},
  async ensureDemo(){return null;},async exportBundle(id){const row=rows.get(id);if(!row)throw new Error('工程不存在');return structuredClone({project:row.project,assets:row.assets});},
  async listPreviewAssets(id){return (await this.exportBundle(id)).assets.map(({id,blob})=>({id,blob}));}
 };
 const session=new ProjectSession();session.workspace={workspaceId,projects:[]};await session.initializeLocalProjects(createLocalProject(),{repository:repo});await session.openLocalProject(firstId);
 const manager=createProjectManager({session,beforeSwitch,show(){},close(){},getDialog:()=>({querySelector:()=>null}),...ui});
 const bridge=withProjectAutomation({state:()=>({projectId:session.project?.id,revision:session.project?.revision}),call(){throw new Error('Unexpected base action');},list:()=>[]},{session,manager});
 return {session,manager,bridge,rows,repo};
}

test('delete locks before saving and cannot delete a concurrent same-name same-revision open target',async t=>{
 const gate=deferred();let guarded=0;
 const {bridge,manager,rows,session}=await fixture(t,{beforeSwitch:()=>++guarded===1?gate.promise:undefined});
 const deleting=outcome(bridge.call('ui.projects.delete',{confirmName:'同名工程'},{expectedRevision:0}));
 const lockedAtCall=manager.busy;
 const opening=await outcome(bridge.call('ui.projects.open',{projectId:secondId}));
 const stillLocked=manager.busy;gate.resolve();const removed=await deleting;
 assert.equal(opening.error?.code,'EDITOR_BUSY');assert.equal(lockedAtCall,true);assert.equal(stillLocked,true);
 assert.equal(removed.error,undefined);assert.equal(removed.value.deleted,true);
 assert.equal(rows.has(firstId),false);assert.equal(rows.has(secondId),true);assert.equal(session.project,null);assert.equal(manager.busy,false);
});

for(const first of ['create','open'])test(`${first} reserves the project before its guard and rejects the competing ${first==='create'?'open':'create'}`,async t=>{
 const gate=deferred();let guarded=0;
 const {bridge,manager,rows,session}=await fixture(t,{beforeSwitch:()=>++guarded===1?gate.promise:undefined});
 const create=()=>bridge.call('ui.projects.create',{storage:'local',name:'新工程',nickname:'测试'}),open=()=>bridge.call('ui.projects.open',{projectId:secondId});
 const pending=outcome(first==='create'?create():open());
 const competing=await outcome(first==='create'?open():create());const locked=manager.busy;
 gate.resolve();const result=await pending;
 assert.equal(competing.error?.code,'EDITOR_BUSY');assert.equal(locked,true);assert.equal(result.error,undefined);assert.equal(manager.busy,false);
 assert.equal(rows.size,first==='create'?3:2);assert.equal(session.project.name,first==='create'?'新工程':'同名工程');
 await open();assert.equal(session.project.id,secondId);
});

for(const action of ['delete','migrate'])test(`${action} independently rejects a source switched outside the manager during its guard`,async t=>{
 const gate=deferred();const {bridge,manager,rows,session}=await fixture(t,{beforeSwitch:()=>gate.promise});
 const args=action==='delete'?{confirmName:'同名工程'}:{confirmName:'同名工程',target:'server',nickname:'测试',password:'secret123'};
 const pending=outcome(bridge.call('ui.projects.'+action,args,{expectedRevision:0}));
 await session.openLocalProject(secondId);gate.resolve();const result=await pending;
 assert.equal(result.error?.code,'STALE_PROJECT');assert.equal(rows.size,2);assert.equal(session.project.id,secondId);assert.equal(manager.busy,false);
});

test('confirmed automation can forget one missing folder but cannot silently remove folded backups',async t=>{
 const {bridge,repo,rows}=await fixture(t);
 const item=rows.get(firstId);
 Object.assign(item,{folderBound:true,bindingId:'first',linkedBindings:[{id:secondId}]});
 repo.read=async()=>assert.fail('must not open the missing directory');
 const forget=()=>bridge.call('ui.projects.delete',{confirmName:item.name},{expectedRevision:0});
 await assert.rejects(forget(),{code:'CONFIRM_REQUIRED'});
 assert.equal(rows.size,2);
 delete item.linkedBindings;
 const remove=repo.remove;
 repo.remove=(id,options)=>{
  assert.equal(options.recordOnly,true);assert.equal(options.bindingId,item.bindingId);
  return remove(id,options);
 };
 assert.equal((await forget()).deleted,true);
 assert.deepEqual([...rows.keys()],[secondId]);
});

test('delete keeps its captured local version even when media changes without a project revision',async t=>{
 const gate=deferred();const {bridge,rows,session}=await fixture(t,{beforeSwitch:()=>gate.promise});
 const pending=outcome(bridge.call('ui.projects.delete',{confirmName:'同名工程'},{expectedRevision:0}));
 rows.get(firstId).version=2;session.localRecordVersion=2;gate.resolve();const result=await pending;
 assert.equal(result.error?.code,'STALE_REVISION');assert.equal(rows.size,2);
});

test('delete rejects changed server credentials even for the same project and revision',async t=>{
 const gate=deferred();const {bridge,session}=await fixture(t,{beforeSwitch:()=>gate.promise});
 session.room={projectId:session.project.id,token:'original',role:'editor'};session.activeLocalProjectId=null;session.localRecordVersion=null;
 globalValue(t,'fetch',async()=>{throw new Error('A stale source must never reach DELETE');});
 const pending=outcome(bridge.call('ui.projects.delete',{confirmName:'同名工程'},{expectedRevision:0}));
 session.room={...session.room,token:'replacement'};gate.resolve();const result=await pending;
 assert.equal(result.error?.code,'STALE_PROJECT');assert.equal(session.room.token,'replacement');
});

test('a migration source changed after import keeps both source and verified destination',async t=>{
 const {bridge,session,repo,rows}=await fixture(t),serverId='P111111111111',targetId='local_'+'4'.repeat(32);
 session.project={...session.project,id:serverId};session.room={projectId:serverId,token:'original',role:'editor'};session.activeLocalProjectId=null;session.localRecordVersion=null;
 const {blob}=await prepareLocalBackup({project:session.project,assets:[]});let serverDeleted=false;
 globalValue(t,'fetch',async(url,options={})=>{
  if(options.method==='DELETE'){serverDeleted=true;return Response.json({deleted:true});}
  if(String(url).endsWith('/export-ticket'))return Response.json({url:`/api/projects/${serverId}/export?ticket=test`});
  if(String(url).startsWith(`/api/projects/${serverId}/export?`))return new Response(blob);
  throw new Error('Unexpected transfer request '+url);
 });
 repo.importBundle=async(bundle,{name})=>{
  const record={id:targetId,version:1,kind:'local',project:{...structuredClone(bundle.project),id:targetId,name},assets:structuredClone(bundle.assets)};
  rows.set(targetId,record);session.project={...session.project,revision:1};return structuredClone(record);
 };
 const result=await outcome(bridge.call('ui.projects.migrate',{target:'local',confirmName:'同名工程'},{expectedRevision:0}));
 assert.equal(result.error?.code,'STALE_REVISION');assert.equal(result.error.destinationId,targetId);
 assert.match(result.error.message,/目标副本已保留/);assert.equal(serverDeleted,false);assert.equal(rows.has(targetId),true);
 assert.equal(session.project.id,serverId);assert.equal(session.project.revision,1);
});

test('a rejected draft guard releases the operation lock for a later valid switch',async t=>{
 let blocked=true;const {manager,session}=await fixture(t,{beforeSwitch:()=>{if(blocked)throw new Error('尚有草稿');}});
 await assert.rejects(manager.openLocal(secondId),/尚有草稿/);assert.equal(manager.busy,false);assert.equal(session.project.id,firstId);
 blocked=false;await manager.openLocal(secondId);assert.equal(session.project.id,secondId);assert.equal(manager.busy,false);
});

function formUI(t){
 const NativeFormData=globalThis.FormData;globalValue(t,'FormData',class extends NativeFormData{constructor(form){super();for(const [key,value]of Object.entries(form.values))this.set(key,value);}});
 let nodes=new Map(),form;const dialog={open:false,querySelector:selector=>nodes.get(selector)||null};
 const detach=()=>{for(const node of nodes.values())node.isConnected=false;};
 const show=()=>{detach();nodes=new Map();dialog.open=true;const node=()=>({isConnected:true,disabled:false,addEventListener(){}});
  const submit=node();form={...node(),values:{storage:'local',name:'表单工程',nickname:'测试'},elements:{storage:{value:'local'},password:{required:false}},querySelector:selector=>selector==='[type="submit"]'?submit:nodes.get(selector)||null};
  nodes.set('[data-project-form]',form);for(const selector of ['[data-manager-close]','[data-choose-folder]','[data-folder-state]','[data-server-fields]','[data-local-fields]','[data-project-error]'])nodes.set(selector,node());
 };
 return {show,close(){detach();dialog.open=false;},getDialog:()=>dialog,get form(){return form;}};
}

test('concurrent UI create submits cannot create duplicate projects or unlock the first submit',async t=>{
 const gate=deferred();let guarded=0;const ui=formUI(t),{manager,rows}=await fixture(t,{ui,beforeSwitch:()=>++guarded===1?gate.promise:undefined});
 manager.create();const form=ui.form,event={preventDefault(){}};
 const pending=form.onsubmit(event);const competing=form.onsubmit(event);await competing;
 const stillLocked=manager.busy;gate.resolve();await pending;
 assert.equal(stillLocked,true);assert.equal(rows.size,3);assert.equal(manager.busy,false);
});

test('a detached create form cannot commit after its asynchronous draft guard',async t=>{
 const gate=deferred(),ui=formUI(t),{manager,rows}=await fixture(t,{ui,beforeSwitch:()=>gate.promise});
 manager.create();const pending=ui.form.onsubmit({preventDefault(){}});ui.show();gate.resolve();await pending;
 assert.equal(rows.size,2);assert.equal(manager.busy,false);
});

test('folder selection holds the operation lock before the picker resolves',async t=>{
 const picker=deferred(),{manager,bridge,session}=await fixture(t);
 globalValue(t,'isSecureContext',true);globalValue(t,'showDirectoryPicker',()=>picker.promise);
 const pending=manager.openFolder();const competing=await outcome(bridge.call('ui.projects.open',{projectId:secondId}));
 picker.reject(Object.assign(new Error('cancelled'),{name:'AbortError'}));await pending;
 assert.equal(competing.error?.code,'EDITOR_BUSY');assert.equal(session.project.id,firstId);assert.equal(manager.busy,false);
});
