import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {captureResourceSession,matchesResourceSession} from '../public/resource-actions.js';
import {parseWikiTarget} from '../public/core/project-link.js';
import {createResizeRequest,prepareComponentResize,assertResizeRequest} from '../public/core/component-size.js';

// Run the real route/menu and resize adapters. HTML rendering is outside these
// tests; its real controller-retention decision is included for draft safety.
const wiki=readFileSync(new URL('../public/wiki.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
function section(start,end){
 const a=wiki.indexOf(start),b=wiki.indexOf(end,a);
 assert.ok(a>=0&&b>a,`missing wiki handler: ${start}`);return wiki.slice(a,b);
}
const routing=section('function editCurrentPage(','function render(');
const renderer=section('function render({force=false}={}){',' if(!project()){')+'}\n';
const pageMenu=section('function canExportRenderPage(','function exportPage(');
const resizing=section('async function resizeCanvasComponent(','function mountCanvasResize(');
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};

function navigationFixture(allow=false){
 const result={confirmations:0,disposals:0,refreshes:0},button={dataset:{pageCommand:'edit'}};
 const model={id:'PROJECT',pages:[{id:'sheet_page',kind:'spreadsheet',title:'表格',blocks:[]},{id:'plain_page',title:'正文',blocks:[]}]};
 let hash='#/page/sheet_page';
 const location={get hash(){return hash;},set hash(value){hash=value.startsWith('#')?value:'#'+value;}};
 const controller={pageId:'sheet_page',sameSession:()=>true,isDirty:()=>true,isBusy:()=>false,
  canLeave:()=>{result.confirmations++;return allow;},destroy:()=>{result.disposals++;},refresh:()=>{result.refreshes++;}};
 const scope={location,clearVideoProgress(){result.cleared=true;},captureResourceSession,matchesResourceSession,session:{project:model},project:()=>model,currentPage:()=>model.pages.find(page=>page.id===scope.state.pageId),
  state:{route:'page',pageId:'sheet_page',resourceId:'',mode:'edit',selectedBlockId:'',drafts:{}},
  typedPageController:controller,activeSmartHost:null,acceptedHash:hash,graphAttempt:'',pendingPageEditId:'',editorInteraction:0,rendering:false,
  wpsLevel:()=>null,canEditPage:()=>true,pageEditAction:()=> 'edit',editable:()=>true,flushDrafts(){},sendPresence(){},closeDiagramPreview(){},
  renderSidebar(){},renderTopbar(){},renderStatus(){},restorePageContext:()=>false,resourceAccess:null,contextMenus:null,parseWikiTarget,
  readStore:()=>[],writeStore(){},recentKey:()=> 'recent',history:{replaceState(_state,_title,value){location.hash=value;}},
  draftWriter:'draft_test',rememberEditorDraftWriter(){},
  document:{querySelectorAll:()=>[button],body:{classList:{remove(){}}}},$:()=>({scrollTop:0}),
  modal(){},closeModal(){},icon:()=>'',esc:String,toast(){},joinProjectModal(){},
 };
 vm.runInNewContext(routing+renderer+pageMenu+'\nthis.api={pageMenu,routeFromHash,navigatePage,render};',scope);
 return {scope,result,controller,location,clickEdit(){scope.api.pageMenu('plain_page');button.onclick();}};
}

test('editing another page from its More menu cannot bypass a rejected typed-sheet leave decision',()=>{
 const h=navigationFixture(false);h.clickEdit();h.scope.api.routeFromHash();
 assert.equal(h.result.confirmations,1,'the sheet leave guard must run before its controller can be discarded');
 assert.ok(!h.result.cleared);
 assert.equal(h.result.disposals,0);assert.equal(h.scope.typedPageController,h.controller);
 assert.equal(h.scope.state.pageId,'sheet_page');assert.equal(h.location.hash,'#/page/sheet_page');
});

test('More-menu editing waits for accepted route navigation before changing the selected page',()=>{
 const h=navigationFixture(true);h.clickEdit();
 assert.equal(h.scope.state.pageId,'sheet_page','the menu must not inject a later page into the current sheet render');
 assert.equal(h.result.disposals,0);
 h.scope.api.routeFromHash();
 assert.equal(h.result.cleared,true);
 assert.equal(h.result.confirmations,1);assert.equal(h.result.disposals,1);assert.equal(h.scope.state.pageId,'plain_page');assert.equal(h.scope.state.mode,'edit');
});

test('ordinary page navigation continues to retain an unsaved typed sheet when leaving is cancelled',()=>{
 const h=navigationFixture(false);h.scope.api.navigatePage('plain_page');h.scope.api.routeFromHash();
 assert.equal(h.result.confirmations,1);assert.equal(h.result.disposals,0);assert.equal(h.scope.state.pageId,'sheet_page');assert.equal(h.location.hash,'#/page/sheet_page');
});

test('a render after session identity changes retains the old typed draft for recovery',()=>{
 const h=navigationFixture();h.controller.sameSession=()=>false;
 h.scope.api.render({force:true});
 assert.equal(h.result.disposals,0,'a session refresh must not silently discard an unsubmitted workbook');assert.equal(h.scope.typedPageController,h.controller);assert.equal(h.result.refreshes,1);
});

test('a clean typed sheet can be replaced when its session identity changes',()=>{
 const h=navigationFixture();h.controller.sameSession=()=>false;h.controller.isDirty=()=>false;
 h.scope.api.render({force:true});assert.equal(h.result.disposals,1);assert.equal(h.scope.typedPageController,null);
});

function resizeFixture(){
 const items=[{id:'shared_block',span:12}],pages=[{id:'page_one',blocks:structuredClone(items)},{id:'page_two',blocks:structuredClone(items)}];
 const result={operations:[]},gate=deferred(),abort=new AbortController();let writable=true;
 const scope={state:{route:'page',pageId:'page_one',needsRender:false},session:{flushLocalWrites:()=>gate.promise},
  resizeItems:()=>pages.find(page=>page.id===scope.state.pageId).blocks,
  currentPage:()=>pages.find(page=>page.id===scope.state.pageId),
  placementContext:()=>({projectId:'PROJECT',route:scope.state.route,pageId:scope.state.pageId,viewVersion:1}),
  canvasResizable:()=>writable,prepareComponentResize,assertResizeRequest,flushDrafts(){},
  richEditorOpen:false,projectManager:{busy:false},homeUploads:null,composingFields:new Map(),
  commit(){},commitAutomation:async({ops})=>{result.operations.push(...ops);return {status:'saved'};},toast(){},
 };
 vm.runInNewContext(resizing+'\nthis.resize=resizeCanvasComponent;',scope);
 const request=createResizeRequest(items,'shared_block',{span:6},scope.placementContext());request.signal=abort.signal;
 return {scope,result,request,abort,gate,revoke:()=>{writable=false;}};
}

test('the wiki resize adapter persists a current request against its original page',async()=>{
 const h=resizeFixture(),resizing=h.scope.resize(h.request);h.gate.resolve();await resizing;
 assert.equal(h.result.operations.length,1);assert.equal(h.result.operations[0].pageId,'page_one');
 assert.equal(h.result.operations[0].patch.span,6);
});

for(const change of ['navigation','permission','cancellation'])test(`the wiki resize adapter rechecks ${change} between helper validation and commit`,async()=>{
 const h=resizeFixture();
 // Another subscriber to the save gate queues a state change. The helper's
 // post-await validation runs first, then this change, then the caller resumes.
 h.gate.promise.then(()=>queueMicrotask(()=>{
  if(change==='navigation')h.scope.state.pageId='page_two';
  if(change==='permission')h.revoke();
  if(change==='cancellation')h.abort.abort();
 }));
 const resizing=h.scope.resize(h.request);
 await new Promise(resolve=>setImmediate(resolve));h.gate.resolve();
 await assert.rejects(resizing,/改变|取消|权限/);
 assert.equal(h.result.operations.length,0,'a stale request must never reach the operation queue');
});
