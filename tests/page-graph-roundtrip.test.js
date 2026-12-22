import {clearVideoProgress} from '../public/board/board-video-player.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {projectURL} from '../public/project-navigation.js';
import {parseWikiTarget} from '../public/core/project-link.js';
import {resolveResource,resourceURL,captureResourceSession,matchesResourceSession} from '../public/resource-actions.js';
import {projectSwitchBlocker} from '../public/project-import.js';
import {createDefaultHome} from '../public/core/home.js';
import {beginHomeDraft,changeHomeDraft,reconcileHomeDraft,homeDraftDirty,findStagedHomeDocument} from '../public/wiki-home-drafts.js';
import {reconcileDrafts} from '../public/wiki-drafts.js';
import {isDraftWriter} from '../public/editor-draft-store.js';

const source=readFileSync(new URL('../public/wiki.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
const api=await import('../public/page-edit-context.js').catch(()=>({}));
const section=(start,end)=>{const a=source.indexOf(start),b=source.indexOf(end,a);return a<0?'':source.slice(a,b);};
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {resolve,promise};};
function memory(){const values=new Map();return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key),values};}

function fixture({home=true,dirty=true,shared=false}={}){
 const model={id:'PROJECT',name:'工作项目',home:createDefaultHome(),documents:[{id:'flow',name:'关系图',mode:'graph',graph:{nodes:[],edges:[],groups:[]}}],pages:[{id:'article',title:'说明',blocks:[{id:'diagram_one',type:'diagram',docId:'flow',caption:'原说明'}]}]};
 const session={project:model,workspace:{workspaceId:'workspace_one'},isShared:shared,activeLocalProjectId:shared?null:model.id,room:shared?{projectId:model.id,clientId:'client_one',role:'editor'}:null,
  role:'editor',writable:true,ready:true,pending:[],inflight:null,blocked:false,status:shared?'synced':'local',storageKey:key=>`workspace_one:${key}`,async flushLocalWrites(){}};
 let homeDraft=beginHomeDraft(model.id,model.home);if(dirty)homeDraft=changeHomeDraft(homeDraft,{...homeDraft.value,title:'尚未提交的首页标题'});
 const state={route:home?'home':'page',pageId:home?'':'article',resourceId:'',mode:'edit',homeEditing:home,homeDraft:home?homeDraft:null,drafts:{},selectedBlockId:home?'':'diagram_one',selectedHomeModuleId:home?'home_search':'',query:'',tag:'',homeError:''};
 if(!home&&dirty)state.drafts['article:diagram_one:caption']={pageId:'article',blockId:'diagram_one',field:'caption',value:'未解决冲突的本机文字',base:'原说明',pending:null,conflict:true};
 const hash=home?'#/home':'#/page/article';
 const location={origin:'https://wenshu.example',hash,href:`https://wenshu.example/?${shared?'project':'local'}=PROJECT${hash}`};
 const storage=memory(),main={scrollTop:317,scrollLeft:4},sidebar={scrollTop:52},result={persistedDrafts:0,persistedHome:0,flushes:0};
 const history={state:{existing:true},replaceState(next,_title,url){this.state=next;if(url)location.href=String(url);}};
 const scope={...api,state,session,location,history,sessionStorage:storage,URL,URLSearchParams,Date,setTimeout,clearTimeout,structuredClone,Promise,
  project:()=>model,manages:()=>true,editable:()=>session.writable,canvasEditing:()=>state.route==='home'?state.homeEditing:state.mode==='edit',hasProjectSnapshot:()=>true,currentPage:()=>model.pages.find(page=>page.id===state.pageId),
  projectURL,resourceURL,resolveResource,captureResourceSession,matchesResourceSession,projectSwitchBlocker,findStagedHomeDocument,
  projectManager:{busy:false},richEditorOpen:false,activeSmartHost:null,homeUploads:null,pendingPageUploads:0,typedPageController:null,
  editorInteraction:3,composingFields:new Map(),graphOpening:null,graphLeaving:null,activePageContextId:'',
  draftWriter:'draft_test',isDraftWriter,rememberEditorDraftWriter(){},
  flushDrafts:()=>{result.flushes++;},persistDrafts:()=>{result.persistedDrafts++;return true;},persistHomeDraft:()=>{result.persistedHome++;return true;},
  getEditorPanelExpanded:()=>true,$:selector=>selector==='#main-content'?main:selector==='#sidebar'?sidebar:null,
  window:{open(){},history},document:Object.assign(new EventTarget(),{querySelector:()=>null}),queueMicrotask,navigatePage(){},navigateResource(){},
 };
 vm.runInNewContext(section('function pageGraphContextSnapshot(','async function openResourceSource(')+section('async function openResourceSource(','function requirePageInsertion(')+'\nthis.openResourceSource=openResourceSource;',scope);
 return {scope,session,model,state,storage,location,history,result,main,open:()=>scope.openResourceSource({kind:'graph',docId:'flow',projectId:model.id})};
}

