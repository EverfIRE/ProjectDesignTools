import test from 'node:test';
import assert from 'node:assert/strict';
import * as drafts from '../public/wiki-drafts.js';

const project=()=>({id:'p',pages:[{id:'page',title:'Title',archived:false,blocks:[{id:'block',content:'Before'}]}]});
test('wiki draft API retains field-level bases and makes a conditional operation',()=>{
  assert.equal(typeof drafts.updateDraft,'function');
  const first=drafts.updateDraft({}, {pageId:'page',blockId:'block',field:'content'}, 'Typing','Before');
  const next=drafts.updateDraft(first,{pageId:'page',blockId:'block',field:'content'},'Final','Remote');
  const d=Object.values(next)[0];
  assert.equal(d.base,'Before');
  assert.equal(d.value,'Final');
  assert.deepEqual(drafts.draftOperation(d,project()),{kind:'block:update',pageId:'page',id:'block',patch:{content:'Final'},expected:{content:'Before'}});
  assert.equal(Object.values(first)[0].value,'Typing');
});
test('acknowledging submitted text keeps a newer local edit and advances its base',()=>{
  let state=drafts.updateDraft({}, {pageId:'page',blockId:'block',field:'content'}, 'Submitted','Before');
  const key=Object.keys(state)[0];state[key].pending={value:'Submitted',base:'Before'};
  state=drafts.updateDraft(state,{pageId:'page',blockId:'block',field:'content'},'Still typing','Before');
  const result=drafts.settleDrafts(state,{status:'ack',context:{kind:'wiki-field',key,value:'Submitted',base:'Before'}});
  assert.equal(result[key].value,'Still typing');assert.equal(result[key].base,'Submitted');assert.equal(result[key].pending,null);
  assert.equal(Object.keys(drafts.settleDrafts(result,{status:'ack',context:{kind:'wiki-field',key,value:'Still typing',base:'Submitted'}})).length,0);
});
test('an acknowledgement settles only the submitted generation even when newer text matches',()=>{
 const target={pageId:'page',blockId:'block',field:'content'};
 const state=drafts.updateDraft({},target,'Submitted','Before'),key=Object.keys(state)[0];
 const submitted=drafts.fieldDraftSubmission(key,state[key]);
 state[key].pending=submitted;
 const typedAgain=drafts.updateDraft(drafts.updateDraft(state,target,'Another edit','Before'),target,'Submitted','Before');
 const acknowledgement={status:'ack',context:{kind:'wiki-field',...submitted}};
 const latest=drafts.settleDrafts(typedAgain,acknowledgement);
 assert.equal(latest[key].version,typedAgain[key].version);
 assert.equal(latest[key].base,'Submitted');
 assert.equal(latest[key].pending,null);
 assert.deepEqual(drafts.settleDrafts(latest,acknowledgement),latest);
});
test('rejected text and deleted block drafts remain recoverable',()=>{
  let state=drafts.updateDraft({}, {pageId:'page',blockId:'block',field:'content'}, 'My text','Before');
  const key=Object.keys(state)[0];
  const result=drafts.settleDrafts(state,{status:'rejected',context:{kind:'wiki-field',key,value:'My text',base:'Before'}});
  assert.equal(result[key].value,'My text');assert.equal(result[key].conflict,true);
  const p=project();p.pages[0].blocks=[];
  assert.throws(()=>drafts.draftOperation(result[key],p),/删除|不存在/);
  assert.equal(drafts.reconcileDrafts(result,p,[])[key].value,'My text');
});
test('returning from graph editor settles acknowledged drafts without reapplying text',()=>{
  let state=drafts.updateDraft({}, {pageId:'page',blockId:'block',field:'content'}, 'Saved','Before');
  const key=Object.keys(state)[0];state[key].pending={value:'Saved',base:'Before'};
  const p=project();p.pages[0].blocks[0].content='Saved';
  assert.deepEqual(drafts.reconcileDrafts(state,p,[]),{});
  assert.equal(drafts.reconcileDrafts(state,p,[{context:{kind:'wiki-field',key}}])[key].pending.value,'Saved');
});
test('page metadata drafts target only the edited field',()=>{
  const state=drafts.updateDraft({}, {pageId:'page',field:'title'}, 'New title','Title');
  assert.deepEqual(drafts.draftOperation(Object.values(state)[0],project()),{kind:'page:update',pageId:'page',patch:{title:'New title'},expected:{title:'Title'}});
});

