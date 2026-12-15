import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resourcePresence} from '../server/resource-presence.js';
import {ProjectSession} from '../public/session.js';
import {watchResourcePresence,sourceKey} from '../public/resource-presence.js';
import {rebaseShared} from '../public/collaboration.js';
import {createWorkbook} from '../public/core/spreadsheet.js';

const sheet={id:'sheet',columnCount:12,rowCount:30};
const grid={type:'spreadsheet',id:'budget',workbook:{sheets:[sheet]}};
const table={id:'table',views:[{id:'main'}],records:[{id:'row'}],fields:[{id:'col'}]};
const smart={type:'smartTable',id:'tasks',smartTable:{tables:[table]}};
const project={resources:[grid,smart],documents:[{id:'flow'}],home:{modules:[{id:'module',block:grid}]},
 pages:[{id:'article',blocks:[smart]},{id:'hidden',archived:true,blocks:[grid]}]};
const shared={surface:'spreadsheet',sourceKey:'resource:budget',row:7,col:6,sheetId:'sheet',editing:true};
test('resource positions use project identities and valid coordinates and never echo input',()=>{
 const presence=(data,role='editor')=>resourcePresence({...shared,...data},project,role);
 assert.deepEqual(presence({formula:'private',value:'draft text',control:'other',role:'editor'},'reader'),
  {...shared,resourceId:'budget',endRow:7,endCol:6,editing:false});
 for(const change of [{endCol:12},{col:-1},{row:2.2},{endRow:3},{endRow:30},{col:'5'}]){
  assert.deepEqual(presence(change),{surface:'spreadsheet',sourceKey:shared.sourceKey,resourceId:'budget',sheetId:'sheet'});
 }
 assert.equal(presence({sheetId:'other'}).editing,undefined);
 assert.equal(presence({sourceKey:'home:module:budget'}).editing,true);
 for(const sourceKey of ['home:module:foo','resource:tasks','doc:flow','resource:none','page:hidden:budget','resource:budget:1','__proto__'])
  assert.deepEqual(presence({sourceKey}),{surface:'workspace'});
 assert.deepEqual(presence({surface:'library',sourceKey:'resource:removed'}),{surface:'library'});
 assert.equal(presence({surface:'article'}),null);
});
test('smart and detail scopes validate location metadata and respect the actual socket role',()=>{
 const peer={surface:'smartTable',sourceKey:'page:article:tasks',tableId:'table',viewId:'main',recordId:'row',fieldId:'col',editing:true};
 assert.deepEqual(resourcePresence({...peer,text:'unsaved'},project,'editor'),peer);
 const stale=resourcePresence({...peer,recordId:'missing'},project,'editor');
 assert.equal(stale.recordId,undefined);assert.equal(stale.editing,undefined);
 const detail={surface:'detail',sourceKey:'doc:flow',control:'curve:a:expression',editing:true};
 assert.deepEqual(resourcePresence({...detail,password:'private'},project,'reader'),{...detail,editing:false});
 assert.equal(resourcePresence({...detail,control:'<input>'},project,'editor').control,undefined);
 assert.equal(sourceKey({pageId:'article',blockId:'ref',resourceId:'budget'}),'resource:budget');
});
test('nested presence restores the previous editor and ignores late events from an old room',()=>{
 const session=new ProjectSession(),sent=[];
 session.room={clientId:'a'};session.project=project;session.status='synced';
 session.socket={readyState:WebSocket.OPEN,send:packet=>sent.push(JSON.parse(packet)),close(){}};
 const next=action=>{session.lastPresence=0;action();return sent.at(-1);};
 next(()=>session.sendPresence({surface:'home'}));
 let a;
 const outer=next(()=>{a=watchResourcePresence({session,resourceId:'budget',surface:'spreadsheet'});});
 assert.equal(outer.sourceKey,'resource:budget');
 let b;next(()=>{b=watchResourcePresence({session,surface:'library'});});
 next(()=>a.publish({row:3,col:1,sheetId:'sheet'}));
 assert.equal(sent.at(-1).surface,'library');
 assert.equal(next(()=>b.destroy()).row,3);
 assert.equal(next(()=>a.destroy()).surface,'home');
 const old=session.claimPresence();session.room={clientId:'b'};
 const n=sent.length;old.send({surface:'home'});old.release();
 assert.equal(sent.length,n);
 let updates=0;const unsubscribe=session.observeCollaboration({onPeers:peers=>{assert.deepEqual(peers,[]);updates++;}});
 session.peers=[{clientId:'other'}];session.disconnect();unsubscribe();
 assert.equal(updates,1);assert.equal(session.collaborationObservers.size,0);
});
test('whole workbook updates remain conditional unless an editor explicitly requests a merge',()=>{
 const base=createWorkbook(),mine=structuredClone(base),remote=structuredClone(base);
 mine.sheets[0].cells.A1={value:'mine'};remote.sheets[0].cells.B1={value:'remote'};
 const project={resources:[{id:'budget',workbook:remote}]};
 const item={id:'op_one',ops:[{kind:'resource:update',resourceId:'budget',expected:{workbook:base,name:'original'},patch:{workbook:mine}}]};
 assert.equal(rebaseShared(project,item),item);
 const merged=rebaseShared(project,{...item,context:{sharedWorkbook:true}});
 assert.equal(merged.id,item.id);assert.deepEqual(merged.ops[0].expected,{workbook:remote,name:'original'});
 assert.deepEqual(merged.ops[0].patch.workbook.sheets[0].cells,{A1:{value:'mine'},B1:{value:'remote'}});
 assert.deepEqual(mine.sheets[0].cells,{A1:{value:'mine'}});
});
