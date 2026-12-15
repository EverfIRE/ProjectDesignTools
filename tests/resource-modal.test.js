import test from 'node:test';
import assert from 'node:assert/strict';
import {captureResourceModal} from '../public/resource-modal.js';

test('late save completion cannot close a replaced dialog, navigate a new view, or cross sessions',async()=>{
 for(const change of ['cancel','replace','navigate','workspace','connection']){
  const dialog={open:true},control={isConnected:true,closest:()=>dialog};
  const session={project:{id:'project_one'},workspace:{workspaceId:'workspace_one'},isShared:true,room:{clientId:'client_one'}};
  let view='#/page/one',release,reacted=false;
  const current=captureResourceModal(control,session,()=>view);
  const saved=new Promise(resolve=>{release=resolve;});
  const completion=(async()=>{await saved;if(current())reacted=true;})();
  if(change==='cancel')dialog.open=false;
  if(change==='replace')control.isConnected=false;
  if(change==='navigate')view='#/page/two';
  if(change==='workspace')session.workspace={workspaceId:'workspace_two'};
  if(change==='connection')session.room={clientId:'client_two'};
  release();await completion;assert.equal(reacted,false,change);
 }
});

test('its original live modal can react after project data is saved',()=>{
 const control={isConnected:true,closest:()=>({open:true})},session={project:{id:'project_one'},workspace:{workspaceId:'workspace_one'},isShared:false,activeLocalProjectId:'local_one'};
 const current=captureResourceModal(control,session,()=> '#/resource/one');
 session.project={id:'project_one',name:'saved data'};
 assert.equal(current(),true);
});
