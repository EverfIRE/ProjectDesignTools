import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeSmartDocument, applySmartDocumentOperations} from '../public/core/smart-document.js';
import {mergeSmartDocument} from '../public/core/smart-document-merge.js';
import {createSmartEditorSession} from '../public/core/smart-document-editor-state.js';

function sample() {
  return normalizeSmartDocument({version:1,activeTableId:'tasks',tables:[{id:'tasks',title:'任务',
    fields:[{id:'title',type:'text',title:'标题',unique:true},{id:'count',type:'number',title:'数量'}],
    records:[{id:'first',values:{title:'原始',count:1}},{id:'second',values:{title:'另一条',count:2}}],
    views:[{id:'grid',type:'grid',title:'表格'}]}]});
}
const operation = (values,recordId='first') => ({type:'record:update',tableId:'tasks',recordId,values});
const update = (doc,values,actor,recordId) => applySmartDocumentOperations(doc,[operation(values,recordId)],{actor});
const row = doc => doc.tables[0].records[0];

test('disjoint smart cells on the same row retain both identities and typed values',()=>{
  const base=sample(), remote=update(base,{title:'远端'},'小林'), local=update(base,{count:3},'小周');
  const next=mergeSmartDocument(base,remote,local);
  assert.deepEqual(row(next).values,{title:'远端',count:3});
  assert.equal(row(next).updatedBy,'小周');
  assert.deepEqual(row(next).fieldUpdates.map(({fieldIds,updatedBy})=>[fieldIds,updatedBy]),[[['title'],'小林'],[['count'],'小周']]);
  assert.deepEqual(row(remote).values,{title:'远端',count:1});
  assert.deepEqual(row(local).values,{title:'原始',count:3});
  assert.deepEqual(mergeSmartDocument(base,next,local),next);
});
test('conflicting smart writes, deleted rows, field changes and newly duplicated unique values fail closed',()=>{
  const base=sample(), local=update(base,{title:'我的'},'小周');
  const removed=sample();removed.tables[0].records.shift();
  const renamed=sample();renamed.tables[0].fields[0].title='新标题';
  for(const peer of [removed,renamed,update(base,{title:'别人的'},'小林')])
    assert.throws(()=>mergeSmartDocument(base,peer,local),/草稿已保留/);
  assert.throws(()=>mergeSmartDocument(base,update(base,{title:'我的'},'小林','second'),local),/重复/);
});
test('simultaneous independent appends retain both rows in commit order',()=>{
  const append=id=>applySmartDocumentOperations(sample(),[{type:'record:add',tableId:'tasks',record:{id,values:{title:id}}}]);
  const merged=mergeSmartDocument(sample(),append('peer'),append('mine'));
  assert.deepEqual(merged.tables[0].records.map(r=>r.id),['first','second','peer','mine']);
});
test('smart input drafts and undo/redo follow a peer revision without reverting the peer',async()=>{
  const base=sample(), editor=createSmartEditorSession({document:base,actor:'小周',onSave:async()=>true});
  editor.stage('tasks','first','count','35');
  const remote=update(base,{title:'远端'},'小林');
  assert.equal(editor.receiveRemote(remote),true);
  assert.equal(editor.input('tasks','first','count').raw,'35');
  assert.equal(row(editor.getDocument()).values.title,'远端');
  assert.equal(await editor.save(),true);
  const again=update(editor.getSavedDocument(),{title:'再改'},'小林');
  editor.receiveRemote(again);
  assert.equal(editor.undo(),true);
  assert.deepEqual(row(editor.getDocument()).values,{title:'再改',count:1});
  assert.equal(editor.redo(),true);
  assert.deepEqual(row(editor.getDocument()).values,{title:'再改',count:35});
  editor.stage('tasks','first','count','40');
  assert.throws(()=>editor.receiveRemote(update(again,{count:12},'小林')),/草稿已保留/);
  assert.equal(editor.input('tasks','first','count').raw,'40');
  assert.equal(row(editor.getSavedDocument()).values.count,35);
});
