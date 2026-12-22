import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {projectURL,projectShareURL} from '../public/project-navigation.js';
import {captureResourceSession,matchesResourceSession} from '../public/resource-actions.js';
import {renderWikiSidebar} from '../public/wiki-frame.js';
import {waitForGraphNavigationWrites,readPageEditContext,pageEditState,capturePageEditContext,writePageEditContext} from '../public/page-edit-context.js';
import {makeId} from '../public/core/graph.js';

// Execute the actual app handlers with browser/session boundaries supplied.
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
function section(start,end){
 const a=app.indexOf(start),b=app.indexOf(end,a);
 assert.ok(a>=0&&b>a,`missing application handler: ${start}`);
 return app.slice(a,b);
}
const pages=section('function graphPageForDocument(','function renderProjectNavigation(');
const navigation=section('function renderProjectNavigation(','function renderNavigationFooter(');
const menus=section('function graphContextLink(','async function leaveGraph(');
const leave=section('async function leaveGraph(','async function handoffResourceAction(');
const switchDocument=section('function switchDoc(','function setInspector(');
const graphAccess=section('function graphProject(','function readHomeGraphDraft(')+section('const isHomeDraftGraph=','const doc=');
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};

function project(){
 return {id:'PROJECT',name:'工程',documents:[
  {id:'doc_one',name:'图一',mode:'graph',source:'',graph:{nodes:[],edges:[],groups:[]}},
  {id:'doc_two',name:'图二',mode:'graph',source:'',graph:{nodes:[],edges:[],groups:[]}},
 ],pages:[
  {id:'parent',title:'上级',parentId:null,blocks:[],archived:false},
  {id:'typed_one',title:'图页一',parentId:'parent',kind:'graph',docId:'doc_one',blocks:[],archived:false},
  {id:'typed_alias',title:'图页二',parentId:'parent',kind:'graph',docId:'doc_one',blocks:[],archived:false},
  {id:'typed_two',title:'其他图',parentId:null,kind:'graph',docId:'doc_two',blocks:[],archived:false},
  {id:'plain',title:'普通页',parentId:null,blocks:[],archived:false},
  {id:'archived',title:'归档',parentId:null,kind:'graph',docId:'doc_one',blocks:[],archived:true},
 ]};
}
function element(){
 const classes=new Set();
 return {dataset:{},hidden:false,innerHTML:'',href:'',readOnly:false,focused:0,
  classList:{add:name=>classes.add(name),remove:name=>classes.delete(name),contains:name=>classes.has(name)},
  focus(){this.focused++;},classes};
}
function target({sidebar=false,pageId='',native=false,canvas=false}={}){
 const row=pageId?{dataset:{treePage:pageId}}:null;
 return {closest(selector){
  if(selector==='#workspace-sidebar')return sidebar?{}:null;
  if(selector==='.main-shell')return sidebar?null:{};
  if(selector==='[data-tree-page]')return row;
  if(selector==='.graph-svg')return canvas?{getBoundingClientRect:()=>({left:0,top:0,width:800,height:600})}:null;
  if(selector.includes('#minimap')&&native)return {};
  return null;
 }};
}
function fixture({shared=false,writable=true,pageId='typed_alias',savedReturn='#/page/typed_alias'}={}){
 const model=project();
 const session={project:model,workspace:{workspaceId:'workspace_one'},isShared:shared,
  activeLocalProjectId:shared?null:model.id,room:shared?{projectId:model.id,clientId:'client_one',token:'private-token'}:null,
  writable,pending:[],inflight:null,blocked:false,status:shared?'synced':'local',
  storageKey:key=>key,async flushLocalWrites(){}};
 const location={origin:'https://wenshu.example',pathname:'/graph.html',search:`?${shared?'project':'local'}=PROJECT&doc=doc_one${pageId?'&page='+pageId:''}`,href:''};
 location.href=location.origin+location.pathname+location.search;
 const nodes=Object.fromEntries(['#workspace-sidebar','#wiki-return','.brand','#menu','#code-editor','#editor-grid'].map(key=>[key,element()]));
 const events={fits:0,zooms:[],resources:0,added:0,inspector:[],copied:[],persisted:0,finished:0,titles:[],closed:0,authorPanelsClosed:0,presence:0};
 const state={modal:false};
 const scope={session,location,URL,URLSearchParams,projectURL,projectShareURL:(session,options)=>projectShareURL(session,options,location.origin),captureResourceSession,matchesResourceSession,renderWikiSidebar,waitForGraphNavigationWrites,readPageEditContext,pageEditState,
  activeDocId:'doc_one',currentProjectId:model.id,homeDraftDocument:null,view:'canvas',navigationCollapsed:new Set(),projectManager:{busy:false},
  clipboard:null,
  finishTitle:save=>events.titles.push(save),
  canvas:{editing:false,gesture:null,getPoint:event=>({x:event.clientX,y:event.clientY}),view:{zoom:1},fit:()=>{events.fits++;},zoom:amount=>events.zooms.push(amount),finishEditing:()=>{events.finished++;},clear(){}},
  doc:()=>session.project.documents.find(item=>item.id===scope.activeDocId),
  graph:()=>scope.doc().graph,
  $:selector=>nodes[selector],icon:()=>'',renderNavigationFooter(){},
  document:{querySelector:selector=>selector==='dialog[open]'?(state.modal?{}:null):nodes[selector],body:element()},
  localStorage:{getItem:()=>null},sessionStorage:{getItem:()=>savedReturn},
  resourceAccess:{open:()=>{events.resources++;return true;}},
  contextMenus:{close:()=>{events.closed++;}},
  graphAuthors:{close:()=>{events.authorPanelsClosed++;}},
  setView:value=>{scope.view=value;},setInspector:value=>events.inspector.push(value),
  addNode:()=>{events.added++;},sourceFor:d=>`source:${d.id}`,copyText:(text,message)=>{events.copied.push({text,message});},
  innerWidth:1200,window:{innerWidth:1200,history:{replaceState(_state,_title,url){location.href=String(url);location.search=new URL(url).search;}}},
  persistDrafts:()=>{events.persisted++;return true;},renderProject(){},sendPresence:()=>{events.presence++;},
  selection:[],selectedEdge:null,history:[],redo:[],initialFit:false,lastGraph:'',
 };
 vm.runInNewContext(graphAccess+pages+navigation+menus+leave+switchDocument+'\nthis.api={graphPageForDocument,graphReturnPageId,activeGraphPage,renderProjectNavigation,resolveGraphContextMenu,switchDoc};',scope);
 return {scope,session,location,nodes,events,state,api:scope.api,menu:options=>scope.api.resolveGraphContextMenu(target(options),{type:'contextmenu',button:2,clientX:100,clientY:100})};
}
const action=(menu,id)=>menu.items.find(item=>item?.id===id);