for(const home of [true,false])for(const dirty of [true,false])test(`${home?'home':'ordinary page'} ${dirty?'draft':'clean editor'} opens a graph while retaining its source state`,async()=>{
 const h=fixture({home,dirty}),before=structuredClone(h.state.homeDraft);await h.open();
 const target=new URL(h.location.href,h.location.origin);assert.equal(target.pathname,'/graph.html');assert.equal(target.searchParams.get('doc'),'flow');
 const id=target.searchParams.get('returnContext');assert.ok(id,'the graph must carry a source context');
 const context=api.readPageEditContext(h.storage,h.session,id);
 assert.equal(context.mode,'edit');assert.equal(context.homeEditing,home);assert.equal(context.hash,home?'#/home':'#/page/article');assert.equal(context.scrollTop,317);
 assert.equal(context.draftWriter,'draft_test');
 assert.equal(context.selectedBlockId,home?'':'diagram_one');assert.equal(h.history.state.wenshuPageContext,id);
 assert.deepEqual(h.state.homeDraft,before,'opening does not commit or cancel the homepage draft');
 assert.equal(h.result.persistedDrafts>0,true);assert.equal(h.result.persistedHome>0,true);
});

for(const change of ['project','workspace','page','document','interaction','permission'])test(`graph opening cancels when ${change} changes during pending persistence`,async()=>{
 const h=fixture({home:false}),gate=deferred();h.session.flushLocalWrites=()=>gate.promise;
 const opening=h.open(),before=h.location.href;
 if(change==='project')h.session.project={...h.model,id:'OTHER'};
 if(change==='workspace')h.session.workspace.workspaceId='workspace_two';
 if(change==='page')h.location.hash='#/page/elsewhere';
 if(change==='document')h.model.documents=[];
 if(change==='interaction')h.scope.editorInteraction++;
 if(change==='permission'){h.session.role='reader';h.session.writable=false;}
 gate.resolve();await assert.rejects(opening,/改变|不存在|权限/);assert.equal(h.location.href,before);
});

test('a failed draft persistence never unloads the source editor',async()=>{
 const h=fixture();h.scope.persistHomeDraft=()=>false;const before=h.location.href;
 await assert.rejects(h.open(),/草稿|保存/);assert.equal(h.location.href,before);assert.equal(h.state.homeEditing,true);
});

test('a failed source-context write never unloads the editor',async()=>{
 const h=fixture();h.storage.setItem=()=>{throw new Error('quota');};const before=h.location.href;
 await assert.rejects(h.open(),/保存|草稿|存储/);assert.equal(h.location.href,before);
});

test('source contexts cannot be replayed in another project, workspace or storage kind',()=>{
 assert.equal(typeof api.capturePageEditContext,'function');const h=fixture();
 const context=api.capturePageEditContext(h.session,h.state,{hash:h.location.hash,scrollTop:317});api.writePageEditContext(h.storage,h.session,context);
 assert.ok(api.readPageEditContext(h.storage,h.session,context.id));
 for(const patch of [{project:{...h.model,id:'OTHER'}},{workspace:{workspaceId:'other'}},{isShared:true,room:{projectId:h.model.id},activeLocalProjectId:null}]){
  assert.equal(api.readPageEditContext(h.storage,{...h.session,...patch},context.id),null);
 }
});

test('return state restores editor selection and scroll without replaying old saved content',()=>{
 assert.equal(typeof api.pageEditState,'function');const h=fixture({home:false});
 const context=api.capturePageEditContext(h.session,h.state,{hash:h.location.hash,scrollTop:317,panelExpanded:true});
 const restored=api.pageEditState(context,h.model,{writable:true});assert.equal(restored.mode,'edit');assert.equal(restored.selectedBlockId,'diagram_one');assert.equal(restored.scrollTop,317);
 assert.equal('homeDraft' in context,false);assert.equal('drafts' in context,false,'existing acknowledged/draft stores remain authoritative');
 const reader=api.pageEditState(context,h.model,{writable:false});assert.equal(reader.mode,'read');assert.equal(reader.homeEditing,false);assert.equal(reader.selectedBlockId,'');
 h.model.pages[0].archived=true;assert.equal(api.pageEditState(context,h.model,{writable:true}),null);
});