test('first input after a remote update uses the field snapshot the editor actually saw',()=>{
 assert.equal(typeof drafts.captureField,'function');
 const p=project(),target={pageId:'page',blockId:'block',field:'content'};
 const field=drafts.captureField({},p,target);
 p.pages[0].blocks[0].content='Remote';
 const state=drafts.recordFieldInput({},field,'Before plus typing',p),d=Object.values(state)[0];
 assert.equal(d.base,'Before');assert.equal(d.value,'Before plus typing');assert.equal(d.conflict,true);
 assert.equal(drafts.draftOperation(d,p).expected.content,'Before');
});
test('typing after an active page or block disappears still keeps a recovery draft',()=>{
 const p=project(),field=drafts.captureField({},p,{pageId:'page',blockId:'block',field:'content'});p.pages=[];
 const state=drafts.recordFieldInput({},field,'Unsaved final sentence',p),d=Object.values(state)[0];
 assert.equal(d.pageId,'page');assert.equal(d.base,'Before');assert.equal(d.value,'Unsaved final sentence');assert.equal(d.conflict,true);
});

test('saving a conflict as a new block clears the source draft only after acknowledgement',()=>{
 let state=drafts.updateDraft({}, {pageId:'page',blockId:'block',field:'content'}, 'Recovered text','Before');
 const key=Object.keys(state)[0];state[key].conflict=true;
 const context={kind:'wiki-recovery-copy',key,value:'Recovered text'};
 assert.deepEqual(drafts.settleDrafts(state,{status:'ack',context}),{});
 const failed=drafts.settleDrafts(state,{status:'rejected',context});
 assert.equal(failed[key].value,'Recovered text');assert.equal(failed[key].conflict,true);
 const newer=drafts.updateDraft(state,{pageId:'page',blockId:'block',field:'content'},'Newer recovered text','Before');
 assert.equal(drafts.settleDrafts(newer,{status:'ack',context})[key].value,'Newer recovered text');
});

test('reconciliation settles every draft even when an earlier settlement replaces state',()=>{
 const p=project();p.pages[0].summary='Remote summary';p.pages[0].blocks[0].content='Saved';
 let state=drafts.updateDraft({}, {pageId:'page',blockId:'block',field:'content'},'Saved','Before');
 state=drafts.updateDraft(state,{pageId:'page',field:'summary'},'My summary','Old summary');
 for(const d of Object.values(state))d.pending={value:d.value,base:d.base};
 const result=drafts.reconcileDrafts(state,p,[]);
 assert.equal(Object.keys(result).length,1);
 const remaining=Object.values(result)[0];
 assert.equal(remaining.field,'summary');assert.equal(remaining.pending,null);assert.equal(remaining.conflict,true);assert.equal(remaining.value,'My summary');
});

test('page settings retain every authored field until the whole batch is acknowledged',()=>{
 let state=drafts.updateDraft({}, {pageId:'page',field:'title'},'New title','Title');
 state=drafts.updateDraft(state,{pageId:'page',field:'tags'},['Design','Guide'],[]);
 const entries=Object.entries(state).map(([key,d])=>({key,value:d.value,base:d.base}));
 for(const d of Object.values(state))d.pending={value:d.value,base:d.base};
 const context={kind:'wiki-fields',entries};
 const failed=drafts.settleDrafts(state,{status:'rejected',context});
 assert.equal(Object.values(failed).every(d=>d.conflict&&!d.pending),true);
 assert.deepEqual(Object.values(failed).map(d=>d.value),['New title',['Design','Guide']]);
 assert.deepEqual(drafts.settleDrafts(state,{status:'ack',context}),{});
 const latest=drafts.updateDraft(state,{pageId:'page',field:'title'},'Still newer title','Title');
 const result=drafts.settleDrafts(latest,{status:'ack',context});
 assert.equal(Object.keys(result).length,1);
 assert.equal(Object.values(result)[0].base,'New title');assert.equal(Object.values(result)[0].value,'Still newer title');
});
