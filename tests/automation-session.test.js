import test from 'node:test';
import assert from 'node:assert/strict';
import { commitAutomation } from '../public/automation-session.js';
import { ProjectSession } from '../public/session.js';
import { createDemoProject } from '../public/wiki-demo.js';

function store(fail=false){const data=new Map();return {getItem:key=>data.get(key)??null,setItem:(key,value)=>{if(fail)throw new Error('quota');data.set(key,value);},removeItem:key=>data.delete(key)};}

test('automation waits for the actual local persistence outcome and keeps the existing callback',async()=>{
  globalThis.localStorage=store();globalThis.sessionStorage=store();
  const outcomes=[],session=new ProjectSession({onOutcome:value=>outcomes.push(value)});
  session.loadLocal(createDemoProject());
  const response=await commitAutomation({session,ops:[{kind:'project:rename',name:'自动资料'}]});
  assert.equal(response.status,'saved');assert.equal(response.savedTo,'browser');assert.equal(outcomes.length,1);
  assert.equal(JSON.parse(localStorage.getItem('linkweave:local:v1')).name,'自动资料');
});

test('local storage failure is rejected and never reported saved',async()=>{
  globalThis.localStorage=store();globalThis.sessionStorage=store();
  const session=new ProjectSession();session.loadLocal(createDemoProject());globalThis.localStorage=store(true);
  await assert.rejects(commitAutomation({session,ops:[{kind:'project:rename',name:'未保存'}]}),error=>error.code==='SAVE_REJECTED');
  assert.equal(session.status,'local-unsaved');
});

test('shared bridge reports pending on timeout and preserves the queued mutation',async()=>{
  globalThis.localStorage=store();globalThis.sessionStorage=store();
  const session=new ProjectSession();session.loadLocal(createDemoProject());
  session.room={projectId:'room',clientId:'client',role:'editor',nickname:'AI',token:'not-disclosed'};
  const result=await commitAutomation({session,ops:[{kind:'project:rename',name:'等待同步'}],timeoutMs:5});
  assert.equal(result.status,'pending');assert.equal(session.pending.length,1);
  assert.ok(!JSON.stringify(result).includes('not-disclosed'));
});

test('shared bridge resolves only its own outcome and observes server rejection',async()=>{
  globalThis.localStorage=store();globalThis.sessionStorage=store();
  const session=new ProjectSession();session.loadLocal(createDemoProject());
  session.room={projectId:'room',clientId:'client',role:'editor',nickname:'AI'};
  const waiting=commitAutomation({session,ops:[{kind:'project:rename',name:'受冲突保护'}]});
  const context=session.pending[0].context;
  session.callbacks.onOutcome({status:'ack',context:{automationId:'someone_else'},project:session.project});
  session.callbacks.onOutcome({status:'rejected',context,message:'实际冲突',project:session.project});
  await assert.rejects(waiting,error=>error.code==='SAVE_REJECTED'&&error.message==='实际冲突');
});