function restorationFixture({home=false,dirty=true}={}){
 const h=fixture({home,dirty});
 if(home&&dirty){h.state.homeDraft.value.modules.push({id:'new_diagram_module',type:'content',block:{id:'new_diagram',type:'diagram',docId:'flow'}});h.state.selectedHomeModuleId='new_diagram_module';}
 const priorHome=structuredClone(h.state.homeDraft),priorDrafts=structuredClone(h.state.drafts),context=api.capturePageEditContext(h.session,h.state,{hash:h.location.hash,scrollTop:317,sidebarScrollTop:52,panelExpanded:true});
 const draftStore={home:structuredClone(priorHome),drafts:structuredClone(priorDrafts)};
 api.writePageEditContext(h.storage,h.session,context);
 Object.assign(h.scope,{wikiAuthors:{refresh(){}},pendingPageContextId:context.id,activePageContextId:'',pageRestoreView:null,pageRouteReady:false,pageHideStored:{drafts:true,home:true},currentProjectId:'',pendingPageEditId:'',acceptedHash:h.location.hash,graphAttempt:'',
  beginHomeDraft,createDefaultHome,reconcileHomeDraft,reconcileDrafts,
  clearVideoProgress,scheduleInitialAction(){},closeDiagramPreview(){},clearHomeUploads(){},textFocus:()=>false,
  resourceAccess:null,contextMenus:null,renderSidebar(){},renderStatus(){},renderTopbar(){},sendPresence(){},parseWikiTarget,
  recentKey:()=> 'recent',readStore:()=>[],writeStore:()=>true,
  fieldDrafts:{read:()=>({value:structuredClone(draftStore.drafts)})},
  homeDrafts:{read:()=>({value:structuredClone(draftStore.home)})},
  readEditorDrafts(){h.state.drafts=structuredClone(draftStore.drafts);h.state.homeDraft=structuredClone(draftStore.home);},
  persistHomeDraft:()=>{draftStore.home=structuredClone(h.state.homeDraft);return true;},persistDrafts:()=>{draftStore.drafts=structuredClone(h.state.drafts);return true;},
  pageEditAction:()=> 'edit',requestAnimationFrame:callback=>callback(),setEditorPanelExpanded:(_root,value)=>{h.scope.panelExpanded=value;},
  render:()=>h.scope.api.applyRestoredPageView(),
 });
 h.scope.document.body={classList:{remove(){}}};
 Object.assign(h.state,{route:'home',pageId:'',mode:'read',homeEditing:false,selectedBlockId:'',selectedHomeModuleId:'',homeDraft:null});h.main.scrollTop=0;
 vm.runInNewContext(section('function restorePageContext(','function textFocus(')+section('function onProject(','function onOutcome(')+section('function editCurrentPage(','function render(')+'\nthis.api={onProject,routeFromHash,restorePageContext,applyRestoredPageView};',h.scope);
 return {...h,context,priorHome,priorDrafts,draftStore};
}

for(const home of [true,false])for(const dirty of [true,false])test(`startup preserves restored ${home?'homepage':'page'} ${dirty?'draft':'clean editor'} after initial route parsing`,()=>{
 const h=restorationFixture({home,dirty});
 h.scope.api.onProject(h.model,{origin:'local'});h.scope.api.routeFromHash();
 assert.equal(h.state.mode,'edit');assert.equal(h.state.homeEditing,home);assert.equal(h.main.scrollTop,317);
 if(home){assert.deepEqual(h.state.homeDraft,h.priorHome);assert.equal(h.state.selectedHomeModuleId,dirty?'new_diagram_module':'home_search');}
 else {assert.equal(h.state.selectedBlockId,'diagram_one');assert.equal(h.scope.panelExpanded,true);assert.deepEqual(h.state.drafts,h.priorDrafts);}
});

test('a later server snapshot restores the page after the initial loading route',()=>{
 const h=restorationFixture();h.session.ready=false;h.scope.api.routeFromHash();assert.equal(h.state.mode,'read');
 h.session.ready=true;h.scope.api.onProject(h.model,{origin:'snapshot'});
 assert.equal(h.state.mode,'edit');assert.equal(h.state.selectedBlockId,'diagram_one');assert.equal(h.main.scrollTop,317);
});

for(const home of [true,false])test(`source ${home?'homepage':'page'} originally in reading mode remains in reading mode on return`,()=>{
 const h=restorationFixture({home,dirty:false});h.context.mode='read';h.context.homeEditing=false;api.writePageEditContext(h.storage,h.session,h.context);
 h.scope.api.onProject(h.model,{origin:'local'});h.scope.api.routeFromHash();
 assert.equal(h.state.mode,'read');assert.equal(h.state.homeEditing,false);assert.equal(h.state.selectedBlockId,'');assert.equal(h.main.scrollTop,317);
});

