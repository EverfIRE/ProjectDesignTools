import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalProject} from '../public/wiki-demo.js';
import {createSmartDocument} from '../public/core/smart-document.js';
import {applyOperations} from '../public/core/operations.js';
const api=await import('../public/smart-document-creation.js').catch(()=>({}));
function fixture(persist){const project=createLocalProject(),session={project,authoritative:structuredClone(project),writable:true,isShared:false,activeLocalProjectId:project.id,workspace:{workspaceId:'folder'},pending:[],status:'local'};let submitted=[];const create=api.createSmartDocumentCreator({session,persist:async ops=>{submitted.push(ops);return persist(ops,session,submitted.length);}});return {session,create,submitted,payload:{document:createSmartDocument(),title:'用户转换标题'}};}
test('pending smart conversion keeps one plan and completes on authoritative ACK without a second creation',async()=>{
 const h=fixture(async(ops,session)=>{session.project=applyOperations(session.project,ops);session.pending=[{opId:'conversion'}];session.status='saving';return {status:'pending',requestId:'conversion'};});
 await assert.rejects(h.create(h.payload),error=>error.code==='SAVE_PENDING');await assert.rejects(h.create(h.payload),error=>error.code==='SAVE_PENDING');assert.equal(h.submitted.length,1);
 h.session.authoritative=structuredClone(h.session.project);h.session.pending=[];h.session.status='synced';const result=await h.create(h.payload);assert.equal(result.status,'saved');assert.equal(h.submitted.length,1);assert.equal(h.session.project.resources.length,1);assert.equal(h.session.project.pages.length,1);
});
test('editing the preview cannot acknowledge old converted content as a new creation',async()=>{
 const h=fixture(async(ops,session)=>{session.project=applyOperations(session.project,ops);session.pending=[{opId:'conversion'}];session.status='saving';return {status:'pending',requestId:'conversion'};});await assert.rejects(h.create(h.payload));
 const changed={...h.payload,title:'后来修改的名称'};await assert.rejects(h.create(changed),error=>error.code==='SAVE_PENDING');h.session.authoritative=structuredClone(h.session.project);h.session.pending=[];h.session.status='synced';await assert.rejects(h.create(changed),/已创建|原转换/);assert.equal(h.submitted.length,1);
});
test('a rejected conversion retries its captured IDs while a switched session never resubmits',async()=>{
 const h=fixture(async(ops,session,count)=>{if(count===1)throw Error('存储失败');session.project=applyOperations(session.project,ops);session.authoritative=structuredClone(session.project);return {status:'saved'};});await assert.rejects(h.create(h.payload),/存储失败/);const result=await h.create(h.payload);assert.equal(result.status,'saved');assert.equal(h.submitted[0][0].resource.id,h.submitted[1][0].resource.id);assert.equal(h.submitted[0][1].page.id,h.submitted[1][1].page.id);
 const other=fixture(async()=>({status:'pending',requestId:'conversion'}));await assert.rejects(other.create(other.payload));other.session.workspace={workspaceId:'other'};await assert.rejects(other.create(other.payload),/工程|工作空间/);assert.equal(other.submitted.length,1);
});
