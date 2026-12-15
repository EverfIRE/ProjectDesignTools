import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoProject} from '../public/wiki-demo.js';
import {applyOperations} from '../public/core/operations.js';
import {createTypedPageOperations} from '../public/core/typed-pages.js';
const api=await import('../public/typed-page-editor.js').catch(()=>({}));
import {closeSpreadsheetEditor} from '../public/spreadsheet-session.js';
function fixture({saveOutcome}={}){
 let p=createDemoProject();const plan=createTypedPageOperations('spreadsheet','计划表',{},p);p=applyOperations(p,plan.operations);
 const session={project:p,authoritative:p,writable:true,isShared:false,activeLocalProjectId:p.id,workspace:{workspaceId:'folder'},pending:[]};
 let mounted,options,mounts=0,disposals=0,closed=0,closeConfirmations=0,submitted=[];
 const mountEditor=(container,next)=>{options=next;mounts++;let workbook=structuredClone(next.workbook),saved=JSON.stringify(workbook),dirty=false,busy=false;
  mounted={getWorkbook:()=>structuredClone(workbook),isDirty:()=>dirty||JSON.stringify(workbook)!==saved,isBusy:()=>busy,destroy:()=>{disposals++;},setEditable:value=>{mounted.editable=value;},acknowledge:value=>{saved=JSON.stringify(value);dirty=false;},setTitle:value=>{mounted.title=value;},edit(value){workbook.sheets[0].cells.A1={value};dirty=true;},async save(){busy=true;try{await next.onSave(workbook);saved=JSON.stringify(workbook);dirty=false;return true;}finally{busy=false;}},requestClose(){return closeSpreadsheetEditor({isDisposed:()=>false,isBusy:()=>busy,flush:async()=>structuredClone(workbook),beforeClose:next.beforeClose,isDirty:mounted.isDirty,destroy:mounted.destroy,onClose:next.onClose,announce:(...args)=>messages.push(args),confirmDiscard:()=>{closeConfirmations++;return confirm;}});},editable:next.editable};return mounted;
 };
 const persist=async ops=>{submitted.push(ops);if(saveOutcome)return saveOutcome(ops,session);session.project=applyOperations(session.project,ops);session.authoritative=session.project;return {status:'saved'};};
 const messages=[];let confirmations=0,confirm=true;
 const controller=api.mountTypedSpreadsheetPage({}, {session,pageId:plan.page.id,mountEditor,persist,onClose:()=>{closed++;},onMessage:(...args)=>messages.push(args),confirmLeave:()=>{confirmations++;return confirm;}});
 return {controller,session,get editor(){return mounted;},get options(){return options;},get mounts(){return mounts;},get disposals(){return disposals;},get closed(){return closed;},get closeConfirmations(){return closeConfirmations;},submitted,messages,pageId:plan.page.id,resourceId:plan.page.resourceId,deny:()=>{confirm=false;},get confirmations(){return confirmations;}};
}
test('typed spreadsheet saves canonical content with a source CAS and remains mounted through acknowledgement',async()=>{
 const h=fixture();h.editor.edit('计划1');h.controller.refresh();assert.equal(h.mounts,1);await h.editor.save();h.controller.refresh();
 assert.equal(h.session.project.resources.find(r=>r.id===h.resourceId).workbook.sheets[0].cells.A1.value,'计划1');
 assert.equal(h.submitted[0][0].kind,'resource:update');assert.ok(h.submitted[0][0].expected.workbook);assert.equal(h.mounts,1);assert.equal(h.controller.isDirty(),false);
});
test('a remote workbook refreshes a clean view but retains a dirty editor with a conflict',async()=>{
 const h=fixture();const r=()=>h.session.project.resources.find(r=>r.id===h.resourceId);
 r().workbook.sheets[0].cells.A1={value:'远端1'};h.controller.refresh();assert.equal(h.mounts,2);assert.equal(h.editor.getWorkbook().sheets[0].cells.A1.value,'远端1');
 h.editor.edit('我的草稿');r().workbook.sheets[0].cells.A1={value:'远端2'};h.controller.refresh();assert.equal(h.mounts,2);assert.equal(h.editor.getWorkbook().sheets[0].cells.A1.value,'我的草稿');
 await assert.rejects(h.editor.save(),/修改|变化|冲突/);assert.equal(h.submitted.length,0);assert.ok(h.messages.some(([message])=>/修改|变化|冲突/.test(message)));
});
test('permission, identity, deleted source and retargeting checks retain but do not save old drafts',async()=>{
 for(const mutate of [h=>h.session.writable=false,h=>h.session.workspace={workspaceId:'elsewhere'},h=>h.session.project.pages.find(p=>p.id===h.pageId).archived=true,h=>h.session.project.pages.find(p=>p.id===h.pageId).resourceId='missing']){
  const h=fixture();h.editor.edit('恢复草稿');mutate(h);h.controller.refresh();assert.equal(h.editor.editable,false);assert.equal(h.mounts,1);await assert.rejects(h.editor.save());assert.equal(h.submitted.length,0);assert.equal(h.editor.getWorkbook().sheets[0].cells.A1.value,'恢复草稿');
 }
});
test('navigation checks refuse busy work, respect cancellation and preserve clean visits',async()=>{
 const h=fixture();assert.equal(h.controller.canLeave(),true);assert.equal(h.confirmations,0);
 h.editor.edit('未保存');h.deny();assert.equal(h.controller.canLeave(),false);assert.equal(h.confirmations,1);assert.equal(h.disposals,0);
 h.controller.destroy();assert.equal(h.disposals,1);
});
test('pending saves cannot be submitted twice and a later authoritative acknowledgement clears only the saved baseline',async()=>{
 const h=fixture();
 // Pending outcomes are covered with a separate injected persistence, not timers.
 const original=h.session.project,plan=createTypedPageOperations('spreadsheet','待确认',{},original);h.session.project=applyOperations(original,plan.operations);h.session.authoritative=h.session.project;
 let options,dirty=true,current,baseline,requests=0;
 const controller=api.mountTypedSpreadsheetPage({}, {session:h.session,pageId:plan.page.id,persist:async ops=>{requests++;current=ops[0].patch.workbook;return {status:'pending'};},mountEditor:(container,value)=>{options=value;baseline=value.workbook;return {isDirty:()=>dirty,isBusy:()=>false,getWorkbook:()=>current||baseline,setEditable(){},acknowledge(){dirty=false;},destroy(){}};},onMessage(){}});
 const changed=structuredClone(baseline);changed.sheets[0].cells.A1={value:'已提交'};
 await assert.rejects(options.onSave(changed),/确认/);await assert.rejects(options.onSave(changed),/确认/);assert.equal(requests,1);
 h.session.project=applyOperations(h.session.project,[{kind:'resource:update',resourceId:plan.page.resourceId,patch:{workbook:changed},expected:{workbook:baseline}}]);h.session.authoritative=h.session.project;controller.refresh();assert.equal(controller.isDirty(),false);
});
test('the real Close handler retains a typed sheet while its shared save awaits acknowledgement',async()=>{
 const h=fixture({saveOutcome:async(ops,session)=>{session.pending=[{opId:'save_one'}];session.status='saving';return {status:'pending',requestId:'save_one'};}});
 h.editor.edit('等待确认的草稿');await assert.rejects(h.editor.save(),/确认/);
 assert.equal(h.editor.isBusy(),false,'the editor has finished waiting but the controller still owns the pending request');
 await h.editor.requestClose();
 assert.equal(h.disposals,0,'closing must not destroy the only recovery copy');assert.equal(h.closed,0);assert.equal(h.closeConfirmations,0);assert.equal(h.controller.canLeave(),false);
 h.session.project=applyOperations(h.session.project,h.submitted[0]);h.session.authoritative=h.session.project;h.session.pending=[];h.session.status='synced';h.controller.refresh();
 assert.equal(h.controller.isBusy(),false);assert.equal(h.controller.isDirty(),false);
 await h.editor.requestClose();assert.equal(h.disposals,1);assert.equal(h.closed,1);assert.equal(h.closeConfirmations,0);
});
test('a rejected pending save releases Close and keeps the unsaved draft behind its ordinary confirmation',async()=>{
 const h=fixture({saveOutcome:async(ops,session)=>{session.pending=[{opId:'save_two'}];session.status='saving';return {status:'pending',requestId:'save_two'};}});
 h.editor.edit('可重试的草稿');await assert.rejects(h.editor.save(),/确认/);await h.editor.requestClose();assert.equal(h.disposals,0);
 h.session.pending=[];h.session.status='synced';h.controller.refresh();h.deny();await h.editor.requestClose();
 assert.equal(h.controller.isBusy(),false);assert.equal(h.editor.getWorkbook().sheets[0].cells.A1.value,'可重试的草稿');
 assert.equal(h.disposals,0);assert.equal(h.closed,0);assert.equal(h.closeConfirmations,1);assert.equal(h.confirmations,0,'Close owns one dirty confirmation, not a second controller prompt');
});
test('late acknowledgement preserves newer edits and Close still asks once before discarding them',async()=>{
 const h=fixture({saveOutcome:async(ops,session)=>{session.pending=[{opId:'save_three'}];session.status='saving';return {status:'pending',requestId:'save_three'};}});
 h.editor.edit('已提交');await assert.rejects(h.editor.save(),/确认/);
 // A later edit is not part of the acknowledged request.
 h.editor.edit('提交之后的新草稿');h.session.project=applyOperations(h.session.project,h.submitted[0]);h.session.authoritative=h.session.project;h.session.pending=[];h.session.status='synced';h.controller.refresh();
 h.deny();await h.editor.requestClose();assert.equal(h.controller.isDirty(),true);assert.equal(h.closeConfirmations,1);assert.equal(h.disposals,0);assert.equal(h.editor.getWorkbook().sheets[0].cells.A1.value,'提交之后的新草稿');
});
for(const outcome of ['acknowledged','rejected'])test(`an archived page does not hide its ${outcome} pending save`,async()=>{
 const h=fixture({saveOutcome:async(ops,session)=>{session.pending=[{opId:'save_archived'}];session.status='saving';return {status:'pending',requestId:'save_archived'};}});
 h.editor.edit('页面移除前的草稿');await assert.rejects(h.editor.save(),/确认/);
 if(outcome==='acknowledged'){h.session.project=applyOperations(h.session.project,h.submitted[0]);h.session.authoritative=h.session.project;}
 h.session.project.pages.find(page=>page.id===h.pageId).archived=true;h.session.pending=[];h.session.status='synced';h.controller.refresh();
 assert.equal(h.controller.isBusy(),false,'a missing page must not hide a completed persistence outcome');assert.equal(h.editor.editable,false);assert.equal(h.disposals,0);
 assert.equal(h.controller.isDirty(),outcome==='rejected');assert.equal(h.editor.getWorkbook().sheets[0].cells.A1.value,'页面移除前的草稿');
});
test('an inactive session keeps its pending draft recoverable without accepting another session as its acknowledgement',async()=>{
 const h=fixture({saveOutcome:async(ops,session)=>{session.pending=[{opId:'save_old_session'}];session.status='saving';return {status:'pending',requestId:'save_old_session'};}});
 h.editor.edit('原工作空间草稿');await assert.rejects(h.editor.save(),/确认/);
 // A different workspace may contain the same project/resource identifiers.
 h.session.workspace={workspaceId:'another_folder'};h.session.project=applyOperations(h.session.project,h.submitted[0]);h.session.authoritative=h.session.project;h.session.pending=[];h.session.status='local';h.controller.refresh();
 assert.equal(h.editor.editable,false);assert.equal(h.controller.isDirty(),true,'foreign content must never acknowledge the old request');assert.equal(h.controller.isBusy(),false,'an inactive queue must not trap its recovery editor forever');
 h.deny();await h.editor.requestClose();assert.equal(h.closeConfirmations,1);assert.equal(h.disposals,0);assert.equal(h.editor.getWorkbook().sheets[0].cells.A1.value,'原工作空间草稿');
 await assert.rejects(h.editor.save(),/工作空间|工程/);assert.equal(h.submitted.length,1);
});
