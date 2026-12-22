import test from 'node:test';
import assert from 'node:assert/strict';
import {beginHomeDraft,changeHomeDraft,prepareHomeSave,settleHomeSave,homeDraftDirty,reconcileHomeDraft} from '../public/wiki-home-drafts.js';

const original={version:1,title:'项目首页',modules:[]};
test('reconnecting after a lost home acknowledgement ignores only the stamped author map',()=>{
 const base={...original,paragraphAuthors:{title:['甲']}};
 const save=prepareHomeSave(changeHomeDraft(beginHomeDraft('project',base),{...base,title:'更新后的首页'}));
 const confirmed={...save.context.value,paragraphAuthors:{title:['乙']}};
 assert.equal(reconcileHomeDraft(save.draft,confirmed),null);
 const restored=beginHomeDraft('project',confirmed,save.draft);
 assert.equal(homeDraftDirty(restored),false);
 assert.deepEqual(restored.value,confirmed);
 const typed=changeHomeDraft(save.draft,{...save.context.value,title:'继续修改'});
 const later=reconcileHomeDraft(typed,confirmed);
 assert.equal(later.conflict,false);
 assert.equal(later.pending,null);
 assert.equal(later.value.title,'继续修改');
 assert.equal(homeDraftDirty(later),true);
 assert.equal(reconcileHomeDraft(typed,{...confirmed,title:'别人的新改动'}).conflict,true);
});
test('home save waits for acknowledgement and keeps edits made while a save is pending',()=>{
 let draft=changeHomeDraft(beginHomeDraft('project',original),{...original,title:'计划'});
 const save=prepareHomeSave(draft);draft=save.draft;
 assert.equal(draft.pending.title,'计划');
 draft=changeHomeDraft(draft,{...original,title:'本周计划'});
 const next=settleHomeSave(draft,{status:'ack',context:save.context,project:{id:'project',home:save.context.value}});
 assert.equal(next.value.title,'本周计划');assert.equal(next.base.title,'计划');assert.equal(next.pending,null);assert.equal(homeDraftDirty(next),true);
});
test('a rejected shared layout keeps the full local draft and original comparison baseline',()=>{
 const draft=changeHomeDraft(beginHomeDraft('project',original),{...original,title:'我的首页'}),save=prepareHomeSave(draft);
 const result=settleHomeSave(save.draft,{status:'rejected',context:save.context,project:{id:'project',home:{...original,title:'伙伴的首页'}}});
 assert.equal(result.value.title,'我的首页');assert.deepEqual(result.base,original);assert.equal(result.conflict,true);assert.equal(result.pending,null);
 assert.throws(()=>prepareHomeSave(result),/冲突/);
});
test('matching acknowledgement clears a saved draft while unrelated outcomes cannot clear it',()=>{
 const save=prepareHomeSave(changeHomeDraft(beginHomeDraft('project',original),{...original,title:'新标题'}));
 assert.deepEqual(settleHomeSave(save.draft,{status:'ack',context:{...save.context,projectId:'other'}}),save.draft);
 assert.equal(settleHomeSave(save.draft,{status:'ack',context:save.context,project:{id:'project',home:save.context.value}}),null);
});
test('an acknowledgement for an earlier home submission cannot clear the next submission',()=>{
 const draft=changeHomeDraft(beginHomeDraft('project',original),{...original,title:'同一个首页'});
 const first=prepareHomeSave(draft),second=prepareHomeSave(draft);
 assert.deepEqual(settleHomeSave(second.draft,{status:'ack',context:first.context,project:{home:draft.value}}),second.draft);
 assert.equal(settleHomeSave(second.draft,{status:'ack',context:second.context,project:{home:draft.value}}),null);
});
test('restored home draft preserves a stale baseline instead of silently overwriting a remote layout',()=>{
 const saved=changeHomeDraft(beginHomeDraft('project',original),{...original,title:'本机草稿'});
 const restored=beginHomeDraft('project',{...original,title:'远端标题'},saved);
 assert.equal(restored.value.title,'本机草稿');assert.equal(restored.base.title,'项目首页');assert.equal(restored.conflict,true);
 const fresh=beginHomeDraft('different',original,saved);assert.equal(fresh.value.title,'项目首页');assert.equal(homeDraftDirty(fresh),false);
});
test('a home save acknowledged from the graph workbench clears its retained wiki draft',()=>{
 const save=prepareHomeSave(changeHomeDraft(beginHomeDraft('project',original),{...original,title:'已确认布局'}));
 assert.equal(reconcileHomeDraft(save.draft,save.context.value,[]),null);
 const reloaded=beginHomeDraft('project',save.context.value,save.draft);
 assert.equal(reloaded.conflict,false);assert.equal(homeDraftDirty(reloaded),false);
});
test('optimistic home equality never counts as acknowledgement while the operation remains queued',()=>{
 const save=prepareHomeSave(changeHomeDraft(beginHomeDraft('project',original),{...original,title:'待确认'}));
 const result=reconcileHomeDraft(save.draft,save.context.value,[{context:save.context,ops:[save.operation]}]);
 assert.deepEqual(result.pending,save.context.value);assert.equal(homeDraftDirty(result),true);
});
test('cross-workbench acknowledgement advances the baseline but preserves later unsaved changes',()=>{
 const save=prepareHomeSave(changeHomeDraft(beginHomeDraft('project',original),{...original,title:'已确认布局'}));
 const typed=changeHomeDraft(save.draft,{...original,title:'之后的草稿'});
 const result=reconcileHomeDraft(typed,save.context.value,[]);
 assert.equal(result.value.title,'之后的草稿');assert.equal(result.base.title,'已确认布局');assert.equal(result.pending,null);assert.equal(result.conflict,false);
});
test('lost home queue permits retry only when the authoritative baseline still matches',()=>{
 const save=prepareHomeSave(changeHomeDraft(beginHomeDraft('project',original),{...original,title:'我的布局'}));
 const retry=reconcileHomeDraft(save.draft,original,[]);
 assert.equal(retry.pending,null);assert.equal(retry.conflict,false);assert.equal(homeDraftDirty(retry),true);
 const conflict=reconcileHomeDraft(save.draft,{...original,title:'其他布局'},[]);
 assert.equal(conflict.pending,null);assert.equal(conflict.conflict,true);assert.equal(conflict.value.title,'我的布局');
});
