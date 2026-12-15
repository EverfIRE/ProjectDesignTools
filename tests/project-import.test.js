import test from 'node:test';
import assert from 'node:assert/strict';
import {createProjectImportController, projectSwitchBlocker, validateImportFields} from '../public/project-import.js';

const file={name:'project.zip',size:1024};
const summary={name:'项目',sourceProjectId:'POLD',sourceRevision:4,pages:2,archivedPages:1,documents:2,assets:3,mediaBytes:1000,homeModules:6,externalReferences:0};
const job={importId:'i_one',token:'import-owner',expiresAt:Date.now()+600000,summary};
const result={project:{id:'PNEW',name:'恢复项目'},token:'session-token',clientId:'client',nickname:'小陈',role:'editor'};
const fields={name:'恢复项目',nickname:'小陈',password:'editor-pass',confirmPassword:'editor-pass',readerPassword:'reader-pass'};
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
function harness(overrides={}){
 const saved=[],events=[],completed=[],removed=[];
 const transport={upload:async()=>job,commit:async()=>result,status:async()=>({state:'ready',summary,expiresAt:job.expiresAt}),remove:async value=>removed.push(value.importId),...overrides};
 const controller=createProjectImportController({transport,save:value=>saved.push(structuredClone(value)),onChange:value=>events.push(value),onComplete:(value,meta)=>completed.push({value,meta})});
 return {controller,transport,saved,events,completed,removed};
}

test('ZIP upload exposes real phases and persists only its resumable ticket',async()=>{
 const h=harness({upload:async(_file,{onProgress})=>{onProgress({loaded:512,total:1024,stage:'uploading'});onProgress({loaded:1024,total:1024,stage:'checking'});return job;}});
 await h.controller.upload(file);
 assert.equal(h.controller.snapshot().phase,'ready');
 assert.deepEqual(h.controller.snapshot().summary,summary);
 assert.ok(h.events.some(x=>x.phase==='uploading'&&x.loaded===512));
 assert.ok(h.events.some(x=>x.phase==='checking'));
 assert.deepEqual(Object.keys(h.saved.at(-1)).sort(),['expiresAt','fileName','importId','token']);
 assert.equal(h.controller.snapshot().token,undefined);
});

test('cancelled and superseded upload replies are cleaned without replacing the current preview',async()=>{
 const first=deferred(),second=deferred(),firstStarted=deferred(),secondStarted=deferred();let calls=0;
 const h=harness({upload:()=>{if(++calls===1){firstStarted.resolve();return first.promise;}secondStarted.resolve();return second.promise;}});
 const a=h.controller.upload(file);await firstStarted.promise;await h.controller.cancel();
 const b=h.controller.upload({...file,name:'second.zip'});await secondStarted.promise;
 first.resolve(job);await a;
 assert.equal(h.controller.snapshot().phase,'uploading');
 assert.ok(h.removed.includes('i_one'));
 second.resolve({...job,importId:'i_two'});await b;
 assert.equal(h.controller.snapshot().fileName,'second.zip');
 assert.equal(h.saved.at(-1).importId,'i_two');
});

test('one commit remains in flight and cannot be cancelled into a duplicate project',async()=>{
 const completion=deferred();let calls=0;
 const h=harness({commit:()=>{calls++;return completion.promise;}});
 await h.controller.upload(file);
 const one=h.controller.commit(fields),two=h.controller.commit(fields);
 assert.equal(calls,1);assert.equal(await h.controller.cancel(),false);
 completion.resolve(result);await Promise.all([one,two]);
 assert.equal(h.controller.snapshot().phase,'complete');assert.equal(h.completed.length,1);
 assert.equal(h.controller.getResult().project.id,'PNEW');
 assert.ok(h.saved.every(x=>!JSON.stringify(x).includes('editor-pass')));
});