test('typed graph context prefers an eligible URL page and falls back only to an active matching document',()=>{
 const h=fixture(),p=h.session.project,before=structuredClone(p);
 assert.equal(h.api.graphPageForDocument(p,'doc_one','typed_alias').id,'typed_alias');
 for(const requested of ['plain','typed_two','archived','missing',''])assert.equal(h.api.graphPageForDocument(p,'doc_one',requested).id,'typed_one');
 assert.equal(h.api.graphPageForDocument(p,'missing','typed_one'),undefined);
 assert.deepEqual(p,before);
});

test('return navigation skips the active typed page and same-document aliases without losing valid sources',()=>{
 const h=fixture(),p=h.session.project,current=h.api.activeGraphPage();
 for(const saved of ['#/page/typed_alias','#/page/typed_one','', '#/page/missing', '#/page/%ZZ'])assert.equal(h.api.graphReturnPageId(p,current,saved),'parent');
 assert.equal(h.api.graphReturnPageId(p,current,'#/page/plain'),'plain');
 assert.equal(h.api.graphReturnPageId(p,current,'#/page/typed_two'),'typed_two');
 p.pages.find(item=>item.id==='parent').archived=true;
 assert.equal(h.api.graphReturnPageId(p,current,'#/page/typed_alias'),'');
 current.parentId=current.id;
 assert.equal(h.api.graphReturnPageId(p,current,'#/page/typed_alias'),'');
});

test('graph navigation renders the existing page tree with the correct active row and guarded parent link',()=>{
 const h=fixture();h.api.renderProjectNavigation();
 assert.match(h.nodes['#workspace-sidebar'].innerHTML,/class="tree-row active" data-tree-page="typed_alias"/);
 assert.doesNotMatch(h.nodes['#workspace-sidebar'].innerHTML,/class="tree-row active" data-tree-page="typed_one"/);
 assert.equal(h.nodes['#wiki-return'].href,'/?local=PROJECT#/page/parent');
 assert.equal(h.nodes['.brand'].href,'/?local=PROJECT#/home');
});

