import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareTrashDeletion,trashDeletionOperations,commitTrashDeletion} from '../public/trash-actions.js';
import {captureResourceModal} from '../public/resource-modal.js';
import {createPage} from '../public/core/wiki.js';

function session(){
 const value={project:{id:'TRASH_SESSION',revision:7,pages:[createPage('归档',{id:'archived',archived:true}),createPage('子页',{id:'child',parentId:'archived',archived:true}),createPage('使用中',{id:'live'})]},
  workspace:{workspaceId:'workspace_one'},activeLocalProjectId:'local_one',isShared:false,writable:true,role:'editor',pending:[],callbacks:{},status:'local',calls:[]};
 value.commit=(ops,context)=>{value.calls.push({ops,context});return true;};return value;
}
const prepare=value=>prepareTrashDeletion(value,{pageId:'archived'});

test('confirmation captures the exact archived subtree and emits a revision-guarded native operation',()=>{
 const value=session(),intent=prepare(value);
 assert.deepEqual(intent.pages.map(page=>page.id),['archived','child']);
 assert.deepEqual(trashDeletionOperations(value,intent),[{kind:'page:purge',pageId:'archived',expectedRevision:7}]);
 const all=prepareTrashDeletion(value,{empty:true});assert.deepEqual(trashDeletionOperations(value,all),[{kind:'trash:empty',expectedRevision:7}]);
 assert.equal(value.calls.length,0);
});
test('revision drift and same-revision edits require a fresh confirmation',()=>{
 for(const change of [s=>s.project.revision++,s=>s.project.pages[0].title='改名',s=>s.project.pages[1].archived=false,
  s=>s.project.pages.push(createPage('新增子页',{id:'new_child',archived:true,parentId:'archived'})),s=>s.project.pages=s.project.pages.filter(page=>page.id!=='child')]){
  const value=session(),intent=prepare(value);change(value);
  assert.throws(()=>trashDeletionOperations(value,intent),error=>error.code==='CONFLICT');assert.equal(value.calls.length,0);
 }
 const value=session(),intent=prepareTrashDeletion(value,{empty:true});value.project.pages.push(createPage('新增归档',{id:'new_archived',archived:true}));
 assert.throws(()=>trashDeletionOperations(value,intent),error=>error.code==='CONFLICT');
});
test('the confirmation cannot be reused after changing project, workspace, local project, or shared connection',()=>{
 for(const change of [s=>s.project.id='OTHER',s=>s.workspace.workspaceId='workspace_two',s=>s.activeLocalProjectId='local_two',s=>s.isShared=true]){
  const value=session(),intent=prepare(value);change(value);
  assert.throws(()=>trashDeletionOperations(value,intent),error=>error.code==='STALE_CONTEXT');
 }
 const value=session();value.isShared=true;value.room={clientId:'one'};
 const intent=prepare(value);value.room={clientId:'two'};
 assert.throws(()=>trashDeletionOperations(value,intent),error=>error.code==='STALE_CONTEXT');
});
test('lost permission, blocked/access-changing sessions and unsaved work prevent submission',async()=>{
 for(const patch of [{writable:false},{role:'reader'},{blocked:true},{accessUpdating:true},{pending:[{}]},{inflight:{}},{status:'local-saving'}]){
  const value=session(),intent=prepare(value);Object.assign(value,patch);
  assert.throws(()=>prepare(value),/无法|编辑|修改|保存/);
  await assert.rejects(commitTrashDeletion({session:value,intent}),error=>['NOT_WRITABLE','SAVE_PENDING'].includes(error.code));
  assert.equal(value.calls.length,0);
 }
});
test('an empty bin and live page cannot open a permanent-delete confirmation',()=>{
 const value=session();assert.throws(()=>prepareTrashDeletion(value,{pageId:'live'}),/只能/);
 value.project.pages=value.project.pages.filter(page=>!page.archived);
 assert.throws(()=>prepareTrashDeletion(value,{empty:true}),error=>error.code==='EMPTY_TRASH');
});
test('closed, replaced or navigated-away confirmation forms cannot submit',async()=>{
 for(const change of [state=>state.dialog.open=false,state=>state.control.isConnected=false,state=>state.hash='#/home']){
  const value=session(),intent=prepare(value),state={dialog:{open:true},hash:'#/trash'};
  state.control={isConnected:true,closest:()=>state.dialog};
  const isCurrent=captureResourceModal(state.control,value,()=>state.hash);change(state);
  await assert.rejects(commitTrashDeletion({session:value,intent,isCurrent}),error=>error.code==='STALE_CONTEXT');
  assert.equal(value.calls.length,0);
 }
});
test('deletion waits for the matching persistence acknowledgement and preserves existing outcome callbacks',async()=>{
 const value=session(),intent=prepare(value),seen=[];value.callbacks.onOutcome=outcome=>seen.push(outcome);
 const result=commitTrashDeletion({session:value,intent,timeoutMs:500});
 assert.equal(value.calls.length,1);const {context}=value.calls[0];
 value.callbacks.onOutcome({status:'ack',context:{automationId:'unrelated'},project:{revision:99}});
 value.callbacks.onOutcome({status:'ack',context,opId:'saved_delete',project:{revision:8}});
 assert.deepEqual(await result,{status:'saved',projectId:'TRASH_SESSION',revision:8,requestId:'saved_delete',savedTo:'browser'});
 assert.equal(seen.length,2);
});
test('server rejection remains a failure, and an unconfirmed save stays pending without a second submit',async()=>{
 const value=session(),intent=prepare(value);value.isShared=true;value.room={clientId:'one'};
 const sharedIntent=prepare(value),result=commitTrashDeletion({session:value,intent:sharedIntent,timeoutMs:500});
 value.callbacks.onOutcome({status:'reject',context:value.calls[0].context,message:'权限已撤销'});
 await assert.rejects(result,error=>error.code==='SAVE_REJECTED'&&error.message==='权限已撤销');
 const local=session(),pending=await commitTrashDeletion({session:local,intent:prepare(local),timeoutMs:5});
 assert.equal(pending.status,'pending');assert.equal(local.calls.length,1);
});
test('a late completion can be ignored when its original confirmation has been replaced',async()=>{
 const value=session(),intent=prepare(value),dialog={open:true},control={isConnected:true,closest:()=>dialog};
 const isCurrent=captureResourceModal(control,value,()=>'#/trash');
 const result=commitTrashDeletion({session:value,intent,isCurrent,timeoutMs:500});
 control.isConnected=false;value.callbacks.onOutcome({status:'ack',context:value.calls[0].context,project:{revision:8}});
 assert.equal((await result).status,'saved');assert.equal(isCurrent(),false);
});