test('a lost commit response retains the ticket and queries the completed project without resubmitting a password',async()=>{
 let commitCalls=0,statusCalls=0;
 const h=harness({commit:async()=>{commitCalls++;throw new TypeError('Failed to fetch');},status:async()=>{statusCalls++;return {state:'complete',summary,result,expiresAt:job.expiresAt};}});
 await h.controller.upload(file);await h.controller.commit(fields);
 assert.equal(h.controller.snapshot().phase,'uncertain');assert.equal(await h.controller.cancel(),false);
 await h.controller.recheck();
 assert.equal(h.controller.snapshot().phase,'complete');assert.equal(commitCalls,1);assert.equal(statusCalls,1);assert.equal(h.completed.length,1);
});

test('refresh can recover a successful import using only the stored ticket',async()=>{
 const h=harness({status:async()=>({state:'complete',summary,result,expiresAt:job.expiresAt})});
 await h.controller.resume({importId:job.importId,token:job.token,expiresAt:job.expiresAt,fileName:file.name});
 assert.equal(h.controller.getResult().project.id,'PNEW');assert.equal(h.completed[0].meta.resumed,true);
});

test('a definite validation failure permits editing the form and safely retrying the same import',async()=>{
 let attempts=0;
 const h=harness({commit:async()=>{if(++attempts===1)throw Object.assign(new Error('密码太短'),{status:400,code:'INVALID_INPUT'});return result;}});
 await h.controller.upload(file);await h.controller.commit(fields);
 assert.equal(h.controller.snapshot().phase,'ready');assert.match(h.controller.snapshot().error,/密码/);
 await h.controller.commit(fields);assert.equal(h.controller.snapshot().phase,'complete');
});

test('expired import tickets require a new backup selection and do not issue a commit',async()=>{
 const h=harness({status:async()=>{throw Object.assign(new Error('导入会话已过期'),{status:404});}});
 await h.controller.resume({importId:job.importId,token:job.token,expiresAt:job.expiresAt,fileName:file.name});
 assert.equal(h.controller.snapshot().phase,'failed');assert.equal(h.saved.at(-1),null);assert.equal(h.completed.length,0);
});

test('password confirmation and both access-password limits are checked before sending',()=>{
 assert.throws(()=>validateImportFields({...fields,confirmPassword:'different'}),/不一致/);
 assert.throws(()=>validateImportFields({...fields,readerPassword:'short'}),/阅读密码/);
 assert.throws(()=>validateImportFields({...fields,nickname:' '.repeat(3)}),/昵称/);
 const value=validateImportFields({...fields,name:' 恢复项目 ',nickname:' 小陈 '});
 assert.equal(value.name,'恢复项目');assert.equal(value.nickname,'小陈');assert.equal(value.confirmPassword,undefined);
});

test('opening an imported project never discards page/home drafts, uploads or unacknowledged changes',()=>{
 const clean={pending:[],status:'synced'};
 assert.equal(projectSwitchBlocker(clean),null);
 assert.match(projectSwitchBlocker({...clean,pending:[{}]}),/同步/);
 assert.match(projectSwitchBlocker(clean,{drafts:{a:{conflict:true}}}),/草稿/);
 assert.match(projectSwitchBlocker(clean,{homeDraft:{base:{title:'a'},value:{title:'b'}}}),/首页/);
 assert.match(projectSwitchBlocker(clean,{uploading:true}),/上传/);
 assert.match(projectSwitchBlocker({...clean,status:'local-unsaved'}),/本机/);
});

test('cancelling while the previous ticket is being deleted cannot revive a selected upload',async()=>{
 const deletion=deferred(),names=[];
 const h=harness({upload:async value=>{names.push(value.name);return {...job,importId:value.name};},remove:value=>value.importId==='project.zip'?deletion.promise:Promise.resolve()});
 await h.controller.upload(file);
 const pending=h.controller.upload({...file,name:'replacement.zip'});
 await h.controller.cancel();deletion.resolve();await pending;
 assert.equal(h.controller.snapshot().phase,'idle');assert.deepEqual(names,['project.zip']);
});