for(const hash of ['#/home','#/page/plain','#/search'])test(`graph return uses the captured source ${hash} ahead of its typed-page parent`,async()=>{
 const h=fixture(),values=new Map(),storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};h.scope.sessionStorage=storage;
 const context=capturePageEditContext(h.session,{mode:'edit',homeEditing:hash==='#/home',pageId:hash==='#/page/plain'?'plain':'',query:'查找词'},{hash,scrollTop:173});writePageEditContext(storage,h.session,context);
 h.location.href+='&returnContext='+context.id;h.location.search=new URL(h.location.href).search;h.api.renderProjectNavigation();
 const destination=new URL(h.nodes['#wiki-return'].href,h.location.origin);assert.equal(destination.hash,hash);assert.equal(destination.searchParams.get('resumeContext'),context.id);
 const menu=h.menu();await action(menu,'return').run(menu.source);assert.equal(new URL(h.location.href).hash,hash);assert.equal(new URL(h.location.href).searchParams.get('resumeContext'),context.id);
});

test('an archived source falls back to a valid parent without replaying its edit context',()=>{
 const h=fixture(),values=new Map(),storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};h.scope.sessionStorage=storage;
 const context=capturePageEditContext(h.session,{mode:'edit',pageId:'plain'},{hash:'#/page/plain'});writePageEditContext(storage,h.session,context);
 h.location.href+='&returnContext='+context.id;h.session.project.pages.find(page=>page.id==='plain').archived=true;h.api.renderProjectNavigation();
 const destination=new URL(h.nodes['#wiki-return'].href,h.location.origin);assert.equal(destination.hash,'#/page/parent');assert.equal(destination.searchParams.has('resumeContext'),false);
});

test('document switching carries a matching typed page and removes obsolete page context for standalone documents',()=>{
 const h=fixture();h.api.switchDoc('doc_two');
 assert.equal(new URL(h.location.href).searchParams.get('page'),'typed_two');
 assert.equal(new URL(h.location.href).searchParams.get('doc'),'doc_two');
 h.session.project.documents.push({id:'standalone',name:'Standalone',mode:'graph',graph:{}});
 h.api.switchDoc('standalone');
 assert.equal(new URL(h.location.href).searchParams.has('page'),false);
 assert.equal(h.events.closed,2);
 assert.equal(h.events.authorPanelsClosed,2);
 assert.deepEqual(h.events.titles,[true,true]);
});

test('graph shell menus execute actual view, source, clipboard and resource actions',()=>{
 const h=fixture(),menu=h.menu();
 assert.equal(menu.source.docId,'doc_one');assert.equal(menu.source.pageId,'typed_alias');assert.equal(menu.isCurrent(menu.source),true);
 action(menu,'fit').run(menu.source);action(menu,'zoom-in').run(menu.source);action(menu,'zoom-out').run(menu.source);
 action(menu,'source').run(menu.source);action(menu,'copy-source').run(menu.source);action(menu,'resources').run(menu.source);action(menu,'add-node').run(menu.source);
 assert.equal(h.events.fits,1);assert.deepEqual(h.events.zooms,[1.2,1/1.2]);
 assert.deepEqual(h.events.inspector,['code']);assert.equal(h.nodes['#code-editor'].focused,1);
 assert.equal(h.events.copied[0].text,'source:doc_one');assert.equal(h.events.resources,1);assert.equal(h.events.added,1);
 action(menu,'copy-link').run(menu.source);
 const url=new URL(h.events.copied.at(-1).text);
 assert.equal(url.searchParams.get('doc'),'doc_one');assert.equal(url.searchParams.get('page'),'typed_alias');assert.equal(url.searchParams.get('local'),'PROJECT');
});

test('readers keep navigation, source viewing, copy and view controls without mutation actions',()=>{
 const h=fixture({shared:true,writable:false}),menu=h.menu();
 assert.equal(action(menu,'add-node'),undefined);assert.equal(action(h.menu({sidebar:true}),'new-page'),undefined);
 assert.equal(action(menu,'source').label,'查看源码');action(menu,'source').run(menu.source);
 assert.equal(h.nodes['#code-editor'].readOnly,true);assert.equal(h.events.added,0);
 action(menu,'copy-link').run(menu.source);
 assert.match(h.events.copied[0].text,/project=PROJECT/);assert.doesNotMatch(h.events.copied[0].text,/private-token|client_one/);
});

test('page-tree menus act on the clicked page while preserving the active graph identity',async()=>{
 const h=fixture(),menu=h.menu({sidebar:true,pageId:'plain'});
 assert.equal(menu.source.targetPageId,'plain');assert.equal(menu.source.docId,'doc_one');
 action(menu,'copy-link').run(menu.source);assert.equal(h.events.copied[0].text,'https://wenshu.example/?local=PROJECT&view=read#/page/plain');
 await action(menu,'open-page').run(menu.source);
 assert.equal(h.location.href,'https://wenshu.example/?local=PROJECT#/page/plain');assert.equal(h.events.persisted,2);
});

