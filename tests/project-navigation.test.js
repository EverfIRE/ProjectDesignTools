import test from 'node:test';
import assert from 'node:assert/strict';
import * as navigation from '../public/project-navigation.js';
import {createDemoProject} from '../public/wiki-demo.js';
import {applyOperations} from '../public/core/operations.js';
const {projectURL,graphDragPayload,graphEmbedOperations,pageTreeRows}=navigation;

test('shared reading and graph URLs use the configured HTTPS entry while local files retain their own origin',()=>{
 const workspace={publicUrl:'https://workspace.example.org'};
 const session={project:{id:'P_DEV'},room:{projectId:'P_DEV'},isShared:true,workspace};
 const origin='https://192.168.20.8:3210';
 assert.equal(navigation.projectShareOrigin(session,origin),workspace.publicUrl);
 assert.equal(typeof navigation.projectShareURL,'function');
 assert.equal(navigation.projectShareURL(session,{pageId:'overview'},origin).href,'https://workspace.example.org/?project=P_DEV&view=read#/page/overview');
 assert.equal(navigation.projectShareURL(session,{graph:true,docId:'doc_1'},origin).href,'https://workspace.example.org/graph.html?project=P_DEV&doc=doc_1');
 const local={project:{id:'local_one'},isShared:false,workspace};
 assert.equal(navigation.projectShareURL(local,{pageId:'overview'},origin).origin,origin);
 assert.equal(navigation.projectShareURL({...session,workspace:{publicUrl:'http://wrong.example.org'}},{},origin).origin,origin);
});

test('editor navigation carries the explicit local or server project context',()=>{
 const session={project:{id:'local_one'},isShared:false};
 assert.equal(projectURL(session,{graph:true,docId:'d_one'}),'/graph.html?local=local_one&doc=d_one');
 assert.equal(projectURL(session,{pageId:'page_one'}),'/?local=local_one#/page/page_one');
 session.isShared=true;session.room={projectId:'P_2'};
 assert.equal(projectURL(session,{route:'home'}),'/?project=P_2#/home');
});

test('page, resource and graph links keep the active domain and port when legacy publicUrl is an IP',()=>{
 const origin='https://studio.example.org:8443';
 for (const publicUrl of ['https://192.168.20.8:3210','https://[fd00::2]:3210','https://localhost:3210','http://studio.example.org']) {
  const session={project:{id:'P_DEV'},isShared:true,workspace:{publicUrl}};
  for (const options of [{pageId:'intro'},{resourceId:'sheet'},{graph:true,docId:'doc'}]) {
   assert.equal(navigation.projectShareURL(session,options,origin).origin,origin);
  }
 }
});

test('graph dragging creates a reference to the same graph, in the selected position',()=>{
 const session={project:createDemoProject(),writable:true,workspace:{workspaceId:'ws1'}};
 const page=session.project.pages[0],doc=session.project.documents[0];
 const ops=graphEmbedOperations(session,graphDragPayload(session,doc.id),page.id,{beforeId:page.blocks[0].id});
 const updated=applyOperations(session.project,ops);
 assert.equal(updated.pages[0].blocks[0].type,'diagram');assert.equal(updated.pages[0].blocks[0].docId,doc.id);
 assert.equal(updated.documents.length,session.project.documents.length);
 assert.equal(session.project.pages[0].blocks.length+1,updated.pages[0].blocks.length);
});

test('graph embedding rejects foreign projects, removed pages and read-only access',()=>{
 const session={project:createDemoProject(),writable:true,workspace:{workspaceId:'ws1'}};
 const payload=graphDragPayload(session,session.project.documents[0].id),page=session.project.pages[0].id;
 assert.throws(()=>graphEmbedOperations({...session,writable:false},payload,page),/编辑权限/);
 assert.throws(()=>graphEmbedOperations({...session,workspace:{workspaceId:'ws2'}},payload,page),/同一工程/);
 assert.throws(()=>graphEmbedOperations(session,payload,'missing'),/不存在/);
 assert.throws(()=>graphEmbedOperations(session,payload,page,{beforeId:'missing'}),/位置/);
 const first=pageTreeRows(session.project);const closed=pageTreeRows(session.project,new Set([first[0].page.id]));
 assert.ok(closed.length<=first.length);
});

test('page tree drops anchor against visible siblings and ignore cycles, missing pages and unchanged positions',()=>{
  const pages = [
    ['a',null,0],['b',null,1],['c',null,2],['child','a',0],['old','a',1,true],['next','a',2],['leaf','child',0],
  ].map(([id,parentId,order,archived=false])=>({id,parentId,order,archived}));
  const move=(id,to,where)=>navigation.pageTreeMove({pages},id,to,where);
  assert.deepEqual(move('leaf','child','after'),{kind:'page:move',pageId:'leaf',parentId:'a',beforeId:'next'});
  assert.deepEqual(move('child','b','before'),{kind:'page:move',pageId:'child',parentId:null,beforeId:'b'});
  assert.deepEqual(move('child',null,'root'),{kind:'page:move',pageId:'child',parentId:null,beforeId:null});
  for(const args of [['a','leaf','before'],['child','leaf','inside'],['a','a','inside'],['child','old','inside'],
    ['old','b','inside'],['a','missing','after'],['b','a','after'],['b','c','before'],['c',null,'root']])
    assert.equal(move(...args),null);
});
