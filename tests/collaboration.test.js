import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeText,mapOffset,mergeBoard,rebaseShared} from '../public/collaboration.js';
import {reconcileDrafts,recordFieldInput,captureField,draftKey} from '../public/wiki-drafts.js';

test('text merges edits on both sides, a common caret, disjoint deletes, and unicode',()=>{
 assert.equal(mergeText('海边','山与海边','海边🌊'),'山与海边🌊');
 assert.equal(mergeText('ABC','A甲BC','A乙BC'),'A甲乙BC');
 assert.equal(mergeText('abcde','abde','acde'),'ade');
 assert.equal(mergeText('abcde','aXbcdeY','abc!de'),'aXbc!deY');
 assert.equal(mergeText('🎨abc','🌊abc','🎨a👏bc'),'🌊a👏bc');
 assert.equal(mapOffset('abc','新abc',2),3);
 assert.equal(mapOffset('abcd','ad',3),1);
});
test('a remote commit during typing moves the shared field base and preserves the local input',()=>{
 const project=content=>({pages:[{id:'p',blocks:[{id:'b',content}]}]});
 const target={pageId:'p',blockId:'b',field:'content'},key=draftKey('p','b','content');
 const first=project('正文');
 const drafts=recordFieldInput({},captureField({},first,target),'正文甲',first);
 const live=project('乙正文'),next=reconcileDrafts(drafts,live,[],{shared:true});
 assert.equal(next[key].value,'乙正文甲');assert.equal(next[key].base,'乙正文');assert.equal(next[key].conflict,false);
 assert.equal(reconcileDrafts(drafts,live)[key].conflict,true);
 const write={opId:'w',context:{kind:'wiki-field',sharedText:true,key,base:'正文',value:'正文甲'},ops:[
  {kind:'block:update',pageId:'p',id:'b',patch:{content:'正文甲'},expected:{content:'正文'}}]};
 const rebased=rebaseShared(live,write);
 assert.equal(rebased.ops[0].patch.content,'乙正文甲');
 assert.equal(rebased.context.value,'乙正文甲');
 assert.equal(rebased.ops[0].expected.content,'乙正文');
 assert.equal(write.ops[0].expected.content,'正文');
});
test('concurrent board operations preserve each author, change only affected fields, and keep remote order',()=>{
 const note=(id,text,x=0)=>({id,kind:'note',x,y:0,w:160,h:130,text});
 const board=(...elements)=>({version:1,elements});
 const a=note('a','初'),b=note('b','B'),c=note('c','C'),d=note('d','D');
 const merged=mergeBoard(board(a,b),board(b,{...a,text:'新初'},c),board({...a,x:48,text:'初稿'},b,d));
 assert.deepEqual(merged,board(b,note('a','新初稿',48),c,d));
 assert.deepEqual(mergeBoard(board(a,b),board({...a,x:30},b),board({...a,x:12},b)),board({...a,x:42},b));
 assert.deepEqual(mergeBoard(board(a,b),board(a),board({...a,x:1},b)),board({...a,x:1}));
});