test('restoring after reader permission replaces edit mode but retains recoverable homepage content',()=>{
 const h=restorationFixture({home:true});h.session.role='reader';h.session.writable=false;
 h.scope.api.onProject(h.model,{origin:'snapshot'});h.scope.api.routeFromHash();
 assert.equal(h.state.mode,'read');assert.equal(h.state.homeEditing,false);assert.deepEqual(h.state.homeDraft,h.priorHome);
});

test('a missing source page cannot resume the old page editor or its selection',()=>{
 const h=restorationFixture();h.model.pages[0].archived=true;
 h.scope.api.onProject(h.model,{origin:'snapshot'});h.scope.api.routeFromHash();
 assert.equal(h.state.mode,'read');assert.equal(h.state.selectedBlockId,'');assert.equal(h.scope.pendingPageContextId,'');
});

test('only a safely stored same-project graph handoff bypasses the native unsaved warning',async()=>{
 const h=fixture(),listeners=new Map();Object.assign(h.scope,{homeDraftDirty,projectImporter:{snapshot:()=>({phase:'idle'})}});h.scope.window.addEventListener=(type,callback)=>listeners.set(type,callback);
 vm.runInNewContext(section("window.addEventListener('beforeunload',","window.addEventListener('pagehide',"),h.scope);
 const check=()=>{const event={preventDefault(){this.prevented=true;}};listeners.get('beforeunload')(event);return !!event.prevented;};
 assert.equal(check(),true,'normal close still protects the unsaved home');await h.open();assert.equal(check(),false,'captured navigation may keep the home draft unsubmitted');
 h.state.homeDraft.value.title='导航后又输入的新文字';assert.equal(check(),true,'a later input invalidates the safe handoff');
});

for(const home of [true,false])test(`browser Back from the cache restores ${home?'home':'page'} selection after session resume`,async()=>{
 const h=restorationFixture({home}),listeners=new Map(),gate=deferred();
 h.scope.api.onProject(h.model,{origin:'local'});h.scope.api.routeFromHash();
 h.scope.window.addEventListener=(type,callback)=>listeners.set(type,callback);
 vm.runInNewContext(section("window.addEventListener('pageshow',","function consumeInitialAction("),h.scope);
 h.session.resume=()=>gate.promise.then(()=>h.scope.api.onProject(h.model,{origin:'snapshot'}));
 h.main.scrollTop=0;h.state.selectedBlockId='';h.state.selectedHomeModuleId='';listeners.get('pageshow')({persisted:true});
 gate.resolve();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.main.scrollTop,317);assert.equal(h.state.mode,'edit');assert.equal(h.state.homeEditing,home);
 assert.equal(home?h.state.selectedHomeModuleId:h.state.selectedBlockId,home?'new_diagram_module':'diagram_one');
});

test('browser cache resume cannot resurrect a homepage draft cancelled in a newer source document',async()=>{
 const h=restorationFixture({home:true}),listeners=new Map();h.scope.api.onProject(h.model,{origin:'local'});h.scope.api.routeFromHash();
 h.scope.homeEditHistory={reset() {}};h.scope.homeHistoryBase=null;
 const cached=structuredClone(h.state);
 vm.runInNewContext(section('function cancelHome(','function resolveHomeConflict(')+section('function editHome(','function saveHome('),h.scope);
 h.scope.cancelHome();h.scope.persistActivePageContext();assert.equal(h.draftStore.home,null);
 Object.assign(h.state,cached); // the earlier document is restored from BFCache
 h.scope.window.addEventListener=(name,callback)=>listeners.set(name,callback);h.session.resume=async()=>{h.scope.api.onProject(h.model,{origin:'snapshot'});};
 vm.runInNewContext(section("window.addEventListener('pageshow',","function consumeInitialAction("),h.scope);
 listeners.get('pageshow')({persisted:true});await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.state.homeDraft,null);assert.equal(h.state.homeEditing,false);
 h.scope.editHome();assert.equal(h.state.homeDraft.value.title,h.model.home.title);assert.equal(h.state.homeDraft.value.modules.some(module=>module.id==='new_diagram_module'),false);
});

test('browser cache resume reloads acknowledged page draft removals before onProject can persist stale memory',async()=>{
 const h=restorationFixture(),listeners=new Map();h.scope.api.onProject(h.model,{origin:'local'});h.scope.api.routeFromHash();assert.ok(Object.keys(h.state.drafts).length);
 h.draftStore.drafts={};
 h.scope.window.addEventListener=(name,callback)=>listeners.set(name,callback);h.session.resume=async()=>{h.scope.api.onProject(h.model,{origin:'snapshot'});};
 vm.runInNewContext(section("window.addEventListener('pageshow',","function consumeInitialAction("),h.scope);
 listeners.get('pageshow')({persisted:true});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(h.state.drafts,{});assert.deepEqual(h.draftStore.drafts,{});
});