test('canvas menus are scoped to editable graph views and leave the minimap, gestures and dialogs alone',()=>{
 const h=fixture();assert.equal(h.menu({native:true}),null);
 const canvasMenu=h.menu({canvas:true});assert.equal(canvasMenu.label,'画布操作');
 assert.ok(action(canvasMenu,'router-insert'));assert.ok(action(canvasMenu,'group-create'));
 assert.equal(action(fixture({writable:false}).menu({canvas:true}),'router-insert'),undefined);
 h.state.modal=true;assert.equal(h.menu(),null);assert.equal(h.menu({canvas:true}),null);h.state.modal=false;
 h.scope.projectManager.busy=true;assert.equal(h.menu(),null);h.scope.projectManager.busy=false;
 h.scope.canvas.gesture={};assert.equal(h.menu(),null);
});

for(const change of ['document','workspace','storage','connection','page-binding','archived-target','view'])test(`graph context rejects ${change} changes instead of acting on a later source`,()=>{
 const h=fixture({shared:change==='connection'}),menu=h.menu({sidebar:true,pageId:'typed_two'});
 if(change==='document')h.scope.activeDocId='doc_two';
 if(change==='workspace')h.session.workspace.workspaceId='workspace_two';
 if(change==='storage')h.session.activeLocalProjectId='another_record';
 if(change==='connection')h.session.room.clientId='client_two';
 if(change==='page-binding')h.session.project.pages.find(item=>item.id==='typed_two').docId='doc_one';
 if(change==='archived-target')h.session.project.pages.find(item=>item.id==='typed_two').archived=true;
 if(change==='view')h.scope.view='preview';
 assert.equal(menu.isCurrent(menu.source),false);
 assert.throws(()=>action(menu,'copy-link').run(menu.source),/改变|权限|失效/);assert.equal(h.events.copied.length,0);
});

test('permission is checked again for edit-source and node creation after the menu opens',()=>{
 const h=fixture(),menu=h.menu();h.session.writable=false;
 for(const id of ['source','add-node']){
  assert.equal(action(menu,id).enabled(menu.source),false);
  assert.throws(()=>action(menu,id).run(menu.source),/权限|改变/);
 }
 assert.equal(h.events.added,0);assert.deepEqual(h.events.inspector,[]);
 assert.equal(action(menu,'copy-link').enabled(menu.source),true);
});

for(const change of ['document','archived-target','permission'])test(`menu navigation revalidates ${change} after waiting for draft storage`,async()=>{
 const h=fixture(),gate=deferred();h.session.flushLocalWrites=()=>gate.promise;
 const menu=h.menu({sidebar:true,...(change==='permission'?{}:{pageId:'plain'})}),original=h.location.href;
 const pending=action(menu,change==='permission'?'new-page':'open-page').run(menu.source);
 if(change==='document')h.scope.activeDocId='doc_two';
 if(change==='archived-target')h.session.project.pages.find(item=>item.id==='plain').archived=true;
 if(change==='permission')h.session.writable=false;
 gate.resolve();await assert.rejects(pending,/改变|权限|失效/);
 assert.equal(h.location.href,original);
});

for(const writable of [false,true])test(`${writable?'editable':'read-only'} source fields preserve their keyboard editing permissions`,()=>{
 const h=fixture({writable}),handlers={},editor=h.nodes['#code-editor'];
 editor.addEventListener=(name,listener)=>{handlers[name]=listener;};
 editor.readOnly=!writable;editor.value='source';editor.selectionStart=0;editor.selectionEnd=0;
 editor.setRangeText=value=>{editor.value=value+editor.value;};
 editor.dispatchEvent=event=>handlers[event.type]?.(event);
 Object.assign(h.scope,{Event,makeId,codeDrafts:{},fingerprint:()=> 'saved',renderCodeState(){}});
 vm.runInNewContext(section('function setSourceDraft(','function sourceSubmission(')+section("$('#code-editor').addEventListener('input',","$('#import-file').addEventListener('change',"),h.scope);
 const event={key:'Tab',target:editor,preventDefault(){this.defaultPrevented=true;}};
 handlers.keydown(event);
 assert.equal(!!event.defaultPrevented,writable);
 assert.equal(editor.value,writable?'  source':'source');
 assert.equal(Object.keys(h.scope.codeDrafts).length,writable?1:0);
 const draftsBefore=JSON.stringify(h.scope.codeDrafts);h.session.writable=false;editor.value='later input';handlers.input();
 assert.equal(JSON.stringify(h.scope.codeDrafts),draftsBefore,'permission loss cannot create or change a draft');
});
