import {pageTagIndex} from './core/page-tags.js';
import {tagBar,browsePageTags,pageTagEditor} from './wiki-tags.js';
import {createWikiAuthors} from './wiki-authors.js';
import {checkBrowserAiWrite} from './project-ai-write.js';
import {clearVideoProgress} from './board/board-video-player.js';
import {mountMemberAvatars} from './member-avatars.js';
import { showWpsAccount, confirmedWpsIdentity } from './wps-login.js';
import { requireNickname, editNickname } from './profile.js';
import { APP_VERSION } from './core/app-version.js';
import {mountTypedSpreadsheetPage} from './typed-page-editor.js';
import {mountBoardPage} from './board/board-page.js';
import {mountTypedSmartDocumentPage,mountSmartDocumentHost} from './typed-smart-document.js';
import {createSmartDocumentCreator} from './smart-document-creation.js';
import {createSmartAttachmentSource} from './smart-document-attachment-source.js';
import {createProjectSmartPersonInfoReader} from './smart-document-person-info-reader.js';
import {resolveProjectSmartRelationSource} from './core/smart-document-relation-sources.js';
import {projectPageLinks} from './core/project-navigation.js';
import {capturePageEditContext,writePageEditContext,readPageEditContext,pageEditState,waitForGraphNavigationWrites} from './page-edit-context.js';
import {mountDiagramNavigation} from './diagram-navigation.js';
import {createTypedPageOperations} from './core/typed-pages.js';
import {mountContextMenu} from './context-menu.js';
import {mountComponentResize,prepareComponentResize} from './component-resize.js';
import {createResizeRequest,assertResizeRequest} from './core/component-size.js';
import {renderInteractivePages} from './interactive-pages.js';
import {WEBGL_EXAMPLE} from './webgl-examples.js';
import {bindDetailPresence} from './detail-presence.js';
import {activityRoster,libraryPresence} from './peer-activity.js';
import {peerSource,sourceKey} from './resource-presence.js';
import {mountResourceAccess} from './resource-access.js';
import {mountResourceLibrary} from './resource-library.js';
import {resolveResource,resourceURL,resourceDeletionOperations,prepareResourceEmbedding,captureResourceSession,matchesResourceSession} from './resource-actions.js';
import {createResource,resourceToBlock,resourceReferenceBlock} from './core/resources.js';
import {collectProjectResources} from './core/resource-index.js';
import {captureResourceModal} from './resource-modal.js';
import {prepareTrashDeletion,commitTrashDeletion,trashMediaCandidates,removeTrashMedia} from './trash-actions.js';
import {readInitialAction,initialActionReadiness} from './resource-intent.js';
import {findResourcePage,renderResourcePage} from './resource-page.js';
import {extensionCreationForm,openExtensionResourceEditor,readExtensionCatalog} from './extension-resource-ui.js';
import {parseStandaloneResourceFile,exportStandaloneResource,prepareLocalSmartTableImport,checkBoardImport} from './resource-import.js';
import {downloadMaterialFile,materialAvailable} from './material-assets.js';
import {projectForRenderPage,isArchivedRendering} from './core/render-archive.js';
import {projectMediaIds} from './core/embedded-media.js';
import {prepareLocalBackup} from './project-transfer.js';
import {mountComponentMarquee} from './component-marquee.js';
import {mountComponentPalette,preparePagePlacement} from './component-palette.js';
import {buildPlacementOperations,buildBlockMoveOperations,planBlockPlacement} from './core/block-placement.js';
import {withProjectAutomation} from './project-automation.js';
import {createProjectManager} from './project-manager.js';
import {parseBoardVideo} from './core/board-video.js';
import {activateLocalMedia,clearLocalMedia,forgetLocalMedia,registerLocalMedia,renderedMediaURL} from './local-media.js';
import {projectURL,projectShareURL,mountPageTreeDrag,mountGraphDragNavigation} from './project-navigation.js';
import {parseWikiTarget} from './core/project-link.js';
import {renderWikiSidebar,renderWikiTopbar} from './wiki-frame.js';
import {ProjectSession} from './session.js';
import {applyOperations,validateProject} from './core/operations.js';
import {createPage,createBlock,RESOURCE_BLOCK_TYPES,listChildren,getBreadcrumbs,searchPages,extractPageText} from './core/wiki.js';
import {makeId,emptyGraph} from './core/graph.js';
import {createDemoProject,createLocalProject,demoPages} from './wiki-demo.js';
import {displayPageSummary} from './wiki-copy.js';
import {renderPageIcon,renderPageIconInput,bindPageIconInput,readPageIconInput} from './page-icon.js';
import {renderArticle,renderArticleEditorPanel,updateArticleMode,valueFor,isEditorCanvasBlankTarget,isInlineTextBlock,renderInlineBlockEditor} from './wiki-editor.js';
import {mountInlineText,renderTextTools,previewRange,previewCaret} from './wiki-inline-text.js';
import {refreshArticlePreview,mountEditorPanel,setEditorPanelExpanded,getEditorPanelExpanded} from './wiki-editor-preview.js';
import {modelFileMime,isModelMime,projectAssetMime} from './core/project-asset-types.js';
import {BLOCK_TYPES,typeInfo,renderBlock,hydrateMermaids,mountInteractiveBlocks} from './wiki-content.js';
import {editInlineCaption} from './wiki-inline-caption.js';
import {openDiagramPreview,closeDiagramPreview} from './wiki-preview.js';
import {createDefaultHome} from './core/home.js';
import {HOME_PAGE_ID,homePlacementPage,placeHomeBlock,moveHomeModule,placeHomeResource,bindHomeResource,findHomeResource,editHomeResource,prepareHomeCommit} from './home-placement.js';
import {renderHomePage,mountHomeEditor,createHomeUploadSession,applyHomeEdit,homeModuleCanRemove} from './wiki-home.js';
import {availableBlockSources,blockSourceKind} from './block-source-picker.js';
import {createWikiAutomation,wikiAutomationError} from './wiki-automation.js';
import {commitAutomation} from './automation-session.js';
import {createProjectEditHistory} from './edit-history.js';
import {createDraftUndo,undoShortcut,nativeTextUndo} from './draft-undo.js';
import {beginHomeDraft,changeHomeDraft,prepareHomeSave,settleHomeSave,homeDraftDirty,reconcileHomeDraft,findStagedHomeDocument} from './wiki-home-drafts.js';
import {editorDraftStore,editorDraftWriter,isDraftWriter,rememberEditorDraftWriter} from './editor-draft-store.js';
import {pageEditAction,backupReadiness,hasProjectSnapshot} from './wiki-access.js';
import {planMarkdownResources} from './core/markdown-resource.js';
import {showImagePreview} from './image-preview.js';
import {readMarkdownFiles,prepareMarkdownFiles,importSummary,markdownImportList,isMarkdownSnapshot} from './markdown-files.js';
import {renderMarkdown,pageToMarkdown,projectToMarkdown,resourceToMarkdown,safeUrl} from './wiki-render.js';
import {pageImportAccept,preparePageFileImport,prepareProjectImport,prepareWorkbookFileImport,prepareWorkbookImportPlacement} from './wiki-import.js';
import {parseMindmapFile,MINDMAP_LIMITS} from './core/mindmap-import.js';
import {prepareMindmapImport} from './mindmap-operations.js';
import {createProjectImportController,projectSwitchBlocker} from './project-import.js';
import {createProjectImportWizard,importActionLabel} from './wiki-project-import.js';
import {mergeText,updateTextControl} from './collaboration.js';
import {articlePresence,blockSource} from './peer-layer.js';
import {draftKey,updateDraft,draftOperation,fieldDraftSubmission,settleDrafts,reconcileDrafts,fieldValue,captureField,recordFieldInput} from './wiki-drafts.js';
import {$,esc,icon,toast,modal,closeModal,copyText,downloadFile,fileName,dateText,readStore,writeStore,button} from './wiki-ui.js';
import {accessSummary,bindJoinAccess,readProjectAccess} from './project-access-ui.js';

const params=new URLSearchParams(location.search);
const initialSmartResource = params.has('smartTable') && { hash:location.hash, initialTableId:params.get('smartTable'),
 initialViewId:params.get('smartView'), blockId:params.get('smartBlock') };
let pendingPageContextId=params.get('resumeContext')||history.state?.wenshuPageContext||'',activePageContextId='',pageRestoreView=null,pageRouteReady=false,graphOpening=null,graphLeaving=null,pageHideStored={drafts:true,home:true};
let pendingInitialAction=readInitialAction(params),initialActionArmed=false,initialActionQueued=false,initialAuthOffered=false;
const state={route:'home',pageId:'',resourceId:'',mode:params.get('view')==='edit'?'edit':'read',selectedBlockIds:[],get selectedBlockId(){return this.selectedBlockIds.length===1?this.selectedBlockIds[0]:'';},set selectedBlockId(id){this.selectedBlockIds=id?[id]:[];},query:'',tag:'',untagged:false,drafts:{},collapsed:new Set(),lastRemoved:null,placementDragging:false,placementPending:false,dragPage:null,needsRender:false,pointerActive:false,homeEditing:false,selectedHomeModuleIds:[],get selectedHomeModuleId(){return this.selectedHomeModuleIds.length===1?this.selectedHomeModuleIds[0]:'';},set selectedHomeModuleId(id){this.selectedHomeModuleIds=id?[id]:[];},homeDraft:null,homeError:''};
let draftWriter=editorDraftWriter(history);
rememberEditorDraftWriter(history,draftWriter);
let currentProjectId='',activeMediaTarget=null,rendering=false,lastPresence=0,invitationOpened=false,lastAccess='',homeController=null,homeUploads=null,pendingPageUploads=0,richEditorOpen=false,interactiveCleanup=null,missingLocalProject=false;
let pendingPageEditId='',typedPageController=null,activeSmartHost=null,resizeCleanup=null,contextMenus=null,acceptedHash=location.hash||'#/home',resourceAccess=null,paletteCleanup=null,editorInteraction=0,placementViewVersion=0,pendingResourceFocus=params.get('focusBlock')?{blockId:params.get('focusBlock'),homeModuleId:params.get('focusModule')||''}:null;
let renderedArticle=null;
const timers=new Map();
const projectEditHistory=createProjectEditHistory(),homeEditHistory=createDraftUndo();
const editHistoryKey=p=>JSON.stringify([session.workspace?.workspaceId,session.isShared,session.room?.clientId,session.activeLocalProjectId,p?.id]);
const session=new ProjectSession({
 onChange:(p,meta)=>{if(meta?.origin==='local-recovery')projectEditHistory.scope('');projectEditHistory.scope(editHistoryKey(p));const prior=previousPage;previousPage=p&&currentPage();articlePeers.draw();onProject(p,meta,prior);},
 onStatus:onSessionStatus,onPeers:onPeers,onNotice:toast,
 onRejoin:room=>{
  if(!projectManager.busy&&!pendingInitialAction&&!document.querySelector('dialog[open]'))joinProjectModal(room.projectId,room.role);
 },
 onOutcome:outcome=>{projectEditHistory.outcome(outcome);onOutcome(outcome);},
 onCommit:(ops,before,after,context)=>projectEditHistory.track(ops,before,after,context,editHistoryKey(before)),
});
function spreadsheetContext(blockId){
 const source=state.route==='resource'?currentResource()?.source:null;
 const homeModule=source?.homeModule||(state.route==='home'&&project()?.home?.modules.find(item=>item.block?.id===blockId));
 const page=source?.page||(state.route==='page'&&currentPage());
 const block=source?.block||homeModule?.block||page?.blocks?.find(item=>item.id===blockId);
 return {session,resourceId:source?.resource?.id||block?.resourceId,pageId:page?.id,homeModuleId:homeModule?.id,blockId};
}
function spreadsheetResourceResolver(){const origin=captureResourceSession(session);return id=>matchesResourceSession(session,origin)?project().resources?.find(r=>r.id===id):null;}
function smartRelationResourceResolver(){const read=spreadsheetResourceResolver();return id=>{const source=session.blocked?null:read(id);return source?.type==='smartTable'?source.smartTable:null;};}
function smartPersonInfoOptions(){
 const origin=captureResourceSession(session),route=state.route,pageId=route==='page'?state.pageId:'',home=route==='home';
 const confirmedProject=()=>matchesResourceSession(session,origin)&&session.authoritative?.id===origin.projectId?session.authoritative:null;
 const resourceId=state.resourceId;
 const assertContext=()=>state.route===route&&(route==='resource'?state.resourceId===resourceId:home||state.pageId===pageId)&&!!confirmedProject();
 const assertAttachmentContext=()=>{
  if(!assertContext()||session.blocked||!session.ready)throw new Error('当前页面或工程会话已改变。');
 };
 const resource=route==='resource'?currentResource()?.record:null;
 const pdfResource=resource?.kind==='pdf';
 const attachments=home||pageId||pdfResource?createSmartAttachmentSource(session,origin,assertAttachmentContext,assertAttachmentContext,{
  canDownload:()=>canExport(pageId||resource?.pageId),
 }):{};
 const readSavedBlockSource=blockId=>{
  const confirmed=confirmedProject();
  const module=home?confirmed?.home?.modules?.find(module=>module.type==='content'&&module.block?.id===blockId):undefined;
  const block=home?module?.block:confirmed?.pages?.find(page=>page.id===pageId&&!page.archived)?.blocks.find(item=>item.id===blockId);
  if(block?.type!=='smartTable')return undefined;
  return {resourceId:block.resourceId,pageId,homeModuleId:module?.id,blockId,document:block.smartTable};
 };
 const readSavedSmartDocument=blockId=>{
  const source=readSavedBlockSource(blockId);
  return source?.resourceId?resolveProjectSmartRelationSource(confirmedProject(),source.resourceId):source?.document??null;
 };
 let reader;
 return {
  documentPreview:attachments.documentPreview,
  ...(home||pageId?{wpsRelationContext:{session,origin,assertContext},workbookPreview:attachments.workbookPreview}:{}),
  initialSelection:initialSmartResource?.hash===location.hash?initialSmartResource:undefined,
  readSavedBlockSource,
  personInfoReader:()=>{
   if(!confirmedProject()||session.blocked||!session.ready){reader=undefined;return;}
   if(!reader?.isCurrent())reader=createProjectSmartPersonInfoReader(session,origin);
   return reader;
  },
  readPersonInfoDocument:readSavedSmartDocument,
  readPrintDocument:blockId=>{
   assertAttachmentContext();
   if(origin.shared&&!session.room?.token)throw Error('工程会话已失效，请重新加入工程。');
   return readSavedSmartDocument(blockId);
  },
  readPrintActorName:()=>session.nickname,
  resolvePersonInfoRelationSource:id=>resolveProjectSmartRelationSource(confirmedProject(),id),
 };
}
function clearInteractiveBlocks(){interactiveCleanup?.();interactiveCleanup=null;}
const importTicketKey=()=>session.storageKey('linkweave:project-import');
let importWizard;
const projectImporter=createProjectImportController({
 save:ticket=>{try{if(ticket)sessionStorage.setItem(importTicketKey(),JSON.stringify(ticket));else sessionStorage.removeItem(importTicketKey());}catch{/* Import remains available until this tab closes. */}},
 onChange:value=>{importWizard?.update(value);for(const el of document.querySelectorAll('[data-action="import-project"]'))el.innerHTML=icon('upload',15)+' '+esc(importActionLabel(value));},
 onComplete:result=>{session.remember(result.project);if(!importWizard?.isVisible())toast(`项目“${result.project.name}”已导入，可从“打开导入项目”进入。`);}
});
importWizard=createProjectImportWizard({controller:projectImporter,session,getNickname:()=>session.ordinaryNickname,onOpen:async result=>{
 if(!result)return '导入结果暂不可用，请查询结果。';
 if(projectManager.busy)return '工程操作正在进行，请完成后再打开导入工程。';
 flushDrafts();const blocker=projectSwitchBlocker(session,{drafts:state.drafts,homeDraft:state.homeDraft,uploading:pendingPageUploads>0||!!homeUploads?.hasPendingUploads()});
 if(blocker)return blocker+' 导入的项目已保存在服务器上。';
 session.enter(result);
 if(result.authProvider!=='wps'&&result.nickname&&result.nickname!==session.preferredNickname)await session.setNickname(result.nickname);
 closeModal();state.mode='read';navigate('home');await projectImporter.cancel();toast('已打开导入的项目。');return null;
}});
const projectManager=createProjectManager({session,onExportMarkdown:()=>exportMarkdown(),onImportMarkdown:chooseMarkdown,show:modal,close:closeModal,getDialog:()=>$('#wiki-modal'),toast,
 canRefresh:()=>state.mode==='read'&&!state.homeEditing&&!state.homeDraft&&!Object.keys(state.drafts).length&&
  !richEditorOpen&&!activeSmartHost&&!pendingPageUploads&&!homeUploads?.hasPendingUploads()&&!textFocus()&&
  !state.pointerActive&&!state.placementDragging&&!state.placementPending&&!state.resizing&&!state.resizePending&&
  !typedPageController?.isDirty()&&!typedPageController?.isBusy()&&!typedPageController?.isInteracting?.(),
 beforeSwitch:async({localRecovery=false,refresh=false}={})=>{
  if(refresh){
   if(pendingPageUploads||homeUploads?.hasPendingUploads()||state.placementPending||state.resizePending||['uploading','checking','committing','uncertain'].includes(projectImporter.snapshot().phase))throw Error('请等待当前操作完成后再刷新。');
   if(typedPageController?.isDirty()||typedPageController?.isBusy()||activeSmartHost?.isDirty()||activeSmartHost?.isBusy())throw Error('当前资料有未保存或待确认的修改，请保存后再刷新。');
   flushDrafts();
   await session.flushLocalWrites?.();
   if(Object.keys(state.drafts).length||state.homeDraft?.pending||state.homeDraft?.conflict||homeDraftDirty(state.homeDraft))throw Error('请先保存或处理当前草稿，再刷新页面。');
   return;
  }
  if(typedPageController?.isDirty()||typedPageController?.isBusy())throw new Error(typedPageController.kind==='board'?'白板仍有未保存或待确认的修改，请等待保存完成后再切换。':'表格页仍有未保存或待确认的修改，请先保存、导出或关闭表格。');flushDrafts();if(!localRecovery)await session.flushLocalWrites?.();const blocker=projectSwitchBlocker(session,{drafts:state.drafts,homeDraft:state.homeDraft,uploading:pendingPageUploads>0||!!homeUploads?.hasPendingUploads(),allowLocalUnsaved:localRecovery});if(blocker)throw new Error(blocker);if(richEditorOpen)throw new Error('请先保存或关闭正在编辑的组件');},
 getRecovery:()=>({pageDrafts:state.drafts,homeDraft:state.homeDraft}),
 onOpen:()=>{
  const reread=session.isDirectoryProject&&new URLSearchParams(location.search).get('local')===session.activeLocalProjectId;
  missingLocalProject=false;state.mode='read';projectManager.syncURL();
  if(reread){
   if(typedPageController&&!typedPageController.isDirty()&&!typedPageController.isBusy()){typedPageController.destroy();typedPageController=null;}
   projectEditHistory.scope('');projectEditHistory.scope(editHistoryKey(session.project));state.lastRemoved=null;
   render({force:true});
  }else{navigate('home');render({force:true});}
 },onEmpty:()=>{missingLocalProject=false;state.mode='read';history.replaceState(null,'','/#/home');render({force:true});},onImportServer:file=>importWizard.open(file)
});
const project=()=>session.project;
const currentPage=()=>hasProjectSnapshot(session)?project()?.pages?.find(p=>p.id===state.pageId&&!p.archived):undefined;
const wpsLevel=id=>{
 const access=session.room?.access;
 return access?.mode==='wps'?(Object.hasOwn(access.pagePermissions??{},id)?access.pagePermissions[id]:access.permission):null;
};
const manages=id=>!wpsLevel(id)||wpsLevel(id)==='manager';
const canEditPage=id=>!wpsLevel(id)||['editor','manager'].includes(wpsLevel(id));
const managesPages=()=>session.writable&&(manages()||Object.values(session.room?.access?.pagePermissions??{}).includes('manager'));
const editable=()=>session.writable&&(state.route==='page'?canEditPage(state.pageId):state.route==='resource'?canEditPage():['archives','trash'].includes(state.route)?managesPages():manages());
const canExport=id=>id&&wpsLevel(id)?['downloader','editor','manager'].includes(wpsLevel(id)):session.room?.access?.canDownload!==false;
const downloadNotice=()=>toast('下载或导出需要相应页面的可下载权限。','error');
function assetSessionReader(){
 const origin=captureResourceSession(session);
 const assertCurrent=()=>{if(!matchesResourceSession(session,origin))throw Error('工程会话已改变，请重新打开渲染资料。');};
 const localId=origin.localId;
 return ()=>matchesResourceSession(session,origin)?{
  projectId:origin.projectId,sessionToken:session.isShared?session.room?.token:undefined,
  ...(!session.isShared&&localId&&{
   async listAssets(){assertCurrent();const assets=await session.localRepository.listAssetMetadata(localId);assertCurrent();return assets;},
   async readAsset(id){
    assertCurrent();
    try{const value=await session.localRepository.readAssetBlob(localId,id);assertCurrent();return value;}
    catch(error){if(error.code==='LOCAL_ASSET_MISSING')return null;throw error;}
   },
   async storeAsset(input){
    assertCurrent();
    const asset=await session.putLocalAsset(input,{idempotent:true,beforeWrite:assertCurrent});
    assertCurrent();registerLocalMedia(localId,{...asset,blob:input.blob});
   },
  }),
 }:null;
}
const currentPlacementPage=()=>state.route==='home'?homePlacementPage(state.homeEditing&&state.homeDraft?state.homeDraft.value:project()?.home||createDefaultHome()):state.route==='page'&&!['spreadsheet','smartTable','graph','board'].includes(currentPage()?.kind)?currentPage():null;
const canvasEditing=()=>state.route==='home'?state.homeEditing:state.mode==='edit';
function resourceContext(){return {surface:'wiki',editable:editable(),projectId:project()?.id,workspaceId:session.workspace?.workspaceId,shared:session.isShared,localId:session.activeLocalProjectId,clientId:session.isShared?session.room?.clientId:undefined,mode:canvasEditing()?'edit':'read',pageId:currentPlacementPage()?.id||'',route:state.route,viewVersion:placementViewVersion};}
const currentResource=()=>state.route==='resource'?findResourcePage(project(),state.resourceId):null;
function focusResourceSource(){
 if(!pendingResourceFocus||!hasProjectSnapshot(session))return;
 const {blockId,homeModuleId}=pendingResourceFocus;
 if(homeModuleId?state.route!=='home':state.route!=='page')return;
 const node=homeModuleId?[...document.querySelectorAll('[data-home-module]')].find(el=>el.dataset.homeModule===homeModuleId):[...document.querySelectorAll('.wiki-block[data-block]')].find(el=>el.dataset.block===blockId);
 if(!node)return;
 pendingResourceFocus=null;const url=new URL(location.href);url.searchParams.delete('focusBlock');url.searchParams.delete('focusModule');history.replaceState(null,'',url);
 requestAnimationFrame(()=>{if(!node.isConnected)return;node.scrollIntoView({block:'center',behavior:'smooth'});node.classList.add('resource-source-highlight');node.setAttribute('tabindex','-1');node.focus({preventScroll:true});setTimeout(()=>node.classList.remove('resource-source-highlight'),2600);});
}
function pageGraphContextSnapshot({hash=location.hash||'#/home',id}={}){
 const main=$('#main-content'),sidebar=$('#sidebar');
 const previous=readPageEditContext(sessionStorage,session,activePageContextId);
 if(hash!==(location.hash||'#/home')){
  if(previous?.hash===hash&&pageEditState(previous,project(),{writable:editable()}))return previous;
  return capturePageEditContext(session,{mode:'read',homeEditing:false},{hash,id});
 }
 return capturePageEditContext(session,state,{hash,id:id||(previous?.hash===hash?previous.id:undefined),scrollTop:main?.scrollTop,scrollLeft:main?.scrollLeft,sidebarScrollTop:sidebar?.scrollTop,panelExpanded:getEditorPanelExpanded(main),draftWriter});
}
async function openPageGraph(docId,{pageId='',sourceHash=location.hash||'#/home'}={}){
 if(graphOpening){if(graphOpening.docId===docId&&graphOpening.hash===(location.hash||'#/home'))graphOpening.interaction=editorInteraction;return graphOpening.promise;}
 if(typedPageController&&!typedPageController.canLeave())return false;
 const origin=captureResourceSession(session),hash=location.hash||'#/home',access=editable(),role=session.role;
 const staged=state.route==='home'&&state.homeEditing&&editable()&&findStagedHomeDocument(state.homeDraft,docId);
 const attempt={docId,hash,interaction:editorInteraction,promise:null};graphOpening=attempt;
 const validate=()=>{
  if(!matchesResourceSession(session,origin)||hash!==(location.hash||'#/home')||editorInteraction!==attempt.interaction)throw new Error('页面或工程已改变，请重新打开关系图。');
  if(editable()!==access||session.role!==role)throw new Error('编辑权限已改变，请重新打开关系图。');
  if(!hasProjectSnapshot(session)||!project().documents.some(doc=>doc.id===docId)&&!(staged&&findStagedHomeDocument(state.homeDraft,docId)))throw new Error('所选关系图已不存在，请重新选择。');
  if(pageId&&!project().pages.some(page=>page.id===pageId&&!page.archived&&page.kind==='graph'&&page.docId===docId))throw new Error('关系图页面已改变，请重新选择。');
  if(projectManager.busy||richEditorOpen||state.placementDragging||state.placementPending||state.resizing||state.resizePending)throw new Error('请先完成当前编辑操作，再打开关系图。');
  if(homeUploads?.hasPendingUploads()||pendingPageUploads>0)throw new Error('媒体正在上传，完成后即可打开关系图；页面草稿会保留。');
  if([...composingFields.values()].some(el=>el.isConnected))throw new Error('请先完成当前文字输入，再打开关系图。');
 };
 attempt.promise=(async()=>{
  try{
   validate();flushDrafts();await waitForGraphNavigationWrites(session,validate);validate();
   if(state.homeDraft?.pending)throw new Error('首页正在等待保存确认，请稍后打开画布。');
   if(persistDrafts()===false||persistHomeDraft()===false)throw new Error('页面草稿尚未安全保存，请释放浏览器空间后重试。');
   const context=pageGraphContextSnapshot({hash:sourceHash});writePageEditContext(sessionStorage,session,context);
   sessionStorage.setItem(session.storageKey('linkweave:wiki-return:'+project().id),sourceHash);
   // The source history entry restores the same context on browser Back.
   history.replaceState({...history.state,wenshuPageContext:context.id},'',location.href);activePageContextId=context.id;
   const target=new URL(projectURL(session,{graph:true,docId,pageId}),location.origin);target.searchParams.set('returnContext',context.id);
   if(staged&&!project().documents.some(doc=>doc.id===docId))target.searchParams.set('homeDraftGraph',docId);
   if(canvasEditing()&&access&&project().documents.find(doc=>doc.id===docId)?.mode==='text')target.searchParams.set('editSource','1');
   graphLeaving={origin,hash,signature:JSON.stringify([state.drafts,state.homeDraft])};if(sourceHash!==hash)location.replace(target.href);else location.href=target.href;return true;
  }catch(error){graphLeaving=null;throw error;}finally{if(graphOpening===attempt)graphOpening=null;}
 })();
 return attempt.promise;
}
async function openResourceSource(resource,{newTab=false}={}){
 if(!newTab&&state.route==='home'&&state.homeEditing&&findStagedHomeDocument(state.homeDraft,resource.docId))return openPageGraph(resource.docId);
 let source=resolveResource(project(),resource);const url=resourceURL(session,resource);
 if(newTab){window.open(url,'_blank','noopener');return true;}
 if(source.document)return openPageGraph(source.document.id,{pageId:source.page?.id||''});
 if(projectManager.busy||richEditorOpen)throw new Error('请先完成当前编辑窗口中的操作，再打开资料来源。');
 const origin=captureResourceSession(session),interaction=editorInteraction;
 flushDrafts();await session.flushLocalWrites?.();
 if(!matchesResourceSession(session,origin))throw new Error('当前工程已改变，请重新选择资料。');
 if(projectManager.busy||richEditorOpen||editorInteraction!==interaction)throw new Error('页面或编辑窗口已改变，请重新选择资料来源。');
 const blocker=projectSwitchBlocker(session,{drafts:state.drafts,homeDraft:state.homeDraft,uploading:pendingPageUploads>0||!!homeUploads?.hasPendingUploads()});
 if(blocker)throw new Error(blocker);
 source=resolveResource(project(),resource);
 if(source.document&&typedPageController&&!typedPageController.canLeave())return false;
 if(resource.kind==='markdown'){state.mode='read';navigatePage(source.page.id);return true;}
 if(['spreadsheet','smartTable','board'].includes(source.page?.kind)&&source.resource){navigatePage(source.page.id);return true;}
 if(source.document)return openPageGraph(source.document.id,{pageId:source.page?.id||''});
 navigateResource(resource.id);return true;
}
function requirePageInsertion(projectId,pageId,origin){
 if(!editable()||state.mode!=='edit'||state.route!=='page'||['spreadsheet','smartTable','graph','board'].includes(currentPage()?.kind))throw new Error('需要进入页面编辑模式并具有编辑权限。');
 if(project()?.id!==projectId||currentPage()?.id!==pageId)throw new Error('页面或工程已改变，请重新选择插入位置。');
 if(origin&&!matchesResourceSession(session,origin))throw new Error('工作空间或工程保存位置已改变，请重新选择资料。');
 if(origin?.viewVersion!==undefined&&origin.viewVersion!==placementViewVersion)throw new Error('页面视图已改变，请重新拖动组件。');
 if(richEditorOpen||projectManager.busy)throw new Error('请先完成当前编辑窗口中的操作。');
 return currentPage();
}
async function finishInsertedBlock(ops,pageId,blockId,label,origin,interaction){
 const result=await commitAutomation({session,ops,commit});
 if(matchesResourceSession(session,origin)&&state.route==='page'&&state.mode==='edit'&&currentPage()?.id===pageId&&currentPage().blocks.some(block=>block.id===blockId)&&editorInteraction===interaction&&!textFocus()){
  state.selectedBlockId=blockId;render({force:true});sendPresence();$(`[data-block="${blockId}"]`)?.scrollIntoView({block:'center',behavior:'smooth'});
 }
 toast(result.status==='saved'?`${label}已插入。`:`${label}已提交，正在等待保存确认，请勿重复插入。`);return true;
}
async function insertResource(resource,{pageId}={}){
 if(currentPlacementPage()?.id!==pageId||!editable())throw new Error('当前页面没有可用的编辑权限。');
 beginResourceDrag(resource,{context:resourceContext()});
 const page=currentPlacementPage(),candidate=state.route==='home'?state.selectedHomeModuleId:state.selectedBlockId,selected=page.blocks.some(block=>block.id===candidate)?candidate:'';
 const placement=planBlockPlacement(page,selected?{position:'after',targetId:selected}:{position:'append'});
 return placePaletteBlock({resource,projectId:project().id,pageId,placement,origin:placementContext()});
}
function beginResourceDrag(resource,{context}={}){
 const now=resourceContext();
 if(!context||['surface','projectId','workspaceId','shared','localId','clientId','pageId','route','viewVersion'].some(key=>now[key]!==context[key]))throw new Error('页面或工作空间已改变，请重新打开资料。');
 if(!currentPlacementPage()||!editable())throw new Error('请在具有编辑权限的页面中放置资料。');
 if(richEditorOpen||projectManager.busy||state.placementPending||state.homeDraft?.pending||state.homeDraft?.conflict||[...composingFields.values()].some(el=>el.isConnected))throw new Error('请先完成当前编辑操作，再拖入资料。');
 resolveResource(project(),resource);
 if(resource.kind==='markdown'&&state.route==='page'&&resource.pageId===state.pageId)throw Error('无法将 Markdown 文档引用到自身。');
 if(state.route==='home'){if(!state.homeEditing)editHome();return state.homeEditing&&editable();}
 if(state.mode!=='edit')editCurrentPage();return state.mode==='edit'&&editable();
}
function placementContext(){return {...captureResourceSession(session),viewVersion:placementViewVersion,route:state.route,pageId:currentPlacementPage()?.id||'',mode:canvasEditing()?'edit':'read'};}
function paletteBlock(type,pageId=''){
 if(RESOURCE_BLOCK_TYPES.includes(type))return createBlock(type,{unconfigured:true});
 return createBlock(type,{content:type==='heading'?'新的章节':type==='callout'?'在这里写下需要强调的内容。':'',
  pageId:type==='pageLink'?(project().pages.find(p=>!p.archived&&p.id!==pageId)?.id||''):''});
}
async function placeHomePaletteBlock(request,moving=false){
 if(state.placementPending)throw new Error('组件排布正在处理，请等待完成。');
 const origin=request.origin||placementContext();state.placementPending=true;
 try{
  const options={getPage:currentPlacementPage,getProject:project,getContext:placementContext,isEditable:()=>editable()&&state.route==='home'&&state.homeEditing&&!state.homeDraft?.pending&&!state.homeDraft?.conflict,flushDrafts,flushWrites:()=>session.flushLocalWrites?.(),isBusy:()=>richEditorOpen||projectManager.busy||!!homeUploads?.hasPendingUploads()};
  await preparePagePlacement({...request,origin},options);
  if(!matchesResourceSession(session,origin)||origin.viewVersion!==placementViewVersion||!options.isEditable())throw new Error('首页或权限已改变，请重新放置。');
  let moduleId=request.blockId;
  if(moving)changeTrackedHomeDraft(changeHomeDraft(state.homeDraft,moveHomeModule(state.homeDraft.value,request.blockId,request.placement)));
  else if(request.resource){const result=placeHomeResource(project(),state.homeDraft,request.resource,request.placement);changeTrackedHomeDraft(result.draft);moduleId=result.module.id;}
  else {const result=placeHomeBlock(state.homeDraft.value,paletteBlock(request.type),request.placement);changeTrackedHomeDraft(changeHomeDraft(state.homeDraft,result.home));moduleId=result.module.id;}
  state.selectedHomeModuleId=moduleId;persistHomeDraft();state.homeError='';toast('已更新首页草稿，点击“保存首页”后生效。');return true;
 }finally{state.placementPending=false;if(state.route==='home')render({force:true});}
}
function placementDragChanged(active){
 state.placementDragging=active;queueMicrotask(sendPresence);
 if(!active)queueMicrotask(()=>{if(state.needsRender&&!state.placementPending&&!state.pointerActive&&!textFocus()&&!rendering)render({force:true});});
}
async function placePaletteBlock(request,moving=false){
 if(state.route==='home')return placeHomePaletteBlock(request,moving);
 if(state.placementPending)throw new Error('组件排布正在保存，请等待完成。');
 const origin=request.origin||placementContext(),interaction=editorInteraction;
 state.placementPending=true;
 try{
  await preparePagePlacement({...request,origin},{getPage:currentPage,getProject:project,getContext:placementContext,isEditable:()=>editable()&&state.route==='page'&&state.mode==='edit',flushDrafts,flushWrites:()=>session.flushLocalWrites?.(),isBusy:()=>richEditorOpen||projectManager.busy||[...composingFields.values()].some(el=>el.isConnected)});
  // The awaited helper can yield to other microtasks before this continuation.
  // Fetch and validate the live page again in the same turn as build + commit.
  const page=requirePageInsertion(request.projectId,request.pageId,origin);
  const embedding=request.resource?prepareResourceEmbedding(project(),request.resource):null;
  const block=embedding?.block||(moving?page.blocks.find(block=>block.id===request.blockId):paletteBlock(request.type,page.id));
  const ops=moving?buildBlockMoveOperations(page,request.blockId,request.placement):[...(embedding?.operations||[]),...buildPlacementOperations(page,block,request.placement)];
  if(!ops.length)return false;
  if(!moving)return await finishInsertedBlock(ops,page.id,block.id,embedding?'资料':'组件',origin,interaction);
  const result=await commitAutomation({session,ops,commit});
  if(matchesResourceSession(session,origin)&&placementViewVersion===origin.viewVersion&&state.route==='page'&&state.mode==='edit'&&currentPage()?.id===page.id&&currentPage().blocks.some(item=>item.id===block.id)&&editorInteraction===interaction&&!textFocus()){
   state.selectedBlockId=block.id;render({force:true});sendPresence();
  }
  toast(result.status==='saved'?'内容块排布已保存。':'排布已提交，正在等待保存确认，请勿重复拖动。');return true;
 }finally{
  state.placementPending=false;
  if(state.needsRender&&!state.placementDragging&&!state.pointerActive&&!textFocus())render({force:true});
 }
}
const insertPaletteComponent=request=>placePaletteBlock(request);
const movePaletteBlock=request=>placePaletteBlock(request,true);

const fieldDrafts=editorDraftStore(session,'fields');
const homeDrafts=editorDraftStore(session,'home');
function otherEditorDrafts(){
 if(!session.workspace||!currentProjectId)return [];
 return [
  ...fieldDrafts.list(currentProjectId,draftWriter).map(record=>({...record,kind:'fields'})),
  ...homeDrafts.list(currentProjectId,draftWriter)
   .filter(record=>record.value.projectId===currentProjectId&&homeDraftDirty(record.value))
   .map(record=>({...record,kind:'home'}))
 ];
}
function readEditorDrafts(){
 const read=store=>store.read(currentProjectId,draftWriter)?.value;
 state.drafts=read(fieldDrafts)||{};
 const home=read(homeDrafts);state.homeDraft=home?.projectId===currentProjectId?home:null;
}
function writeEditorDraft(store,value,projectId=currentProjectId,writer=draftWriter){
 if(!session.workspace||!projectId)return false;
 if(store.write(projectId,writer,value))return true;
 toast('草稿未能写入浏览器存储，请先导出备份。','error');return false;
}
const bookmarkKey=()=>session.storageKey(`linkweave:bookmarks:${project()?.id||'local'}`);
const recentKey=()=>session.storageKey(`linkweave:read:${project()?.id||'local'}`);
const bookmarks=()=>readStore(bookmarkKey(),[]);
function readRelationSourceHistory(snapshot){
 const pages=new Map(snapshot.pages.filter(page=>!page.archived&&page.kind==='smartTable').map(page=>[page.id,page.resourceId]));
 const resourceIds=pageIds=>Array.isArray(pageIds)?[...new Set(pageIds.map(id=>pages.get(id)).filter(Boolean))]:[];
 return {recent:resourceIds(readStore(recentKey(),[])),starred:resourceIds(bookmarks())};
}
function persistDrafts(){return writeEditorDraft(fieldDrafts,state.drafts);}
const sameHome=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
let homeHistoryBase=null;
function homeUndoScope(){
 if(sameHome(homeHistoryBase,state.homeDraft?.base))return;
 homeHistoryBase=state.homeDraft?.base;
 homeEditHistory.reset(state.homeDraft);
}
function changeTrackedHomeDraft(next){
 homeUndoScope();
 const input=document.activeElement;
 const key=nativeTextUndo(input)?[input.closest('[data-home-module],[data-home-owner]')?.dataset.homeModule||input.closest('[data-home-owner]')?.dataset.homeOwner,input.dataset.homeField||input.dataset.homeBlockField||'title'].join(':'):'';
 homeEditHistory.record(next,key);
 state.homeDraft=next;
}
function persistHomeDraft(){
 return writeEditorDraft(homeDrafts,homeDraftDirty(state.homeDraft)||state.homeDraft?.pending?state.homeDraft:null);
}
function clearHomeUploads(){const prior=homeUploads;homeUploads=null;prior?.cancel();}
function ensureHomeUploads(){
 if(!state.homeDraft)return undefined;
 if(homeUploads?.projectId===currentProjectId)return homeUploads;
 clearHomeUploads();const pid=currentProjectId;let created;
 const active=()=>homeUploads===created&&state.homeDraft?.projectId===pid&&session.role!=='reader'&&!session.blocked;
 created=createHomeUploadSession({projectId:pid,
  getHome:()=>active()?state.homeDraft.value:null,
  onChange:value=>{if(!active())return;changeTrackedHomeDraft(changeHomeDraft(state.homeDraft,value));state.homeError='';persistHomeDraft();renderStatus();},
  onError:error=>{if(!active())return;state.homeError=error.message;renderStatus();if(state.route!=='home')toast(error.message,'error');}
 });homeUploads=created;created.subscribe(()=>renderStatus());return created;
}
function restorePageContext(){
 if(!pageRouteReady||!pendingPageContextId||!session.workspace||!hasProjectSnapshot(session)||!session.ready)return false;
 const context=readPageEditContext(sessionStorage,session,pendingPageContextId);
 if(!context||context.hash!==(location.hash||'#/home')){pendingPageContextId='';return false;}
 const restored=pageEditState(context,project(),{writable:editable()});pendingPageContextId='';
 if(!restored)return false;
 if(isDraftWriter(context.draftWriter)&&context.draftWriter!==draftWriter){
  draftWriter=context.draftWriter;rememberEditorDraftWriter(history,draftWriter);readEditorDrafts();
  state.drafts=reconcileDrafts(state.drafts,session.authoritative||project(),session.pending);
 }
 const {scrollTop,scrollLeft,sidebarScrollTop,panelExpanded,...ui}=restored;Object.assign(state,ui);
 if(state.homeEditing){
  state.homeDraft=beginHomeDraft(project().id,session.authoritative?.home||project().home||createDefaultHome(),state.homeDraft,session.pending);
  if(!state.homeDraft.value.modules.some(module=>module.id===state.selectedHomeModuleId))state.selectedHomeModuleId='';
  persistHomeDraft();
 }
 activePageContextId=context.id;pageRestoreView={hash:context.hash,scrollTop,scrollLeft,sidebarScrollTop,panelExpanded,interaction:editorInteraction};
 const url=new URL(location.href);url.searchParams.delete('resumeContext');history.replaceState({...history.state,wenshuPageContext:context.id},'',url);
 return true;
}
function applyRestoredPageView(){
 const view=pageRestoreView;if(!view)return;pageRestoreView=null;
 const apply=()=>{
  if(view.hash!==(location.hash||'#/home')||view.interaction!==editorInteraction)return;
  const main=$('#main-content'),sidebar=$('#sidebar');if(main){main.scrollTop=view.scrollTop;main.scrollLeft=view.scrollLeft;if(view.panelExpanded!==null)setEditorPanelExpanded(main,view.panelExpanded);}if(sidebar)sidebar.scrollTop=view.sidebarScrollTop;
 };
 apply();requestAnimationFrame(apply);
}
function persistActivePageContext(){
 if(!activePageContextId||!session.workspace||!hasProjectSnapshot(session))return;
 const previous=readPageEditContext(sessionStorage,session,activePageContextId);
 if(previous?.hash!==(location.hash||'#/home'))return;
 try{writePageEditContext(sessionStorage,session,pageGraphContextSnapshot({id:previous.id}));}catch{/* An earlier safe context remains available; draft storage reports its own failures. */}
}
function reloadPageDraftsAfterCache(){
 if(!session.workspace||!currentProjectId)return;
 // A newer document may have saved or cancelled these drafts while this one
 // was in BFCache. Reload before resume() can emit and persist stale memory.
 // Keep memory-only recovery data if its last outgoing write actually failed.
 if(pageHideStored.drafts!==false)state.drafts=fieldDrafts.read(currentProjectId,draftWriter)?.value||{};
 if(pageHideStored.home!==false){
  const saved=homeDrafts.read(currentProjectId,draftWriter)?.value;state.homeDraft=saved?.projectId===currentProjectId?saved:null;
  if(!state.homeDraft){state.homeEditing=false;state.selectedHomeModuleId='';state.homeError='';}
 }
}
document.addEventListener('model-review-close',()=>queueMicrotask(()=>{
 if(state.needsRender&&!rendering&&!textFocus())render({force:true});
}));
function textFocus(){return !!document.querySelector('#rename-resource-form,.model-review[open],.equation-editor[open]')||!!document.activeElement?.matches('[data-block-field],[data-page-field],[data-block-prop],#home-root input,#home-root textarea,#home-root select,#home-root [contenteditable=true],#home-root [contenteditable=plaintext-only],[data-inline-tools] *');}
let previousPage,memberKey;
const articlePeers=articlePresence({previewRange,session,currentPage,state,board:()=>typedPageController});
// Long Markdown already has an editable rendering. Rebuild its hidden
// reading copy once, immediately before revealing it, including remote edits.
const deferredPreviews=new WeakSet();
function deferHiddenPreview(section,length){
 if(!section||length<1024&&!deferredPreviews.has(section))return false;
 if(!section.querySelector(':scope > .inline-block-editor [data-smart-text]'))return false;
 deferredPreviews.add(section);
 return true;
}
function sameArticleBlock(block,previous){
 if(block===previous)return true;
 if(!previous)return false;
 // A snapshot can clone an unchanged workbook or collection of model notes.
 // Compare nested payloads only when their references differ.
 const keys=Object.keys(block);
 return keys.length===Object.keys(previous).length&&keys.every(key=>{
  const a=block[key],b=previous[key];
  return Object.is(a,b)||(a&&b&&typeof a==='object'&&typeof b==='object'&&JSON.stringify(a)===JSON.stringify(b));
 });
}
function syncArticle(page,prior){
 const root=$('#main-content'),grid=root.querySelector('#block-grid');
 if(!grid||prior?.id!==page?.id||!page)return;
 const previous=new Map(prior.blocks.map(b=>[b.id,b]));
 let resize=false;
 const fields=root.querySelectorAll('[data-block-field],[data-page-field]');
 for(const el of fields){
  const target=el.wikiField?.target;
  if(!target||target.pageId!==page.id||target.field==='icon'||el.wikiComposing)continue;
  const draft=state.drafts[editorFieldKey(el)];
  const base=fieldValue(project(),target);
  if(base===undefined||draft?.conflict)continue;
  el.wikiField.base=draft?.base??base;
  const value=draft?.value??base;
  if(el.value===value)continue;
  updateTextControl(el,value);
  if(el.matches('textarea.block-textarea,.summary-input'))resize=true;
 }
 if(prior.title!==page.title||prior.summary!==page.summary||prior.icon!==page.icon)
  refreshArticlePreview(root,page,project(),state.drafts,{pageId:page.id,field:'title'});
 const sections=new Map([...grid.querySelectorAll(':scope > .wiki-block')].map(el=>[el.dataset.block,el]));
 const structure=page.blocks.length!==sections.size||page.blocks.some((b,i)=>prior.blocks[i]?.id!==b.id||b.span!==previous.get(b.id)?.span||b.height!==previous.get(b.id)?.height);
 if(structure&&!state.placementDragging&&!state.resizing){
  const template=document.createElement('template');
  template.innerHTML=renderArticle(page,project(),{editing:state.mode==='edit'&&editable(),selectedBlockIds:state.selectedBlockIds,drafts:state.drafts,pageLinks:projectPageLinks(project(),{session})}).html;
  const next=new Map([...template.content.querySelectorAll('#block-grid > .wiki-block')].map(el=>[el.dataset.block,el]));
  for(const [id,el] of sections)if(!next.has(id)&&!el.contains(document.activeElement))el.remove();
  let end=grid.querySelector(':scope > .insert-block');
  for(const [id,fresh] of [...next].reverse()){
   const el=sections.get(id)||fresh;
   if(el!==fresh)for(const attr of ['style','data-height','data-span']){
    if(fresh.hasAttribute(attr))el.setAttribute(attr,fresh.getAttribute(attr));else el.removeAttribute(attr);
   }
   if(el.nextElementSibling!==end||!el.isConnected){
    if(el.isConnected&&grid.moveBefore)grid.moveBefore(el,end);
    else if(!el.contains(document.activeElement))grid.insertBefore(el,end);
   }
   end=el;
  }
  if(next.size)grid.querySelector(':scope > .article-empty')?.remove();
 }
 for(const b of page.blocks){
  const old=previous.get(b.id),section=sections.get(b.id);
  if(!section||sameArticleBlock(b,old))continue;
  if(deferHiddenPreview(section,b.content?.length||0))continue;
  const preview=refreshArticlePreview(root,page,project(),state.drafts,{pageId:page.id,blockId:b.id,field:'content'},section,b);
  if(preview)hydrateMermaids(preview);
 }
 if(resize||structure)resizeTextareas();
}
function onProject(p,meta={},prior){
 wikiAuthors.refresh();
 if((!p||currentProjectId!==p.id||['snapshot','enter'].includes(meta.origin))&&$('#wiki-modal[open] .tag-browser'))closeModal();
 if(!p||currentProjectId!==p.id)clearVideoProgress();
 // A board-only update cannot change navigation, article fields or the
 // breadcrumb. Leave open menus and the rest of the workspace intact.
 if(meta.boardOnly&&typedPageController?.kind==='board'&&typedPageController.sameSession()&&
    currentProjectId===p?.id&&!state.homeDraft&&!Object.keys(state.drafts).length){
  typedPageController.refresh();renderStatus();return;
 }
 activeSmartHost?.refresh();
 scheduleInitialAction();resourceAccess?.refresh();
 if(!p){render({force:true});return;}
 if(meta.origin==='enter'&&session.isShared)projectManager.syncURL();
 const changed=currentProjectId!==p.id;
 if(changed){state.query='';state.tag='';state.untagged=false;closeDiagramPreview();clearHomeUploads();activePageContextId='';pageRestoreView=null;currentProjectId=p.id;readEditorDrafts();state.selectedBlockId='';state.selectedHomeModuleId='';state.lastRemoved=null;state.homeEditing=false;state.homeError='';}
 if(session.isShared||session.status!=='local-saving')state.drafts=reconcileDrafts(state.drafts,p,session.pending,{shared:session.isShared});persistDrafts();
 if(session.role==='reader'){clearHomeUploads();state.mode='read';state.homeEditing=false;}
 if(state.homeDraft&&session.ready&&(session.isShared||session.status==='local')){
  state.homeDraft=reconcileHomeDraft(state.homeDraft,session.authoritative?.home||p.home||createDefaultHome(),session.pending);
  if(!state.homeDraft){clearHomeUploads();state.homeEditing=false;state.homeError='';}persistHomeDraft();
 }
 if(state.route==='page'&&!currentPage()&&!(typedPageController?.isDirty()||typedPageController?.isBusy())){state.route='home';state.pageId='';}
 restorePageContext();
 const reading=prior&&session.isShared&&meta.origin==='remote'&&articlePeers.selectedPreview();
 if(prior&&session.isShared&&!changed&&(textFocus()||reading)&&state.route==='page'&&meta.origin!=='local')syncArticle(currentPage(),prior);
 if(meta.origin==='remote'&&(textFocus()||reading)){interactiveCleanup?.refreshPersonInfo?.();interactiveCleanup?.refreshRelationSources?.();state.needsRender=true;renderSidebar();renderStatus();return;}
 render({force:changed||meta.origin==='enter'});
 if(['snapshot','enter'].includes(meta.origin))sendPresence();
}
function onOutcome(outcome){
 if(outcome.context?.kind==='wiki-undo'){
  if(outcome.status==='ack'&&outcome.context.projectId===currentProjectId&&state.lastRemoved?.pageId===outcome.context.pageId&&state.lastRemoved.blocks.every(block=>outcome.context.blockIds?.includes(block.id))){state.lastRemoved=null;render({force:true});}
  return;
 }
 if(outcome.context?.kind==='home-layout'){
  const pid=outcome.context.projectId,writer=outcome.context.draftWriter||draftWriter,active=pid===currentProjectId&&writer===draftWriter;
  const prior=active?state.homeDraft:homeDrafts.read(pid,writer)?.value;
  const next=settleHomeSave(prior,outcome);writeEditorDraft(homeDrafts,next,pid,writer);
  if(active){state.homeDraft=next;if(outcome.status==='ack'&&!next){clearHomeUploads();state.homeEditing=false;state.homeError='';}else if(outcome.status==='rejected')state.homeError=next?.conflict?'首页已被其他成员修改。你的草稿已保留。':'首页未保存，请检查连接或存储状态后重试。';if(state.route==='home')queueMicrotask(()=>render({force:true}));else renderStatus();}
  return;
 }
 if(!['wiki-field','wiki-fields','wiki-recovery-copy'].includes(outcome.context?.kind))return;
 const pid=outcome.context.projectId||outcome.project?.id,writer=outcome.context.draftWriter||draftWriter;if(!pid)return;
 const active=pid===currentProjectId&&writer===draftWriter;
 const original=active?state.drafts:fieldDrafts.read(pid,writer)?.value||{};
 const updated=settleDrafts(original,outcome);
 const entries=outcome.context.kind==='wiki-fields'?outcome.context.entries:[outcome.context];
 if(active){state.drafts=updated;if(outcome.status==='ack'&&outcome.context.kind!=='wiki-recovery-copy')for(const el of document.querySelectorAll('[data-block-field],[data-page-field]')){const target=el.wikiField?.target,entry=target&&entries.find(e=>e.key===draftKey(target.pageId,target.blockId,target.field));if(entry)el.wikiField.base=structuredClone(entry.value);}}
 writeEditorDraft(fieldDrafts,updated,pid,writer);
 if(active&&outcome.status==='ack')for(const entry of entries)if(updated[entry.key]&&!updated[entry.key].conflict)scheduleDraft(entry.key);
}
const showActivity=activityRoster(session,p=>{
 const page=state.route==='page'&&currentPage();
 if(page&&p.pageId===page.id||state.route==='home'&&p.surface==='home')return true;
 const key=peerSource(p);
 if(!key)return false;
 if(page?.resourceId||page?.docId)return key===sourceKey(page);
 if(state.route==='resource')return key===(document.querySelector('[data-resource-page]')?.dataset.resourcePage||state.resourceId);
 return (state.route==='home'?project()?.home?.modules:page?.blocks)?.some(item=>key===blockSource(item,page));
});
function onPeers(peers,change){
 if(!change?.cursorOnly)showActivity();
 articlePeers.draw();typedPageController?.renderPeers?.();
 if(change?.stableMembers)return;
 const key=JSON.stringify(session.peers.map(({clientId,nickname,role,color,avatarUrl})=>[clientId,nickname,role,color,avatarUrl]));
 if(key!==memberKey){memberKey=key;renderSidebarFooter();renderStatus();}
}
function onSessionStatus(){
 scheduleInitialAction();resourceAccess?.refresh();
 interactiveCleanup?.refreshAttachmentAccess?.();
 interactiveCleanup?.refreshPersonInfo?.();
 interactiveCleanup?.refreshRelationSources?.();
 if(session.role==='reader'||session.blocked)clearHomeUploads();
 typedPageController?.refresh();activeSmartHost?.refresh();resizeCleanup?.refresh?.();contextMenus?.refresh();
 renderStatus();
 if(!hasProjectSnapshot(session)){render({force:true});return;}
 const access=`${session.isShared}:${session.role}:${session.writable}:${session.blocked}`;
 if(access!==lastAccess){lastAccess=access;if(project()){if(state.homeEditing&&!editable()){state.homeEditing=false;render({force:true});}else{renderTopbar();renderSidebar();}}}
}
function editCurrentPage(){
 if(!currentPage())return;
 if(!canEditPage(state.pageId))return toast('当前页面仅可阅读。','error');
 const action=pageEditAction(session);
 if(action==='authenticate'){joinProjectModal(session.room?.projectId||project().id,'editor',{editAfterJoin:true});return;}
 if(action==='wait'){toast('正在恢复项目连接，连接后即可继续编辑。');return;}
 flushDrafts();state.mode='edit';state.selectedBlockId='';render({force:true,articleMode:true});sendPresence();
}
function finishPageEditing(){
 if(state.route!=='page'||state.mode!=='edit')return;
 flushDrafts();state.mode='read';state.selectedBlockId='';render({force:true,articleMode:true});sendPresence();
}
function routeFromHash(){
 rememberEditorDraftWriter(history,draftWriter);
 contextMenus?.close();
 if(location.hash!==acceptedHash&&typedPageController&&!typedPageController.canLeave()){pendingPageEditId='';history.replaceState(null,'',acceptedHash);return;}
 if(location.hash!==acceptedHash&&activeSmartHost&&!activeSmartHost.canLeave()){pendingPageEditId='';history.replaceState(null,'',acceptedHash);return;}
 if(location.hash!==acceptedHash&&activeSmartHost){activeSmartHost.destroy();activeSmartHost=null;richEditorOpen=false;}
 if(location.hash!==acceptedHash){typedPageController?.destroy();typedPageController=null;clearVideoProgress();}
 acceptedHash=location.hash||'#/home';
 editorInteraction++;
 closeDiagramPreview();
 const hash=location.hash.replace(/^#\/?/,''),target=parseWikiTarget(hash?'#/'+hash:'');
 state.resourceId='';
 if(hash.startsWith('resource/')){state.resourceId=target?.id||'';state.route='resource';state.pageId='';state.mode='read';}
 else if(hash.startsWith('page/')){state.pageId=target?.id||'';state.route='page';}
 else if(['home','search','bookmarks','recent','archives','trash','plots','webgl'].includes(hash)){state.route=hash;state.pageId='';}
 else {state.route='home';state.pageId='';}
 pageRouteReady=true;
 const editRequested=state.route==='page'&&state.pageId===pendingPageEditId;pendingPageEditId='';
 state.selectedBlockId='';
 if(state.route==='page'&&project()?.pages?.some(p=>p.id===state.pageId&&p.vault)){
  state.route='archives';state.pageId='';state.mode='read';
 }
 if(state.route==='page'&&currentPage()){const old=readStore(recentKey(),[]).filter(id=>id!==state.pageId);writeStore(recentKey(),[state.pageId,...old].slice(0,30));}
 const restored=restorePageContext();
 document.body.classList.remove('sidebar-open');render({force:true});if(!restored)$('#main-content').scrollTop=0;sendPresence();if(editRequested)editCurrentPage();
}
function openPageForEditing(id){
 if(state.route==='page'&&state.pageId===id){editCurrentPage();return;}
 pendingPageEditId=id;navigatePage(id);
}
function navigatePage(id){flushDrafts();location.hash=`/page/${encodeURIComponent(id)}`;if(state.pageId===id){render({force:true});sendPresence();}}
function navigateResource(id){flushDrafts();const hash=`#/resource/${encodeURIComponent(id)}`;if(location.hash===hash)routeFromHash();else location.hash=hash;}
function navigate(route){flushDrafts();location.hash=`/${route}`;if(state.route===route)render({force:true});}
function mountBoardView(main,source){
 main.innerHTML='<section class="board-page-view typed-page-view"><p class="typed-page-notice" role="status" hidden></p><div id="board-editor"></div></section>';
 const notice=main.querySelector('.typed-page-notice');
 typedPageController=mountBoardPage(main.querySelector('#board-editor'),{session,commit,...source,
  onState:()=>renderStatus(),
  onMessage:(text,error)=>{notice.hidden=!text;notice.textContent=text;notice.classList.toggle('is-error',!!error);},
 });
 if(source.resourceId)typedPageController.resourceRoute=state.resourceId;
 const dock=main.querySelector('.board-export');
 if(dock){
  dock.addEventListener('click',event=>{
   if(!dock.hidden&&event.target.closest('[data-action]'))main.querySelector('[data-board="export"]')?.click();
  });
  const add=(action,label,symbol)=>dock.querySelector('small').insertAdjacentHTML('beforebegin',`<button type="button" class="board-tool" data-action="${action}">${icon(symbol,18)}<span>${label}</span></button>`);
  add('export-markdown','导出 Markdown','download');
  if(editable())add(source.pageId?'import-board-markdown':'import-markdown',source.pageId?'追加 Markdown':'导入 Markdown 副本','upload');
 }
}
function articleOptions(page){
 return {editing:state.mode==='edit'&&editable(),selectedBlockId:state.selectedBlockId,selectedBlockIds:state.selectedBlockIds,
  drafts:state.drafts,bookmarked:bookmarks().includes(page.id),lastRemoved:state.lastRemoved?.pageId===page.id,editAction:pageEditAction(session)};
}
function mountArticleTools(main,page){
 if(state.route!=='page'||!page||['spreadsheet','smartTable','graph','board'].includes(page.kind)||state.mode!=='edit'||!editable())return;
 paletteCleanup=mountComponentPalette({root:main,getPage:currentPage,getProject:project,getContext:placementContext,isEditable:()=>editable()&&state.mode==='edit'&&state.route==='page'&&!state.placementPending,onInsert:insertPaletteComponent,onInsertResource:insertPaletteComponent,onMove:movePaletteBlock,onDragStateChange:placementDragChanged,onError:error=>toast(error.message,'error')});
 mountCanvasResize();
}
function render({force=false,articleMode=false}={}){
 if(rendering)return;
 if(typedPageController&&((state.route==='page'&&state.pageId===typedPageController.pageId)||(state.route==='resource'&&state.resourceId===typedPageController.resourceRoute))&&(typedPageController.sameSession()||typedPageController.isDirty()||typedPageController.isBusy()||typedPageController.isInteracting?.())){
  typedPageController.refresh();renderSidebar();renderTopbar();renderStatus();resourceAccess?.refresh();return;
 }
 if(typedPageController){typedPageController.destroy();typedPageController=null;}
 if(!project()){renderedArticle=null;paletteCleanup?.();paletteCleanup=null;clearInteractiveBlocks();placementViewVersion++;renderEmptyWorkspace();return;}
 if(!hasProjectSnapshot(session)){renderedArticle=null;paletteCleanup?.();paletteCleanup=null;clearInteractiveBlocks();placementViewVersion++;renderSidebar();renderTopbar();$('#main-content').innerHTML=`<div class="search-wrap"><h1>${session.blocked?'重新连接工作空间':'正在打开服务器项目'}</h1><p class="subtitle">项目 ${esc(session.room.projectId)}${session.blocked?' 的会话已过期，请输入密码重新加入。':' 的内容将在服务器身份验证后显示。'}</p><button class="button primary" data-action="workspace">${session.blocked?'重新加入项目':'查看项目连接'}</button></div>`;renderStatus();return;}
 if(!force&&(textFocus()||state.pointerActive||state.marqueeActive||state.placementDragging||state.placementPending||state.resizing||state.resizePending)){interactiveCleanup?.refreshPersonInfo?.();interactiveCleanup?.refreshRelationSources?.();state.needsRender=true;renderSidebar();renderStatus();return;}
 const canReuse=articleMode&&!state.needsRender&&!state.placementPending&&!state.resizePending&&!richEditorOpen;
 rendering=true;state.needsRender=false;placementViewVersion++;
 try{
 const main=$('#main-content'),renderKey=`${project().id}:${state.route}:${state.pageId}:${state.resourceId}`;
 const p=currentPage();
 resizeCleanup?.();resizeCleanup=null;paletteCleanup?.();paletteCleanup=null;
 if(canReuse&&state.route==='page'&&p&&renderedArticle?.page===p&&renderedArticle.project===project()&&
   renderedArticle.writable===editable()&&!Object.values(state.drafts).some(draft=>draft.pageId===p.id)&&
   updateArticleMode(main,p,project(),articleOptions(p),renderedArticle.headings)){
  renderTopbar();articlePeers.draw();mountEditorPanel(main);captureRenderedFields(main.querySelector('[data-editor-panel]')??main);
  resizeTextareas();mountArticleTools(main,p);renderStatus();resourceAccess?.refresh();return;
 }
 renderedArticle=null;clearInteractiveBlocks();homeController?.destroy();homeController=null;
 const focusBlockId=main.dataset.renderKey===renderKey&&document.activeElement?.matches('.wiki-block[tabindex="0"]')?document.activeElement.dataset.block:'';
 const retainedMedia=new Map(main.dataset.renderKey===renderKey?[...main.querySelectorAll('.wiki-block img,.wiki-block video')].map(el=>[`${el.closest('.wiki-block').dataset.block}:${el.tagName}:${el.getAttribute('src')}`,{el,playing:el.tagName==='VIDEO'&&!el.paused&&!el.ended}]):[]);
 renderSidebar();renderTopbar();
 if(state.route==='page'&&p?.kind==='board'){
  document.title=`${p.title} · ${project().name} · 络简`;
  mountBoardView(main,{pageId:p.id});
 }
 else if(state.route==='page'&&p?.kind==='spreadsheet'){
  document.title=`${p.title} · ${project().name} · 络简`;
  main.innerHTML='<section class="typed-page-view"><p class="typed-page-notice" role="status" hidden></p><div id="typed-spreadsheet-editor"></div></section>';
  typedPageController=mountTypedSpreadsheetPage($('#typed-spreadsheet-editor'),{session,pageId:p.id,commit,onConvertToSmartTable:(workbook,context)=>convertToSmartTable(workbook,p.title,context),onClose:()=>{typedPageController=null;navigate(p.parentId?'page/'+p.parentId:'home');},onState:()=>renderStatus(),onMessage:(text,error)=>{const notice=main.querySelector('.typed-page-notice');if(notice){notice.hidden=!text;notice.textContent=text;notice.classList.toggle('is-error',!!error);}}});
 }
 else if(state.route==='page'&&p?.kind==='smartTable'){
  document.title=`${p.title} · ${project().name} · 络简`;
  main.innerHTML='<section class="typed-page-view"><p class="typed-page-notice" role="status" hidden></p><div id="typed-smart-document-editor"></div></section>';
  typedPageController=mountTypedSmartDocumentPage($('#typed-smart-document-editor'),{session,pageId:p.id,commit,getRelationSourceHistory:readRelationSourceHistory,onClose:()=>{typedPageController=null;navigate(p.parentId?'page/'+p.parentId:'home');},onState:()=>renderStatus(),onMessage:(text,error)=>{const notice=main.querySelector('.typed-page-notice');if(notice){notice.hidden=!text;notice.textContent=text;notice.classList.toggle('is-error',!!error);}}});
 }
 else if(state.route==='page'&&p){
  document.title=`${p.title} · ${project().name} · 络简`;
  const article=renderArticle(p,project(),{...articleOptions(p),pageLinks:projectPageLinks(project(),{session})});
  main.innerHTML=article.html;renderedArticle={page:p,project:project(),headings:article.headings,writable:editable()};
 }
 else if(state.route==='resource'){
  const current=currentResource();document.title=`${current?.record.title||'资料'} · ${project().name} · 络简`;
  if(current?.record.kind==='visualBoard'&&current.source.resource){
   mountBoardView(main,{resourceId:current.source.resource.id});
  }else if(current?.record.kind==='smartTable'&&current.source.resource){
   main.innerHTML='<section class="typed-page-view"><p class="typed-page-notice" role="status" hidden></p><div id="typed-smart-document-editor"></div></section>';
   const entry=initialSmartResource?.hash===location.hash ? initialSmartResource : {};
   typedPageController=mountSmartDocumentHost($('#typed-smart-document-editor'),{session,resourceId:current.source.resource.id,commit,...entry,getRelationSourceHistory:readRelationSourceHistory,onClose:()=>{typedPageController=null;navigate('home');},onState:()=>renderStatus(),onMessage:(text,error)=>{const notice=main.querySelector('.typed-page-notice');if(notice){notice.hidden=!text;notice.textContent=text;notice.classList.toggle('is-error',!!error);}}});typedPageController.resourceRoute=state.resourceId;
  }else main.innerHTML=renderResourcePage(project(),state.resourceId,{editable:editable()});
 }
 else if(state.route==='plots'||state.route==='webgl'){$('#main-content').innerHTML=renderInteractivePages(project(),state.route==='plots'?'plot':'webgl',{editable:editable()});document.title=(state.route==='plots'?'函数绘图':'渲染预览')+' · '+project().name+' · 络简';}
 else if(state.route==='search')renderSearch();
 else if(state.route==='bookmarks'||state.route==='recent')renderSavedList();
 else if(state.route==='archives')renderArchives();
 else if(state.route==='trash')renderTrash();
 else renderHome();
 main.dataset.renderKey=renderKey;
 for(const el of main.querySelectorAll('.wiki-block img,.wiki-block video')){const retained=retainedMedia.get(`${el.closest('.wiki-block').dataset.block}:${el.tagName}:${el.getAttribute('src')}`);if(retained){for(const attr of ['alt','aria-label']){if(el.hasAttribute(attr))retained.el.setAttribute(attr,el.getAttribute(attr));}el.replaceWith(retained.el);if(retained.playing&&retained.el.paused)retained.el.play().catch(()=>{});}}
 if(focusBlockId)main.querySelector(`[data-block="${focusBlockId}"][tabindex="0"]`)?.focus({preventScroll:true});
 articlePeers.draw();previousPage=currentPage();mountEditorPanel(main);captureRenderedFields();hydrateMermaids(main);if(state.route!=='home')interactiveCleanup=mountInteractiveBlocks(main,{editable:editable(),onEdit:openRichBlockEditor,getAssetSession:assetSessionReader(),resolveResource:spreadsheetResourceResolver(),spreadsheetContext,resolveRelationSource:smartRelationResourceResolver(),pageLinks:projectPageLinks(project(),{session}),...smartPersonInfoOptions()});resizeTextareas();renderStatus();
 mountArticleTools(main,p);
 resourceAccess?.refresh();focusResourceSource();applyRestoredPageView();
 }catch(error){toast(`页面暂时无法显示：${error.message}`,'error');console.error(error);}finally{rendering=false;}
}
function renderEmptyWorkspace(){
 wikiAuthors.destroy();
 $('#sidebar').innerHTML='<a class="brand" href="/#/home"><span class="brand-title">络简</span></a><button class="nav-item" data-action="workspace">工作空间</button><button class="nav-item" data-action="create-project">新建工程</button>';
 $('#topbar').innerHTML='<div class="top-breadcrumb">工作空间</div>';
 if(session.room){
  const failed=session.blocked,expired=session.status==='expired';
  const title=expired?'请重新验证项目身份':failed?'服务器工程载入失败':session.status==='reconnecting'?'正在重新连接服务器工程':'正在连接服务器工程';
  const recovery=readStore(session.storageKey('linkweave:recoveries'),{})[session.room.projectId];
  $('#main-content').innerHTML=`<div class="empty-project-state"><h1 role="status">${title}</h1><p class="modal-note">项目 ${esc(session.room.projectId)}</p><div class="empty-project-actions">
   ${expired?'<button class="button primary" data-action="join-project">重新加入项目</button>':failed?'<button class="button primary" data-action="retry-workspace">重新连接</button>':''}
   ${failed&&recovery?.project?`<button class="button outline" data-export-recovery="${esc(session.room.projectId)}">导出未同步修改</button>`:''}
   <button class="button outline" data-action="workspace">打开工作空间</button></div></div>`;
  $('#app-status').textContent='';$('#app-status').renderedStatus=null;
  return;
 }
 const title=missingLocalProject?'当前工作空间找不到此本地工程':'选择或新建工程';
 $('#main-content').innerHTML=`<div class="empty-project-state"><h1 ${missingLocalProject?'data-missing-local-project':''}>${title}</h1>${missingLocalProject?'<p class="modal-note">可选择原工程文件夹重新导入。</p>':''}<div class="empty-project-actions"><button class="button primary" data-action="workspace">打开工作空间</button><button class="button outline" data-action="import-project-folder">导入工程文件夹</button><button class="button outline" data-action="create-project">新建工程</button><button class="button quiet" data-action="restore-demo">恢复示例工程</button></div></div>`;$('#app-status').textContent='';$('#app-status').renderedStatus=null;
}
function renderSidebar(){
 const p=project();if(!p)return;
 if(!hasProjectSnapshot(session)){$('#sidebar').innerHTML=`<a class="brand" href="#/home"><span class="brand-title">络简</span></a><div class="project-storage"><div><strong>服务器项目</strong><p>${esc(session.room.projectId)}</p></div></div><button class="button outline" data-action="workspace">连接项目</button>`;return;}
 $('#sidebar').innerHTML=renderWikiSidebar(p,{route:state.route,pageId:state.pageId,collapsed:state.collapsed,editable:session.writable&&manages(),canMove:id=>session.writable&&manages(id),canManagePages:managesPages(),pageMenu:session.writable||!!wpsLevel(),shared:session.isShared,bookmarkCount:bookmarks().length});
 renderSidebarFooter();
}
function renderSidebarFooter(){
 const target=$('#sidebar-bottom');if(!target)return;
 const peers=session.peers;
 const dots=session.isShared?peers.slice(0,4).map(p=>`<span class="member-dot" title="${esc(p.nickname)} · ${p.role==='reader'?'阅读者':'编辑者'}" style="background:${/^#[a-f\d]{6}$/i.test(p.color)?p.color:'#9db28d'}">${esc(p.nickname?.slice(0,1)||'人')}</span>`).join(''):'';
 target.innerHTML=`<div class="workspace-members">${session.isShared?`<div class="small-members">${dots}</div><span>${peers.length} 人在线</span><button class="text-link" data-action="share">分享项目</button>`:`<button class="button outline" data-action="create-project">${icon('plus',14)} 创建项目</button><button class="text-link" data-action="join-project">加入项目</button>`}</div><button class="button quiet small project-import-entry" data-action="import-project">${icon('upload',15)} ${esc(importActionLabel(projectImporter.snapshot()))}</button><div class="sidebar-foot"><a href="/api-docs.html" target="_blank" rel="noopener">API 接口</a><button data-action="help">${icon('help',13)} 使用指南</button><button data-action="profile" title="${session.room?.authProvider==='wps'?'当前 WPS 账号':'修改昵称'}">${icon('users',13)} ${esc(session.nickname)}</button></div>`;
 mountMemberAvatars(target,peers,session.room);
}
const wikiAuthors=createWikiAuthors(()=>{
 const active=hasProjectSnapshot(session)&&!session.blocked?project():null;
 const saved=active&&session.authoritative?.id===active.id?session.authoritative:active;
 const pending=session.pending.length>0||session.status==='local-saving'||
  (state.route==='home'&&state.homeEditing&&homeDraftDirty(state.homeDraft))||
  (state.route==='page'&&Object.values(state.drafts).some(draft=>draft.pageId===state.pageId));
 return {project:saved,state,pending,
  page:state.route==='page'&&saved?.pages.find(p=>p.id===state.pageId&&!p.archived),
  resource:state.route==='resource'&&saved&&findResourcePage(saved,state.resourceId)};
});
function renderTopbar(){
 const page=currentPage(),resource=currentResource();
 const nameEditor=$('#rename-resource-form');
 if(nameEditor&&!nameEditor.isCurrent())nameEditor.cancelEdit();
 else if(nameEditor?.closest('#topbar')){showActivity();return;}
 if(typedPageController?.kind==='board'&&(page||resource))document.title=`${page?.title||resource.record.title} · ${project().name} · 络简`;
 $('#topbar').innerHTML=renderWikiTopbar(project(),{route:state.route,pageId:page?.id||'',mode:state.mode,access:pageEditAction(session),shared:session.isShared,role:session.role,title:resource?.record.title||''});
 if(wpsLevel(page?.id)){
  for(const button of document.querySelectorAll('#topbar [data-action="edit-page"],#topbar [data-action="edit-home"]')){
   if(page?!canEditPage(page.id):!manages())button.remove();
  }
 }
 if(resource?.record.kind==='smartTable'&&resource.source.resource){
  const button=document.createElement('button');
  button.className='button outline';button.textContent='Markdown';button.dataset.resourceMarkdown='';
  button.onclick=()=>modal('智能表格 Markdown','',`<div class="modal-actions"><button class="button outline" data-action="export-markdown">导出 Markdown</button>${editable()?'<button class="button outline" data-action="import-markdown">导入 Markdown 副本</button>':''}</div>`);
  $('#topbar .top-actions').prepend(button);
 }
 if(editable()&&(resource?.source.resource||page?.resourceId)){
  const title=$('#topbar .top-breadcrumb .current');
  title.dataset.resourceTitle=resource?'resource':'page';
  title.title=resource?'双击或按 Enter 修改资料名称':'双击或按 Enter 修改页面标题';
  title.tabIndex=0;
 }
 wikiAuthors.attach($('#topbar .top-actions'));
 showActivity();
}
function renderStatus(status=session.status,count=session.pending.length){
 const target=$('#app-status');if(!target||!project())return;
 if(!hasProjectSnapshot(session)){target.renderedStatus=null;target.innerHTML=`<span class="save-label"><i></i>${session.blocked?'会话已过期，请重新加入':'正在连接服务器，尚未载入项目内容'}</span><span>络简 ${APP_VERSION}</span>`;return;}
 const dirty=Object.values(state.drafts).filter(d=>!d.pending).length;
 const homeDirty=homeDraftDirty(state.homeDraft)&&!state.homeDraft.pending;
 const labels={'snapshot-error':'工程载入失败 · 同步已暂停',deleted:'工程已被删除 · 当前内容仅为恢复快照',empty:'尚未选择工程','local-saving':'正在保存至本地工程','workspace-changed':'服务目录已切换 · 请保留草稿后重新加载',local:'已保存至本机','local-unsaved':'尚未保存至本机，请导出备份',synced:'已保存到服务器',saving:`正在同步 ${count} 项修改`,connecting:'正在连接项目…',reconnecting:`正在重连 · ${count} 项待同步`,expired:'会话已过期，请重新加入'};
 const typedLabel=typedPageController?.kind==='board'?'白板':typedPageController?'表格':'';
 const label=status==='deleted'?labels.deleted:typedPageController?.isImporting?.()?'白板正在导入媒体':typedPageController?.isBusy()?`${typedLabel||'页面'}正在保存或等待确认`:typedPageController?.isDirty()?`${typedLabel||'页面'}有未保存修改`:homeUploads?.hasPendingUploads()?'首页媒体正在上传':homeDirty?'首页有未保存修改':dirty?`${dirty} 项本机草稿${Object.values(state.drafts).some(d=>d.conflict)?'待处理':'正在保存'}`:labels[status]||status;
 const recoverable=Object.values(state.drafts).some(d=>d.conflict)||currentProjectId&&
  (fieldDrafts.hasOther(currentProjectId,draftWriter)||homeDrafts.hasOther(currentProjectId,draftWriter));
 const pendingImages=session.pendingFolderImages;
 const imageAction=pendingImages&&status==='local'?`<button class="text-link" data-action="save-linked-images" title="从原链接读取并保存到文件夹。来源需允许跨域读取和下载。">${pendingImages} 张图片未存入文件夹 · 重试</button>`:'';
 const markup=`<span class="save-label" data-status="${esc(status)}"><i></i>${esc(label)}${imageAction}${status==='expired'?'<button class="text-link" data-action="join-project">重新加入项目</button>':''}${status==='deleted'||status==='local-unsaved'?'<button class="text-link" data-action="download-project">导出恢复副本</button>':''}${session.hasLocalRecoveries?.()?'<button class="text-link" data-action="local-project-recoveries">查看工程草稿</button>':''}${recoverable?'<button class="text-link" data-action="draft-recovery">查看草稿</button>':''}</span><span>${session.isShared?`${session.role==='reader'?'阅读者':'编辑者'} · ${session.peers.length} 人在线`:({'saving':'本地工程 · 正在同步文件夹','saved':pendingImages?'本地工程 · 正文已保存':'本地工程 · 文件夹已同步','unsaved':'本地工程 · 文件夹未同步'}[session.localFolderStatus]||'本地工程 · 浏览器保存')} <span>·</span> 络简 ${APP_VERSION}</span>`;
 if(target.renderedStatus!==markup){target.innerHTML=markup;target.renderedStatus=markup;}
}
function renderHome(){
 document.title=`${project().name} · 络简`;
 const main=$('#main-content'),home=state.homeEditing&&state.homeDraft?state.homeDraft.value:project().home||createDefaultHome();
 const pending=state.homeEditing?state.homeDraft?.resourceOperations||[]:[];
 const homeProject={...project(),documents:[...project().documents,...pending.filter(op=>op.kind==='doc:add').map(op=>op.document)],resources:[...(project().resources||[]),...pending.filter(op=>op.kind==='resource:add').map(op=>op.resource)]};
 const options={home,withPalette:true,selectedModuleId:state.selectedHomeModuleId,selectedModuleIds:state.selectedHomeModuleIds,editing:state.homeEditing,canEdit:editable(),saving:!!state.homeDraft?.pending,conflict:!!state.homeDraft?.conflict,error:state.homeError,shared:session.isShared,pageLinks:projectPageLinks(homeProject,{session})};
 main.innerHTML='<div id="home-root"></div>';
 const root=$('#home-root');
 const bind=()=>{wikiAuthors.refresh();mountHomePlacement();mountCanvasResize();hydrateMermaids(root);clearInteractiveBlocks();interactiveCleanup=mountInteractiveBlocks(root,{editable:editable()&&state.homeEditing,onEdit:openRichBlockEditor,getAssetSession:assetSessionReader(),resolveResource:spreadsheetResourceResolver(),spreadsheetContext,resolveRelationSource:smartRelationResourceResolver(),...smartPersonInfoOptions()});const search=root.querySelector('#home-search');if(search)search.onsubmit=e=>{e.preventDefault();state.query=String(new FormData(search).get('query')||'');state.tag='';state.untagged=false;navigate('search');};};
 root.innerHTML=renderHomePage(homeProject,options);
 homeController=mountHomeEditor(root,{project:homeProject,...options,uploads:ensureHomeUploads(),
  onChange:value=>{if(!state.homeDraft||!editable())return;changeTrackedHomeDraft(changeHomeDraft(state.homeDraft,value));persistHomeDraft();renderStatus();},
   onSelect:id=>{state.selectedHomeModuleId=id;sendPresence();},onSelectionRender:mountHomePlacement,onEditComponent:editHomeComponent,onEdit:editHome,onSave:saveHome,onCancel:cancelHome,onReload:resolveHomeConflict,onUpload:uploadHomeMedia,
  onExpandDiagram:block=>openDiagramPreview(block,homeProject),onLightbox:showBlockImage,onRender:bind});
 bind();sendPresence();
}
function resizeItems(){return state.route==='home'?(state.homeDraft?.value.modules||[]):currentPage()?.blocks||[];}
function canvasResizable(){return editable()&&canvasEditing()&&!!currentPlacementPage()&&!(state.route==='home'&&(state.homeDraft?.pending||state.homeDraft?.conflict));}
function resizeStateChanged({active,pending}){
 state.resizing=active;state.resizePending=pending;queueMicrotask(sendPresence);
 if(!active&&!pending)queueMicrotask(()=>{if(state.needsRender&&!rendering&&!state.pointerActive&&!state.placementDragging&&!state.placementPending&&!textFocus())render({force:true});});
}
async function resizeCanvasComponent(request){
 await prepareComponentResize(request,{getItems:resizeItems,getContext:placementContext,isEditable:canvasResizable,flushDrafts,flushWrites:()=>session.flushLocalWrites?.(),isBusy:()=>state.placementDragging||state.placementPending||richEditorOpen||projectManager.busy||!!homeUploads?.hasPendingUploads()||[...composingFields.values()].some(el=>el.isConnected)});
 assertResizeRequest(request,resizeItems(),placementContext(),canvasResizable());
 request.markSubmitted?.();
 if(state.route==='home'){
  changeTrackedHomeDraft(changeHomeDraft(state.homeDraft,applyHomeEdit(state.homeDraft.value,{kind:'module',id:request.id,patch:request.patch})));
  state.selectedHomeModuleId=request.id;persistHomeDraft();state.needsRender=true;return true;
 }
 const pageId=currentPage().id;
 const result=await commitAutomation({session,ops:[{kind:'block:update',pageId,id:request.id,patch:request.patch,expected:request.expected,expectedLayout:request.expectedLayout}],commit});
 state.needsRender=true;
 if(result.status!=='saved')toast('尺寸已提交，正在等待保存确认。');
 return true;
}
function mountCanvasResize(){
 resizeCleanup?.();resizeCleanup=null;if(!canvasResizable())return;
 const home=state.route==='home';
 resizeCleanup=mountComponentResize({root:home?$('#home-root'):$('#main-content'),getItems:resizeItems,getContext:placementContext,isEditable:()=>canvasResizable()&&!state.placementDragging&&!state.placementPending&&!richEditorOpen&&!projectManager.busy,onResize:resizeCanvasComponent,onStateChange:resizeStateChanged,onError:error=>toast(error.message,'error'),gridSelector:home?'.home-module-grid':'#block-grid'});
}
function mountHomePlacement(){
 paletteCleanup?.();paletteCleanup=null;
 if(!state.homeEditing||!editable())return;
 paletteCleanup=mountComponentPalette({root:$('#home-root'),getPage:currentPlacementPage,getProject:project,getContext:placementContext,isEditable:()=>state.route==='home'&&state.homeEditing&&editable()&&!state.homeDraft?.pending&&!state.homeDraft?.conflict&&!state.placementPending,onInsert:insertPaletteComponent,onInsertResource:insertPaletteComponent,onMove:movePaletteBlock,onDragStateChange:placementDragChanged,onError:error=>toast(error.message,'error'),layout:{grid:'.home-module-grid',items:':scope > [data-home-module]',item:'[data-home-module]',id:'homeModule',span:'homeSpan',grip:'[data-home-drag]',gripId:'homeDrag',tools:'.home-module-tools'}});
}
function editHome(){
 if(!manages())return toast('修改项目首页需要管理权限。','error');
 const action=pageEditAction(session);
 if(action==='authenticate'){joinProjectModal(session.room?.projectId||project().id,'editor',{editHomeAfterJoin:true});return;}
 if(action==='wait'){toast('正在恢复项目连接。');return;}
 flushDrafts();state.homeEditing=true;state.homeError='';const confirmedHome=session.status==='local-unsaved'&&state.homeDraft?state.homeDraft.base:session.authoritative?.home||project().home||createDefaultHome();state.homeDraft=beginHomeDraft(project().id,confirmedHome,state.homeDraft,session.pending);homeHistoryBase=state.homeDraft.base;homeEditHistory.reset(state.homeDraft);persistHomeDraft();render({force:true});
}
function saveHome(){
 if(homeUploads?.hasPendingUploads()){toast('首页媒体正在上传，完成后再保存。');return;}
 if(!editable()||!state.homeDraft||state.homeDraft.pending)return;
 if(!homeDraftDirty(state.homeDraft)&&!state.homeDraft.conflict){cancelHome();return;}
 try{
  const prepared=prepareHomeCommit(project(),state.homeDraft);
  state.homeDraft=prepared.draft;state.homeError='';persistHomeDraft();render({force:true});
  if(!commit(prepared.operations,prepared.context)){state.homeDraft=settleHomeSave(state.homeDraft,{status:'rejected',context:prepared.context,project:project()});state.homeError='首页未保存，请重试。';persistHomeDraft();render({force:true});}
 }catch(error){state.homeError=error.message;if(!sameHome(project().home,state.homeDraft.base))state.homeDraft.conflict=true;persistHomeDraft();render({force:true});}
}
function cancelHome(){
 if(state.homeDraft?.pending)return;
 clearHomeUploads();
 state.homeDraft=null;state.homeEditing=false;state.selectedHomeModuleId='';state.homeError='';persistHomeDraft();render({force:true});
}
function resolveHomeConflict(){
 if(!state.homeDraft)return;
 modal('首页修改冲突','可先导出自己的草稿。采用服务器版本后，当前未保存的首页修改将被替换。',`<div class="modal-actions"><button class="button outline" id="export-home-draft">导出我的首页草稿</button><button class="button primary" id="reload-home">采用服务器版本</button></div>`);
 $('#export-home-draft').onclick=()=>downloadFile(`${fileName(project().name)}_首页草稿.json`,JSON.stringify({format:'linkweave-home-draft',projectId:project().id,home:state.homeDraft.value},null,2),'application/json');
 $('#reload-home').onclick=()=>{clearHomeUploads();state.homeDraft=beginHomeDraft(project().id,project().home||createDefaultHome());state.homeError='';persistHomeDraft();closeModal();render({force:true});};
}
async function uploadHomeMedia(file,mime){
 if(!editable())throw new Error('需要编辑权限。');
 if(!file||file.size>100*1024*1024)throw new Error('文件不能超过 100 MiB。');
 const types={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',mp4:'video/mp4',webm:'video/webm',ogg:'video/ogg'};
 const type=mime==='application/pdf'?mime:modelFileMime(file)||types[file.name.split('.').pop()?.toLowerCase()];if(!type)throw new Error('不支持此文件格式。');
 if(!session.isShared){const id=session.activeLocalProjectId,blob=file.slice(0,file.size,type),asset=await session.putLocalAsset({blob,name:file.name,mime:type});registerLocalMedia(id,{...asset,blob});return asset;}
 const pid=project().id,token=session.room.token;
 const response=await fetch(`/api/projects/${encodeURIComponent(pid)}/assets?name=${encodeURIComponent(file.name)}`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':type},body:file,signal:AbortSignal.timeout(300000)});
 const body=await response.json();if(!response.ok)throw new Error(body.message||body.error||'上传失败');
 if(project().id!==pid||session.room?.token!==token)throw new Error('项目已切换；上传文件已保留在原项目媒体库中。');
 return body.asset;
}
function showBlockImage(block){
 if(!block?.url)return;
 const origin=captureResourceSession(session),route=state.route;
 const isCurrent=()=>{
  if(state.route!==route||!matchesResourceSession(session,origin)||!hasProjectSnapshot(session))return false;
  const live=route==='resource'?currentResource()?.block:route==='home'
   ?(state.homeEditing?state.homeDraft?.value:project().home)?.modules.find(m=>m.block?.id===block.id)?.block
   :currentPage()?.blocks.find(b=>b.id===block.id);
  return live?.type==='image'&&live.url===block.url;
 };
 try{showImagePreview({url:block.url,title:block.caption,alt:block.alt,isCurrent});}
 catch(error){toast(error.message,'error');}
}
function recentRow(page){return `<button class="recent-row" data-open-page="${esc(page.id)}"><span class="page-emoji">${renderPageIcon(page.icon)}</span><span><strong>${esc(page.title)}</strong><small>${esc(getBreadcrumbs(project(),page.id).slice(0,-1).map(p=>p.title).join(' / ')||'项目资料')}</small></span><time>${dateText(page.updatedAt)}</time></button>`;}
function markText(text,query){const escaped=esc(text);const term=String(query||'').trim().split(/\s+/)[0];if(!term)return escaped;const safe=esc(term).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');return escaped.replace(new RegExp(safe,'gi'),value=>`<mark>${value}</mark>`);}
function searchResults(query,tag='',untagged=false){
 const results=searchPages(project(),query,{tag,untagged,summaryForPage:displayPageSummary,excerptOnEmpty:false});
 return {count:results.length,html:results.length?results.map(({page,excerpt})=>{
  const description=excerpt||displayPageSummary(page)||page.blocks.find(b=>b.caption)?.caption?.slice(0,180);
  const path=getBreadcrumbs(project(),page.id).slice(0,-1).map(p=>p.title).join(' / ');
  return `<button class="search-result" data-open-page="${esc(page.id)}"><h3><span>${renderPageIcon(page.icon)}</span>${markText(page.title,query)}</h3>${description?`<p>${markText(description,query)}</p>`:''}<small>${esc(path||'项目资料')} · ${dateText(page.updatedAt)}</small></button>`;
 }).join(''):`<div class="search-empty">${icon('search',28)}<h2>没有找到相关资料</h2><p>试试更短的关键词，或者清除标签筛选。</p></div>`};
}
function refreshSearch(){
 const result=searchResults(state.query,state.tag,state.untagged);
 $('#search-results').innerHTML=result.html;
 $('#search-result-count').textContent=`${result.count} 个页面`;
 $('[data-action="clear-search"]').hidden=!state.query;
}
function selectSearchTag(tag,untagged=false){
 state.tag=tag;state.untagged=untagged;
 if(state.route!=='search'){state.query='';navigate('search');return;}
 $('#search-tags').innerHTML=tagBar(pageTagIndex(project().pages),state.tag,state.untagged);
 refreshSearch();
 $('#search-tags .tag-current, #search-tags .tag-all')?.focus({preventScroll:true});
}
function renderSearch(){
 const tags=pageTagIndex(project().pages);
 $('#main-content').innerHTML=`<div class="search-wrap project-search"><h1>搜索资料</h1><div class="search-input-large">${icon('search',20)}<input id="page-search-input" aria-label="搜索资料关键词" value="${esc(state.query)}" placeholder="搜索标题、正文或标签" autocomplete="off"><button class="icon-btn" data-action="clear-search" aria-label="清空关键词">${icon('close',15)}</button></div><div id="search-tags">${tagBar(tags,state.tag,state.untagged)}</div><div class="section-heading"><h2>搜索结果 <small role="status" id="search-result-count"></small></h2></div><div id="search-results"></div></div>`;
 refreshSearch();
 const input=$('#page-search-input');
 input.oninput=e=>{
  state.query=e.target.value;
  if(e.isComposing)return;
  refreshSearch();
 };
 input.oncompositionend=()=>{state.query=input.value;refreshSearch();};
}
function searchModal(){
 if(!hasProjectSnapshot(session))return;
 modal('搜索项目','输入关键词，查找标题、标签和正文。',`<div class="search-input-large search-dialog-input">${icon('search',18)}<input id="global-search" aria-label="搜索项目关键词" placeholder="搜索资料…" autocomplete="off"></div><div class="search-dialog-results" id="global-search-results">${searchResults('').html}</div>`,{wide:true});
 $('#global-search').focus();$('#global-search').oninput=e=>{$('#global-search-results').innerHTML=searchResults(e.target.value).html;};
}
function renderSavedList(){const isSaved=state.route==='bookmarks',ids=isSaved?bookmarks():readStore(recentKey(),[]),pages=ids.map(id=>project().pages.find(p=>p.id===id&&!p.archived)).filter(Boolean);$('#main-content').innerHTML=`<div class="search-wrap"><h1>${isSaved?'我的收藏':'最近阅读'}</h1><p class="subtitle">记录保存在当前浏览器。</p><div class="recent-list">${pages.map(recentRow).join('')||`<div class="search-empty">${icon(isSaved?'star':'clock',28)}<h2>${isSaved?'还没有收藏':'还没有阅读记录'}</h2><p>${isSaved?'打开页面，点击标题旁的星标即可收藏。':'从首页选择一份资料开始阅读。'}</p><button class="button outline" data-action="home">浏览项目资料</button></div>`}</div></div>`;}
function confirmStorePage(id){
 const page=project().pages.find(p=>p.id===id&&!p.archived);
 if(!page||!session.writable||!manages(id))return;
 const origin=captureResourceSession(session),revision=project().revision;
 const children=project().pages.filter(p=>p.parentId===id);
 if(children.some(child=>!manages(child.id)))return toast('归档会移动子页面，需要对应的管理权限。','error');
 modal('归档文档',`“${page.title}”压缩后将从目录和搜索中移除，需在「文档归档」取消归档才能阅读。${children.length?'子页面会上移一级，取消归档后仍保留新位置。':''}共享资料原件不受影响。`,
  '<div class="modal-actions"><button class="button quiet" data-modal-close>取消</button><button class="button primary" id="confirm-store">归档文档</button></div>');
 $('#confirm-store').onclick=()=>{
  if(!matchesResourceSession(session,origin)||project().revision!==revision||!manages(id)){
   closeModal();return toast('工程内容或权限已变化，请重新确认归档。','error');
  }
  flushDrafts();
  if(Object.keys(state.drafts).length||session.pending?.length||typedPageController?.isDirty()||typedPageController?.isBusy()||
     activeSmartHost?.isDirty()||activeSmartHost?.isBusy()||['local-saving','local-unsaved'].includes(session.status)){
   closeModal();return toast('请先完成当前修改的保存，再归档文档。','error');
  }
  if(commit([{kind:'page:store',pageId:id}])){closeModal();navigate('archives');}
 };
}
function renderArchives(){
 const pages=project().pages.filter(p=>p.vault).sort((a,b)=>Date.parse(b.vault.at)-Date.parse(a.vault.at));
 const bytes=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB';
 const main=$('#main-content');
 main.innerHTML=`<div class="search-wrap archive-directory"><h1>文档归档 <small>${pages.length}</small></h1>
 <p class="subtitle">取消归档后才能阅读和编辑。${managesPages()?'':'请联系页面管理者取消归档。'}</p>
 ${pages.length?`<label class="home-module-search">${icon('search',18)}<input type="search" placeholder="按文档标题搜索" aria-label="搜索归档文档"></label>`:''}
 <div data-archive-list></div></div>`;
 const input=main.querySelector('input[type=search]');
 const paint=()=>{
  const q=input?.value.trim().toLowerCase()||'';
  main.querySelector('[data-archive-list]').innerHTML=pages.filter(p=>p.title.toLowerCase().includes(q)).map(p=>`<div class="archive-row">
   ${renderPageIcon(p.icon)}<div><strong>${esc(p.title)}</strong><small>${esc(new Date(p.vault.at).toLocaleDateString('zh-CN'))} 归档 · ${bytes(p.vault.size)} → ${bytes(p.vault.bytes)}</small></div>
   ${session.writable&&manages(p.id)?`<button class="button outline small" data-unstore-page="${esc(p.id)}">取消归档</button>`:''}</div>`).join('')||
    `<p class="home-empty">${q?'没有匹配的文档':'暂无归档文档'}</p>`;
 };
 if(input)input.oninput=paint;
 paint();
}
function renderTrash(){
 const all=project().pages,pages=all.filter(p=>p.archived&&!p.vault&&!all.find(parent=>parent.id===p.parentId)?.archived),canEdit=editable();
 $('#main-content').innerHTML=`<div class="search-wrap"><h1>回收站</h1><p class="subtitle">恢复页面会保留原有层级。永久删除后无法恢复。</p>${pages.length&&canEdit&&manages()?'<div class="modal-actions"><button class="button danger small" data-empty-trash>清空回收站</button></div>':''}${pages.map(p=>`<div class="trash-row"><span>${renderPageIcon(p.icon)}</span><span>${esc(p.title)}<br><small>包含已归档的子页面与内容块</small></span>${canEdit&&manages(p.id)?`<button class="button outline small" data-restore-page="${esc(p.id)}">恢复页面</button><button class="button danger small" data-purge-page="${esc(p.id)}">永久删除</button>`:''}</div>`).join('')||'<div class="search-empty">回收站是空的。归档的页面会出现在这里。</div>'}</div>`;
}
function openTrashDeletion(pageId){
 let intent;try{intent=prepareTrashDeletion(session,{pageId,empty:!pageId});}catch(error){toast(error.message,'error');return;}
 const label=intent.empty?'清空回收站':'永久删除',count=intent.pages.length;
 const candidates=trashMediaCandidates(project(),intent.pages.map(page=>page.id));
 modal(intent.empty?'清空回收站':'永久删除页面',`将永久删除 ${count} 个页面及其内容块，删除后无法恢复。`,
  `<form id="trash-delete-form"><ul>${intent.pages.slice(0,10).map(page=>`<li>${esc(page.title)}</li>`).join('')}${count>10?`<li>以及其他 ${count-10} 个页面</li>`:''}</ul><p>共享图表、资料和媒体原件会保留。指向这些页面的链接会显示“链接页面已归档或不存在”。</p><p class="form-error" role="alert" hidden></p><div class="modal-actions"><button type="button" class="button quiet" data-modal-close>取消</button><button type="submit" class="button danger">${label}</button></div></form>`);
 const form=$('#trash-delete-form'),button=form.querySelector('[type=submit]'),cancel=form.querySelector('[data-modal-close]'),errorEl=form.querySelector('.form-error'),isCurrent=captureResourceModal(form,session,()=>location.hash);
 form.onsubmit=async event=>{
  event.preventDefault();if(button.disabled||!isCurrent())return;button.disabled=true;errorEl.hidden=true;
  try{
   const resultPromise=commitTrashDeletion({session,intent,isCurrent});cancel.textContent='关闭';button.textContent='正在保存…';
   const result=await resultPromise;if(!isCurrent())return;
   if(result.status==='pending'){errorEl.textContent='删除已提交，尚未收到保存确认。请等待同步状态更新，勿重复提交。';errorEl.hidden=false;button.textContent='等待保存确认…';return;}
   closeModal();toast(intent.empty?'回收站已清空。':`已永久删除 ${count} 个页面。`);
   if(candidates.length)openUnusedMediaPrompt(intent.origin,candidates);
  }catch(error){if(!isCurrent())return;errorEl.textContent=error.message;errorEl.hidden=false;button.disabled=false;button.textContent=label;cancel.textContent='取消';}
 };
}
function openUnusedMediaPrompt(origin,candidates){
 if(!matchesResourceSession(session,origin)||!editable())return;
 modal('清理未引用的媒体',`${candidates.length} 个工程内图片或视频已无页面引用。是否删除文件？`,
  `<form id="unused-media-form"><ul>${candidates.slice(0,10).map(item=>`<li>${esc(item.title)}</li>`).join('')}${candidates.length>10?`<li>以及其他 ${candidates.length-10} 个文件</li>`:''}</ul><p class="form-error" role="alert" hidden></p><div class="modal-actions"><button type="button" class="button quiet" data-modal-close>保留文件</button><button type="submit" class="button danger">删除未引用的文件</button></div></form>`);
 const form=$('#unused-media-form'),button=form.querySelector('[type=submit]'),isCurrent=captureResourceModal(form,session,()=>location.hash);
 form.onsubmit=async event=>{
  event.preventDefault();if(button.disabled||!isCurrent())return;button.disabled=true;
  try{
   const {removed,kept}=await removeTrashMedia(session,origin,candidates.map(item=>item.id));
   if(!origin.shared)forgetLocalMedia(origin.localId,removed);
   if(!isCurrent())return;
   closeModal();
   toast(kept.length?`已清理 ${removed.length} 个文件，${kept.length} 个文件已保留。`:`已清理 ${removed.length} 个未引用的文件。`);
  }catch(error){if(isCurrent()){const message=form.querySelector('.form-error');message.hidden=false;message.textContent=error.message;button.disabled=false;}}
 };
}
function commit(ops,context=null){try{if(!editable()&&!(session.writable&&ops.every(op=>['page:move','page:store','page:unstore'].includes(op.kind)&&manages(op.pageId))))throw new Error(session.role==='reader'?'当前是只读访问，无法编辑资料。':'请等待项目连接恢复后继续编辑。');session.commit(ops,context&&{...context,draftWriter});return true;}catch(error){if(context?.kind==='automation')throw error;toast(error.message,'error');return false;}}
function scheduleDraft(key){
 if(session.isShared){
  if(timers.has(key))return;
  const pending={};
  timers.set(key,pending);
  queueMicrotask(()=>{
   if(timers.get(key)!==pending)return;
   timers.delete(key);submitDraft(key);
  });
  return;
 }
 clearTimeout(timers.get(key));
 timers.set(key,setTimeout(()=>{timers.delete(key);submitDraft(key);},650));
}
function submitDraft(key){
 const draft=state.drafts[key];if(!draft||draft.pending||draft.conflict||!editable()||composingFields.get(key)?.isConnected)return;
 if(draft.field==='title'&&!String(draft.value).trim())return;
 try{const op=draftOperation(draft,project());draft.pending=fieldDraftSubmission(key,draft);persistDrafts();session.commit([op],{kind:'wiki-field',sharedText:session.isShared,projectId:project().id,draftWriter,...draft.pending});}
 catch(error){if(state.drafts[key]){state.drafts[key].pending=null;state.drafts[key].conflict=true;}persistDrafts();toast(error.message,'error');renderStatus();}
}
function flushDrafts(){for(const key of Object.keys(state.drafts)){clearTimeout(timers.get(key));timers.delete(key);submitDraft(key);}}
function captureIconPasteContext(control,pageId=null){
 const origin=captureResourceSession(session),hash=location.hash,mode=state.mode,route=state.route,dialog=control.closest('dialog'),page=pageId?project().pages.find(p=>p.id===pageId):null;
 const originalIcon=page?.icon,createdAt=page?.createdAt,draft=pageId?JSON.stringify(state.drafts[draftKey(pageId,null,'icon')]?.value):null;
 return ()=>{
  if(!control.isConnected||control.disabled||control.readOnly||!editable()||!matchesResourceSession(session,origin)||location.hash!==hash||state.mode!==mode||state.route!==route||(dialog&&!dialog.open))return false;
  if(!pageId)return true;
  const current=project().pages.find(p=>p.id===pageId&&!p.archived);
  return !!current&&current.createdAt===createdAt&&current.icon===originalIcon&&JSON.stringify(state.drafts[draftKey(pageId,null,'icon')]?.value)===draft;
 };
}
function captureRenderedFields(root=document){
 const page=currentPage();if(!page)return;
 for(const el of root.querySelectorAll('[data-block-field],[data-page-field]')){
  const target={pageId:page.id,blockId:el.dataset.blockId||null,field:el.dataset.blockField||el.dataset.pageField};el.wikiField=captureField(state.drafts,project(),target);
  if(el.dataset.pageField==='icon')bindPageIconInput(el,{captureContext:()=>captureIconPasteContext(el,page.id),onChange:()=>updateEditorField(el)});
 }
}
function editField(field,value){
 if(!field)return;state.drafts=recordFieldInput(state.drafts,field,value,project());persistDrafts();const target=field.target,key=draftKey(target.pageId,target.blockId,target.field);scheduleDraft(key);renderStatus();
}
function sendPresence(){articlePeers.publish();}
function selectBlock(id){
 const page=currentPage(),main=$('#main-content'),panel=main.querySelector('[data-editor-panel]');
 if(state.mode!=='edit'||!editable()||!page?.blocks.some(block=>block.id===id)||!panel)return;
 if(state.selectedBlockId!==id){
  flushDrafts();state.selectedBlockId=id;
  for(const section of main.querySelectorAll('#block-grid > .wiki-block')){
   const selected=section.dataset.block===id;
   section.classList.toggle('selected',selected);section.dataset.componentSelected=String(selected);
  }
  const palette=panel.querySelector('[data-component-palette]');
  panel.outerHTML=renderArticleEditorPanel(page,project(),{selection:new Set([id]),drafts:state.drafts,lastRemoved:state.lastRemoved?.pageId===page.id});
  const nextPanel=main.querySelector('[data-editor-panel]');
  nextPanel.querySelector('[data-component-palette]').replaceWith(palette);
  mountEditorPanel(main);captureRenderedFields(nextPanel);resizeTextareas();sendPresence();
 }
 setEditorPanelExpanded(main,true);
}
function selectionSurface(){
 const main=$('#main-content');
 if(pageEditorReady()){
  const grid=main.querySelector('.article-layout.editing #block-grid');
  if(grid)return {grid,zone:grid.closest('.article-main'),items:'.wiki-block',id:'block',key:'selectedBlockIds'};
 }
 if(state.route==='home'&&state.homeEditing&&editable()&&state.homeDraft&&!state.homeDraft.pending&&!state.homeDraft.conflict&&
    !projectManager.busy&&!richEditorOpen&&!state.placementDragging&&!state.placementPending&&!state.resizing&&!state.resizePending){
  const grid=main.querySelector('.home-is-editing .home-module-grid');
  if(grid)return {grid,zone:grid.closest('.home-layout'),items:'.home-module',id:'homeModule',key:'selectedHomeModuleIds'};
 }
 return null;
}
function setComponentSelection(surface,ids){
 if(!surface.grid.isConnected||selectionSurface()?.grid!==surface.grid)return;
 const available=new Set([...surface.grid.children].map(item=>item.dataset[surface.id]).filter(Boolean));
 const next=[...new Set(ids)].filter(id=>available.has(id));
 if(JSON.stringify(next)!==JSON.stringify(state[surface.key])){
  if(surface.id==='block')flushDrafts();
  state[surface.key]=next;render({force:true});sendPresence();
 }
 if(surface.id==='block')setEditorPanelExpanded($('#main-content'),true);
}
function removeSelectedComponents(){
 const surface=selectionSurface();
 if(!surface)return false;
 const ids=state[surface.key];
 if(surface.id==='block')return removePageBlocks(ids);
 const home=state.homeDraft.value, selected=new Set(ids);
 const removable=home.modules.filter(item=>selected.has(item.id)&&homeModuleCanRemove(item));
 if(!removable.length)return false;
 if(homeUploads?.hasPendingUploads()){toast('请等首页媒体上传完成后再删除组件。','warning');return false;}
 const removed=new Set(removable.map(item=>item.id));
 changeTrackedHomeDraft(changeHomeDraft(state.homeDraft,{...home,modules:home.modules.filter(item=>!removed.has(item.id))}));
 state.selectedHomeModuleId='';persistHomeDraft();render({force:true});
 toast(`已从首页草稿移除 ${removed.size} 个组件。`);return true;
}
function pageEditorReady(){
 const page=currentPage();
 return state.route==='page'&&state.mode==='edit'&&page&&(!page.kind||page.kind==='document')&&
  editable()&&!richEditorOpen&&!projectManager.busy&&!state.placementDragging&&!state.placementPending&&
  !state.resizing&&!state.resizePending&&![...composingFields.values()].some(el=>el.isConnected);
}
function editorTargetIsControl(target){
 return target.closest('a:not(.page-link-card),button,input,textarea,select,summary,label,[contenteditable],[data-resize-handle],.block-tools');
}
function editPageComponent(id,point){
 if(!pageEditorReady())return;
 const page=currentPage(),block=page.blocks.find(item=>item.id===id);
 if(!block)return;
 if(block.type==='diagram'&&block.docId){selectBlock(id);return openPageGraph(block.docId);}
 if(isInlineTextBlock(block,project()))return beginInlineBlockEdit(id,point);
 selectBlock(id);
 if(['image','video','pdf','model'].includes(block.type))return mediaModal(page.id,id);
 if(!block.unconfigured&&['spreadsheet','smartTable','plot','webgl'].includes(block.type))return openRichBlockEditor(id);
 const detail=document.querySelector('[data-component-detail]');
 (detail?.querySelector('[data-block-source] select,[data-block-prop="pageId"]')||detail?.querySelector('.width-option'))?.focus();
}
function editHomeComponent(id){
 if(!selectionSurface()||state.route!=='home')return;
 const block=state.homeDraft?.value.modules.find(item=>item.id===id)?.block;
 if(block?.type==='diagram'&&block.docId)return openPageGraph(block.docId);
 if(block&&!block.unconfigured&&['spreadsheet','smartTable','plot','webgl'].includes(block.type))return openRichBlockEditor(block.id);
 homeController?.select(id);
 const rail=document.querySelector('.home-component-rail');
 (rail?.querySelector('[data-block-source] select,[data-home-block-field="url"],[data-home-block-field="pageId"]')||rail?.querySelector('[data-home-field="title"]'))?.focus();
}
function editHeaderField(preview){
 if(!pageEditorReady()||!preview?.isConnected)return;
 const field=preview.dataset.inlinePageField;
 const header=preview.closest('.article-header');
 if(!header||!['title','summary'].includes(field))return;
 const existing=header.querySelector('.page-inline-field');
 if(existing?.dataset.pageField===field){existing.focus();return;}
 const page=currentPage();
 const input=document.createElement(field==='title'?'input':'textarea');
 const value=state.drafts[draftKey(page.id,null,field)]?.value??page[field];
 input.className='page-inline-field '+(field==='title'?'title-input':'summary-input');
 input.dataset.pageField=field;
 input.dataset.inlinePageEdit='';
 input.maxLength=field==='title'?160:1000;
 input.setAttribute('aria-label',field==='title'?'页面标题':'页面摘要');
 input.value=value;
 for(const key of ['fontSize','fontWeight','lineHeight','letterSpacing','margin'])input.style[key]=getComputedStyle(preview)[key];
 header.dataset.editingField=field;
 preview.after(input);
 captureRenderedFields(header);
 input.addEventListener('blur',()=>{
  if(!input.isConnected||input.wikiComposing)return;
  if(field==='title'&&!input.value.trim()){
   input.value=value||page.title;
   updateEditorField(input);
  }
  delete header.dataset.editingField;
  input.remove();
 });
 input.addEventListener('keydown',event=>{
  if(event.isComposing||input.wikiComposing||event.ctrlKey||event.metaKey)return;
  if(event.key!=='Escape'&&(event.key!=='Enter'||field!=='title'))return;
  event.preventDefault();event.stopPropagation();input.blur();
  header.querySelector(`[data-inline-page-field="${field}"]`)?.focus({preventScroll:true});
 });
 resizeTextareas();input.focus({preventScroll:true});input.select();
}
let caretFrame;
function revealArticleCaret(input){
 cancelAnimationFrame(caretFrame);
 caretFrame=requestAnimationFrame(()=>{
  const selection=getSelection();
  if(input!==document.activeElement||input.wikiComposing||!selection.isCollapsed||!input.contains(selection.focusNode))return;
  const main=$('#main-content'),bounds=main.getBoundingClientRect(),viewport=window.visualViewport;
  const drawer=main.querySelector('.component-rail');
  const top=Math.max(bounds.top,viewport?.offsetTop??0)+12;
  const bottom=Math.min(bounds.bottom,viewport?viewport.offsetTop+viewport.height:innerHeight,
   drawer&&getComputedStyle(drawer).position==='fixed'?drawer.getBoundingClientRect().top:Infinity)-12;
  if(bottom<=top)return;
  let caret=selection.getRangeAt(0).getBoundingClientRect();
  if(!caret.height)caret=input.lastElementChild?.getBoundingClientRect()??input.getBoundingClientRect();
  if(caret.bottom>bottom)main.scrollTop+=Math.ceil(caret.bottom-bottom);
  else if(caret.top<top)main.scrollTop-=Math.ceil(top-caret.top);
 });
}
function beginInlineBlockEdit(id,point,edge='end'){
 if(state.route!=='page'||state.mode!=='edit'||!editable()||state.placementDragging||state.placementPending||state.resizing||state.resizePending)return;
 const page=currentPage(),block=page?.blocks.find(item=>item.id===id);
 if(!isInlineTextBlock(block,project()))return;
 selectBlock(id);
 if(window.matchMedia('(max-width:980px)').matches)setEditorPanelExpanded($('#main-content'),false);
 const section=$(`.wiki-block[data-block="${id}"]`),preview=section?.querySelector(':scope > .block-content');
 if(!preview)return;
 const caret=point&&previewCaret(point,preview,{...block,content:valueFor(state.drafts,page.id,id,'content',block.content)});
 let editor=section.querySelector(':scope > .inline-block-editor');
 if(!editor){
  preview.insertAdjacentHTML('afterend',renderInlineBlockEditor(block,page,state.drafts,project()));
  editor=preview.nextElementSibling;preview.classList.add('is-live-preview');
  const input=editor.querySelector('[data-block-field]');
  let tools,cleanup,quick;
  const toggle=document.querySelector('.component-rail .editor-panel-toggle');
  if(input.hasAttribute('data-smart-text')){
   tools=document.createElement('div');
   tools.innerHTML=renderTextTools();
   document.querySelector('[data-inspector-block] h3')?.after(tools);
   cleanup=mountInlineText(input,{tools,insertPlot(plot){
    if(page.id!==currentPage()?.id||!insertPageBlock('plot',id,'',plot))toast('公式已保留，函数图插入失败，请检查编辑权限和页面状态。');
   }});
   input.addEventListener('input',()=>revealArticleCaret(input));
   input.addEventListener('compositionend',()=>revealArticleCaret(input));
   if(toggle){
    quick=document.createElement('div');quick.className='article-quick-tools';
    quick.innerHTML='<button type="button" data-quick-format="bold" aria-label="加粗"><strong>B</strong></button><button type="button" data-quick-format="ul">列表</button><button type="button" data-quick-format="math" title="数学公式">∑ 公式</button><button type="button" data-quick-add>＋正文</button>';
    quick.addEventListener('pointerdown',event=>event.preventDefault());
    quick.addEventListener('click',event=>{
     const button=event.target.closest('button');
     if(!button||input.wikiComposing)return;
     if(button.hasAttribute('data-quick-add'))insertPageBlock('markdown',id);
     else tools.querySelector('[data-format="'+button.dataset.quickFormat+'"]')?.click();
    });
    toggle.after(quick);
   }
  }
  captureRenderedFields(editor);
  function close(event){
   const next=event.relatedTarget;
   if(editor.querySelector('dialog[open]'))return;
   if(editor.contains(next)||tools?.contains(next)||quick?.contains(next)||next===toggle||input.wikiComposing)return;
   toggle?.removeEventListener('focusout',close);
   cleanup?.();tools?.remove();quick?.remove();
   if(deferredPreviews.delete(section)){
    const body=refreshArticlePreview($('#main-content'),currentPage(),project(),state.drafts,{pageId:page.id,blockId:id,field:'content'},section);
    if(body)hydrateMermaids(body);
   }
   preview.classList.remove('is-live-preview');editor.remove();wikiAuthors.refresh();
  }
  editor.addEventListener('focusout',close);
  tools?.addEventListener('focusout',close);
  quick?.addEventListener('focusout',close);
  toggle?.addEventListener('focusout',close);
 }
 const input=editor.querySelector('[data-block-field]');resizeTextareas(input);
 input.focus({preventScroll:true});
 const at=caret??(edge==='start'?0:input.value.length);
 input.setSelectionRange(edge==='select'?0:at,at);
 const equation=point?.target?.closest?.('[data-md-equation]');
 if(equation)input.dispatchEvent(new CustomEvent('edit-equation',{detail:Number(equation.dataset.mdEquation)}));
}
function moveBetweenTextBlocks(event,id,key){
 const input=event.target;
 if(!input.matches('.inline-block-editor [data-block-field="content"]')||input.selectionStart!==input.selectionEnd)return;
 const page=currentPage(),index=page.blocks.findIndex(b=>b.id===id);
 const current=page.blocks[index],up=key==='arrowup';
 if(!['heading','markdown','callout'].includes(current?.type)||input.selectionStart!==(up?0:input.value.length))return;
 const next=page.blocks[index+(up?-1:1)];
 if(key==='enter'){
  if(current.type!=='heading')return;
  if(next?.type!=='markdown'){event.preventDefault();insertPageBlock('markdown',id);return;}
 }
 if(!['heading','markdown','callout'].includes(next?.type))return;
 event.preventDefault();
 beginInlineBlockEdit(next.id,null,up?'end':'start');
 if(document.activeElement?.isContentEditable)revealArticleCaret(document.activeElement);
 else document.activeElement?.scrollIntoView({block:'nearest'});
}
async function travelEditHistory(redo,automated=false){
 if(!editable())throw new Error('当前会话没有编辑权限');
 const origin=captureResourceSession(session);
 if(state.route==='home'&&state.homeEditing&&state.homeDraft){
  if(state.homeDraft.pending||state.homeDraft.conflict||homeUploads?.hasPendingUploads())throw new Error('请先完成首页正在处理的编辑');
  homeUndoScope();
  const next=homeEditHistory.step(redo);
  if(next===undefined)return {status:'unchanged',revision:project().revision};
  state.homeDraft=next;state.homeError='';persistHomeDraft();render({force:true});
  return {status:'draft',revision:project().revision};
 }
 flushDrafts();
 await session.flushLocalWrites();
 if(!matchesResourceSession(session,origin)||!editable())throw new Error('工程或编辑权限已改变');
 if(session.pending.length||session.inflight||['local-saving','local-unsaved'].includes(session.status))throw new Error('请等待当前修改保存后再撤销或重做');
 const plan=projectEditHistory.plan(project(),redo,editHistoryKey(project()));
 if(!plan)return {status:'unchanged',revision:project().revision};
 try{
  if(automated)await checkBrowserAiWrite(session,applyOperations(project(),plan.ops),plan.ops);
  const result=await commitAutomation({session,ops:plan.ops,enforceAiRules:automated,
   commit:(ops,context)=>commit(ops,{...context,historyTravelId:plan.id,...(plan.sharedText?{sharedText:true}:{})})});
  const backup=state.lastRemoved;
  const restored=backup&&project()?.pages.find(page=>page.id===backup.pageId)?.blocks;
  if(restored&&backup.blocks.every(block=>restored.some(item=>item.id===block.id)))state.lastRemoved=null;
  if(matchesResourceSession(session,origin))render({force:true});
  return result;
 }catch(error){projectEditHistory.finish(plan,false);throw error;}
}
function clearBlockSelection(){
 if(state.route!=='page'||state.mode!=='edit'||!editable()||!state.selectedBlockIds.length)return false;
 if(state.placementDragging||state.placementPending||state.resizing||state.resizePending||richEditorOpen||$('#wiki-modal')?.open||[...composingFields.values()].some(el=>el.isConnected))return false;
 flushDrafts();state.selectedBlockId='';render({force:true});setEditorPanelExpanded($('#main-content'),true);sendPresence();return true;
}
function resizeTextareas(changed){
 const selector='textarea.block-textarea,.summary-input';
 if(changed&&!changed.matches(selector))return;
 const fields=changed?[changed]:[...document.querySelectorAll(selector)];
 for(const field of fields)field.style.height='auto';
 const heights=fields.map(field=>Math.max(field.classList.contains('summary-input')?32:20,field.scrollHeight+2));
 fields.forEach((field,i)=>{field.style.height=heights[i]+'px';});
}
function newPageModal(parentId=null,kind='document'){
 if(!editable())return;
 const editor=typeof typedPageController==='undefined'?null:typedPageController;
 if(editor?.isDirty()||editor?.isBusy()){toast('请先完成当前资料的编辑或保存。','error');return;}
 const origin=captureResourceSession(session);
 const typed=kind!=='document',dialogTitle={document:'新建页面',spreadsheet:'新建表格页面',smartTable:'新建智能表格页面',board:'新建白板页面'}[kind];
 const resourceKind=kind==='board'?'visualBoard':kind;
 const existing=typed&&collectProjectResources(project()).some(record=>record.kind===resourceKind)
  ? `<label class="checkbox-field"><input type="checkbox" name="existing"><span>${kind==='spreadsheet'?'引用已有电子表格':kind==='smartTable'?'引用已有智能表格':'引用已有视觉白板'}</span></label>`:'';
 const dialog=modal(dialogTitle,'',`<form id="new-page-form" aria-label="${dialogTitle}"><label class="field"><span>页面标题</span><input name="title" required maxlength="160" autofocus></label>${renderPageIconInput('')}<label class="field"><span>放在</span><select name="parentId"><option value="">项目根目录</option>${project().pages.filter(p=>!p.archived).map(p=>`<option value="${esc(p.id)}" ${p.id===parentId?'selected':''}>${esc(getBreadcrumbs(project(),p.id).map(p=>p.title).join(' / '))}</option>`).join('')}</select></label>${existing}<p class="form-error" role="alert"></p><div class="modal-actions"><button class="button quiet" type="button" data-modal-close>取消</button><button class="button primary" type="submit">创建页面 ${icon('arrow',14)}</button></div></form>`);
 const form=$('#new-page-form'),iconInput=form.querySelector('[data-page-icon-input]');
 bindPageIconInput(iconInput,{captureContext:()=>{const isCurrent=captureIconPasteContext(iconInput);return ()=>matchesResourceSession(session,origin)&&isCurrent();}});
 async function create(title,parent,customIcon,record,isCurrent){
  if(!isCurrent()||!matchesResourceSession(session,origin)||!editable())throw new Error('工程或编辑权限已改变，请重新创建。');
  if(editor?.isDirty()||editor?.isBusy())throw new Error('请等当前资料保存完成后重试。');
  const live=project();
  if(parent&&!live.pages.some(page=>page.id===parent&&!page.archived))throw new Error('父页面已经不存在，请重新选择。');
  const options={parentId:parent,order:listChildren(live,parent).length,...(customIcon?{icon:customIcon}:{})};
  let page,operations;
  if(kind==='document'){
   page=createPage(title,options);operations=[{kind:'page:add',page}];
  }else{
   const reference=record&&kind!=='board'?prepareResourceEmbedding(live,record):null;
   const resourceId=record&&kind==='board'?resolveResource(live,record).resource?.id:reference?.block.resourceId;
   if(record&&(!resourceId||record.kind!==resourceKind))throw new Error(kind==='board'?'请选择同类型的白板资料。':'请选择同类型的表格资料。');
   const source=reference?.operations||[];
   const withSource=source.length?{...live,resources:[...(live.resources||[]),source[0].resource]}:live;
   const typed=createTypedPageOperations(kind,title,{...options,icon:customIcon||(kind==='smartTable'?'▦':kind==='board'?'⬡':'📊'),resourceId},withSource);
   page=typed.page;operations=[...source,...typed.operations];
  }
  const result=await commitAutomation({session,ops:operations,commit});
  if(!isCurrent()||!matchesResourceSession(session,origin))return false;
  closeModal();state.collapsed.delete(parent);
  if(result.status!=='saved'){toast('页面已提交，正在等待保存确认，请勿重复创建。');return true;}
  state.mode='edit';navigatePage(page.id);return true;
 }
 form.onsubmit=async e=>{
  e.preventDefault();const button=form.querySelector('[type=submit]'),isCurrent=captureResourceModal(form,session,()=>location.hash);if(button.disabled)return;button.disabled=true;
  try{
   if(!matchesResourceSession(session,origin)||!editable())throw new Error('工程或编辑权限已改变，请重新创建。');
   const f=new FormData(form),title=String(f.get('title')).trim(),parent=f.get('parentId')||null;if(!title)throw new Error('请输入页面标题。');
   const customIcon=readPageIconInput(iconInput,{requireReady:true});
   if(typed&&f.get('existing'))await selectPageResource(dialog,resourceKind,isCurrent,record=>create(title,parent,customIcon,record,isCurrent));
   else await create(title,parent,customIcon,null,isCurrent);
  }catch(error){if(isCurrent()){form.querySelector('.form-error').textContent=error.message;button.disabled=false;}else toast(error.message,'error');}
  finally{if(isCurrent())button.disabled=false;}
 };
}
function selectPageResource(parent,kind,isCurrent,onChoose){
 const picker=document.createElement('dialog');picker.className='resource-library-dialog';
 const title=kind==='spreadsheet'?'选择电子表格资料':kind==='visualBoard'?'选择视觉白板资料':'选择智能表格资料';
 picker.setAttribute('aria-label',title);
 picker.setAttribute('data-resource-library-disabled','');
 const panel=document.createElement('div');panel.className='resource-library-root';picker.append(panel);
 document.body.append(picker);
 return new Promise(resolve=>{
  const finish=()=>{
   parent.removeEventListener('close',onParentClose);
   presence?.destroy();library.destroy();picker.remove();resolve();
  };
  const cancel=()=>picker.close();
  // A close event from a prior form can arrive after the shared dialog reopens.
  const onParentClose=()=>{if(!isCurrent())cancel();};
  let presence;
  const library=mountResourceLibrary(panel,{onResults:()=>presence?.draw(),
   getProject:project,filterRecord:record=>record.kind===kind,initialState:{category:kind},
   title,openLabel:'引用',onClose:cancel,
   onOpen:async record=>{
    if(!isCurrent())throw new Error('新建页面已关闭，请重新打开。');
    if(await onChoose(record))cancel();
   }
  });
  parent.addEventListener('close',onParentClose);
  picker.addEventListener('close',finish,{once:true});
  picker.showModal();presence=libraryPresence(session,picker);library.focusSearch();
 });
}
function newInteractivePage(type){return newResourceModal(type);}
function newGraphModal(){return newResourceModal('graph');}
async function convertToSmartTable(workbook,title='智能表格',context={}){
 if(!editable())throw new Error('当前没有编辑权限，无法创建智能表格。');
 const origin=captureResourceSession(session),resources=project().resources||[],create=createSmartDocumentCreator({session,commit});
 const {openSmartDocumentConversion}=await import('./smart-document-convert.js');
 if(!matchesResourceSession(session,origin)||!editable())throw new Error('工程或编辑权限已改变，请重新转换。');
 return openSmartDocumentConversion({workbook,title,resources,selection:context?.selection,legacyTableId:context?.legacyTableId,onConvert:async({document,title:name,warnings})=>{
  if(!matchesResourceSession(session,origin)||!editable())throw new Error('工程或编辑权限已改变，转换未创建资料。');
  const {resource,page}=await create({document,title:name||title});
  if(!matchesResourceSession(session,origin))return;
  toast(`已创建智能表格“${resource.name}”，可从项目页面或资料打开。`);
  if(!richEditorOpen&&!typedPageController?.isDirty()&&!typedPageController?.isBusy())navigatePage(page.id);
 }});
}
function resourceActionURL(action){const url=new URL(projectURL(session),location.origin);url.searchParams.set('action',action);return url.href;}
function requestResourceCreate(kind,{newTab=false}={}){
 if(!['spreadsheet','smartTable','graph','plot','webgl','extension','visualBoard'].includes(kind))throw new Error('不支持此资料类型。');
 if(!editable())throw new Error('当前会话没有编辑权限。');
 if(newTab){window.open(resourceActionURL('new-'+kind),'_blank','noopener');return true;}
 if(richEditorOpen||projectManager.busy)throw new Error('请先完成当前编辑窗口中的操作。');
 resourceAccess?.close();flushDrafts();newResourceModal(kind);return true;
}
function requestResourceImport({newTab=false}={}){
 if(!editable())throw new Error('当前会话没有编辑权限。');
 if(newTab){window.open(resourceActionURL('import'),'_blank','noopener');return true;}
 if(richEditorOpen||projectManager.busy)throw new Error('请先完成当前编辑窗口中的操作。');
 resourceAccess?.close();flushDrafts();$('#import-file').click();return true;
}
async function deleteLibraryResource(record){
 if(!editable()||projectManager.busy||richEditorOpen)throw new Error('请完成当前编辑后再删除资料。');
 if(record.resourceId&&typedPageController?.resourceId===record.resourceId&&(typedPageController.isDirty()||typedPageController.isBusy())){
  throw new Error('这项资料还有未保存或待确认的修改，请先完成保存。');
 }
 if(state.homeDraft?.value.modules.some(({block})=>block&&(record.resourceId&&block.resourceId===record.resourceId||record.docId&&block.docId===record.docId))){
  throw new Error('首页草稿仍引用这项资料，请先处理首页草稿。');
 }
 const origin=captureResourceSession(session),hash=location.hash;
 const viewingResource=currentResource()?.record.id===record.id;
 const operations=resourceDeletionOperations(project(),record);
 const pageEdits=operations.filter(operation=>['block:remove','block:update'].includes(operation.kind));
 if(Object.values(state.drafts).some(draft=>pageEdits.some(operation=>operation.pageId===draft.pageId&&operation.id===draft.blockId))){
  throw new Error('来源组件还有待保存的草稿，请先处理草稿。');
 }
 if(operations.some(operation=>operation.kind==='home:replace')&&(homeDraftDirty(state.homeDraft)||state.homeDraft?.pending||state.homeDraft?.conflict||homeUploads?.hasPendingUploads())){
  throw new Error('首页还有未完成的修改，请先保存或取消后删除资料。');
 }
 applyOperations(project(),operations);
 const result=await commitAutomation({session,ops:operations,commit});
 if(result.status==='saved'&&matchesResourceSession(session,origin)&&location.hash===hash&&viewingResource)navigate('home');
 return result;
}
function renderResourceTypeChoice(hasMaterial){
 return hasMaterial?'<label class="field"><span>资料类型</span><select name="renderKind"><option value="code">着色器与代码</option><option value="material">WebGPU 材质</option></select></label>':'';
}
function newRenderingResourceOptions(kind,form,code=''){
 if(kind!=='webgl')return {};
 return form.elements.renderKind?.value==='material'?{content:'',language:'material'}:{content:code,language:'javascript'};
}
function captureResourceCreateDialog(){
 const dialog=$('#wiki-modal'),initial=$('#modal-content')?.firstElementChild,open=dialog?.open;
 const origin=captureResourceSession(session),hash=location.hash;
 return ()=>matchesResourceSession(session,origin)&&location.hash===hash&&editable()&&!richEditorOpen&&!projectManager.busy&&
  $('#wiki-modal')===dialog&&dialog?.open===open&&$('#modal-content')?.firstElementChild===initial;
}
async function newResourceModal(kind){
 if(!editable())return;
 if(kind==='extension')return newExtensionResourceModal();
 const label={smartTable:'智能表格',spreadsheet:'电子表格',graph:'关系图',plot:'函数绘图',webgl:'渲染预览',visualBoard:'视觉白板'}[kind];if(!label)return;
 const origin=captureResourceSession(session),canOpen=captureResourceCreateDialog();
 const hasMaterial=kind==='webgl' && await materialAvailable().catch(()=>false);
 if(!canOpen())return;
 modal('新建'+label,'',`<form id="new-resource-form"><label class="field"><span>资料名称</span><input name="name" required maxlength="120" value="${label}" autofocus></label>${renderResourceTypeChoice(hasMaterial)}${kind==='smartTable'?`<label class="field"><span>内容来源</span><select name="source"><option value="">空白智能表格</option>${(project().resources||[]).filter(resource=>resource.type==='spreadsheet').map(resource=>`<option value="${esc(resource.id)}">从电子表格复制转换：${esc(resource.name)}</option>`).join('')}</select></label>`:''}<p class="form-error" role="alert"></p><div class="modal-actions"><button type="button" class="button quiet" data-modal-close>取消</button><button type="submit" class="button primary">创建</button></div></form>`);
 $('#new-resource-form').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget,button=form.querySelector('[type=submit]'),isCurrent=captureResourceModal(form,session,()=>location.hash);if(button.disabled)return;button.disabled=true;
  try{
   if(!matchesResourceSession(session,origin)||!editable())throw new Error('工程或编辑权限已改变，请重新创建。');
   const name=String(new FormData(form).get('name')).trim();if(!name)throw new Error('请输入资料名称。');
   if(kind==='smartTable'&&new FormData(form).get('source')){
    const source=project().resources?.find(resource=>resource.id===new FormData(form).get('source')&&resource.type==='spreadsheet');if(!source)throw new Error('所选普通表格已不存在，请重新选择。');closeModal();await convertToSmartTable(source.workbook,name);return;
   }
   const item=kind==='graph'?{id:makeId('doc'),name,mode:'graph',source:'',graph:emptyGraph()}:createResource(kind,{name,...newRenderingResourceOptions(kind,form,WEBGL_EXAMPLE)});
   const planned=kind==='smartTable'?createTypedPageOperations(kind,name,{resourceId:item.id,icon:'▦'}, {...project(),resources:[...(project().resources||[]),item]}):null;
   const ops=kind==='graph'?[{kind:'doc:add',document:item}]:[{kind:'resource:add',resource:item},...(planned?.operations||[])];
   const result=await commitAutomation({session,ops,commit});
   if(!isCurrent()||!matchesResourceSession(session,origin))return;closeModal();
   if(result.status!=='saved'){toast('资料已提交，正在等待保存确认，请勿重复创建。');resourceAccess?.open();return;}
   if(kind==='graph'){resourceAccess?.open();toast('已创建关系图资料，可插入页面。');}
   else if(planned)navigatePage(planned.page.id);else navigateResource('resource:'+item.id);
  }catch(error){if(isCurrent()){form.querySelector('.form-error').textContent=error.message;button.disabled=false;}}
 };
}
async function newExtensionResourceModal(){
 const origin=captureResourceSession(session);
 modal('新建扩展资料','', '<p data-extension-catalog-loading role="status">正在读取已启用的插件…</p>');
 const loading=$('[data-extension-catalog-loading]'),isLoading=captureResourceModal(loading,session,()=>location.hash);
 try{
  const catalog=await readExtensionCatalog({signal:AbortSignal.timeout(8000)});
  if(!isLoading()||!editable())return;
  const types=catalog.plugins.flatMap(plugin=>plugin.resources.map(type=>({plugin,type})));
  if(!types.length){loading.textContent='当前工作空间没有启用提供扩展资料的插件。';return;}
  const options=types.map(({plugin,type},index)=>`<option value="${index}">${esc(plugin.name)} · ${esc(type.name)}</option>`).join('');
  const dialog=modal('新建扩展资料','',`<form id="extension-create-form"><label class="field"><span>资料类型</span><select name="type">${options}</select></label><label class="field"><span>资料名称</span><input name="name" maxlength="120" required></label><label class="field"><span>初始 JSON</span><textarea name="data" rows="5" spellcheck="false">{}</textarea></label><p class="form-error" role="alert"></p><div class="modal-actions"><button type="button" class="button quiet" data-modal-close>取消</button><button type="submit" class="button primary">创建资料</button></div></form>`);
  const form=dialog.querySelector('form'),button=form.querySelector('[type=submit]'),error=form.querySelector('[role=alert]');
  const isCurrent=captureResourceModal(form,session,()=>location.hash);
  const readExtension=extensionCreationForm(form,catalog,types,isCurrent);
  form.onsubmit=async event=>{
   event.preventDefault();
   if(!isCurrent()||!editable()||!matchesResourceSession(session,origin)||button.disabled)return;
   button.disabled=true;
   form.elements.type.disabled=true;
   try{
    const name=form.elements.name.value.trim(),extension=readExtension();
    const resource=createResource('extension',{name,extension});
    const result=await commitAutomation({session,ops:[{kind:'resource:add',resource}],commit});
    if(!isCurrent())return;
    closeModal();
    if(result.status==='saved')navigateResource('resource:'+resource.id);
    else toast('资料已提交，正在等待保存确认，请勿重复创建。');
   }catch(problem){if(isCurrent()){error.textContent=problem.message;button.disabled=false;form.elements.type.disabled=false;}}
  };
 }catch(error){if(isLoading())loading.textContent=error.message;}
}
function blockSourceTarget(id,moduleId=''){
 if(!editable()||projectManager.busy||richEditorOpen||state.placementPending||state.resizing||state.resizePending)throw new Error('请先结束当前编辑操作。');
 if(moduleId){
  const draft=state.route==='home'&&state.homeEditing?state.homeDraft:null;
  const module=draft?.value.modules.find(item=>item.id===moduleId&&item.block?.id===id);
  if(!module||draft.pending||draft.conflict)throw new Error('首页组件已改变，请重新选择。');
  return {block:module.block,moduleId};
 }
 if(!pageEditorReady())throw new Error('请在页面编辑模式中配置资料。');
 const page=currentPage(),block=page.blocks.find(item=>item.id===id);
 if(!block)throw new Error('目标组件已不存在。');
 return {block,pageId:page.id};
}
async function bindBlockSource(target,prepare){
 const {block,moduleId,pageId}=target;
 if(moduleId){
  changeTrackedHomeDraft(bindHomeResource(project(),state.homeDraft,moduleId,prepare));
  persistHomeDraft();render({force:true});return;
 }
 flushDrafts();
 const {block:reference,operations}=prepare(project());
 if(reference.type!==block.type)throw new Error('资料类型与组件类型不一致。');
 if(reference.docId&&reference.docId===block.docId||reference.resourceId&&reference.resourceId===block.resourceId)return;
 const patch={unconfigured:false,viewId:'',...(reference.docId?{docId:reference.docId,content:''}:{resourceId:reference.resourceId})};
 const expected={type:block.type,unconfigured:block.unconfigured===true,docId:block.docId||'',resourceId:block.resourceId||''};
 const result=await commitAutomation({session,ops:[...operations,{kind:'block:update',id:block.id,pageId,patch,expected}],commit});
 if(result.status!=='saved')toast('资料引用正在等待保存确认，请勿重复提交。');
}
async function createBlockSource(form){
 const id=form.dataset.blockSource,moduleId=form.dataset.sourceModule;
 const original=blockSourceTarget(id,moduleId),origin=captureResourceSession(session),hash=location.hash,canOpen=captureResourceCreateDialog();
 function currentTarget(){
  if(!matchesResourceSession(session,origin)||location.hash!==hash)throw new Error('页面或工程已改变。');
  const target=blockSourceTarget(id,moduleId);
  if(target.block.type!==original.block.type||target.block.docId!==original.block.docId||target.block.resourceId!==original.block.resourceId||target.block.unconfigured!==original.block.unconfigured)throw new Error('组件的资料来源已改变，请重新打开。');
  return target;
 }
 const label=typeInfo(original.block.type).name;
 const hasMaterial=original.block.type==='webgl'&&await materialAvailable().catch(()=>false);
 if(!form.isConnected||!canOpen())return;
 currentTarget();
 const dialog=modal('新建'+label,'',`<form id="new-block-source-form"><label class="field"><span>资料名称</span><input name="name" required maxlength="120" value="${esc(label)}" autofocus></label>${renderResourceTypeChoice(hasMaterial)}<p class="form-error" role="alert"></p><div class="modal-actions"><button type="button" class="button quiet" data-modal-close>取消</button><button type="submit" class="button primary">创建并引用</button></div></form>`);
 const editor=dialog.querySelector('#new-block-source-form');
 editor.onsubmit=async event=>{
  event.preventDefault();
  const submit=editor.querySelector('[type=submit]');
  if(submit.disabled)return;
  submit.disabled=true;
  const isCurrent=captureResourceModal(editor,session,()=>location.hash);
  try{
   const target=currentTarget();
   const name=editor.elements.name.value.trim();
   if(!name)throw new Error('请输入资料名称。');
   await bindBlockSource(target,()=>{
    const kind=blockSourceKind(target.block.type);
    if(kind==='graph'){
     const document={id:makeId('doc'),name,mode:'graph',source:'',graph:emptyGraph()};
     return {block:createBlock('diagram',{docId:document.id}),operations:[{kind:'doc:add',document}]};
    }
    const resource=createResource(kind,{name,...newRenderingResourceOptions(kind,editor)});
    return {block:resourceReferenceBlock(resource),operations:[{kind:'resource:add',resource}]};
   });
   if(isCurrent())closeModal();
  }catch(error){
   if(isCurrent()){editor.querySelector('.form-error').textContent=error.message;submit.disabled=false;}
   else toast(error.message,'error');
  }
 };
}
document.addEventListener('submit',async event=>{
 const form=event.target.closest?.('[data-block-source]');
 if(!form)return;
 event.preventDefault();
 const submit=form.querySelector('[type=submit]');
 if(submit.disabled)return;
 submit.disabled=true;
 try{
  const target=blockSourceTarget(form.dataset.blockSource,form.dataset.sourceModule),id=form.elements.source.value;
  await bindBlockSource(target,snapshot=>{
   const record=availableBlockSources(snapshot,target.block).find(item=>item.id===id);
   if(!record)throw new Error('所选资料已不存在，请重新选择。');
   return prepareResourceEmbedding(snapshot,record);
  });
 }catch(error){toast(error.message,'error');}
 finally{if(submit.isConnected)submit.disabled=false;}
});
document.addEventListener('paste',event=>{
 if(event.defaultPrevented||!pageEditorReady()||document.querySelector('dialog[open]'))return;
 if(editorTargetIsControl(event.target)||event.target.closest('[data-component-interactive],.smart-document-view,.spreadsheet-view'))return;
 const source=parseBoardVideo(event.clipboardData?.getData('text/plain')?.trim());
 if(!source||!safeUrl(source.url,{image:true}))return;
 event.preventDefault();
 const after=currentPage().blocks.find(block=>block.id===state.selectedBlockId);
 insertPageBlock('video',after?.id,source.url);
});
function insertPageBlock(type,afterId=null,videoUrl='',plot=null){
 const page=currentPage();
 if(!pageEditorReady()||afterId&&!page.blocks.some(block=>block.id===afterId))return false;
 flushDrafts();
 const block=plot?createBlock('plot',{plot}):paletteBlock(type,page.id);
 if(videoUrl)block.url=videoUrl;
 if(!commit([{kind:'block:add',pageId:page.id,block,...(afterId?{afterId}:{})}]))return false;
 state.selectedBlockId=block.id;closeModal();render({force:true});sendPresence();
 $(`[data-block="${block.id}"]`)?.scrollIntoView({block:'nearest'});
 if(videoUrl||plot)return true;
 if(['image','video','pdf','model'].includes(type))mediaModal(page.id,block.id);
 else if(RESOURCE_BLOCK_TYPES.includes(type))setEditorPanelExpanded($('#main-content'),true);
 else beginInlineBlockEdit(block.id,null,'select');
 return true;
}
function addBlockModal(afterId=null){
 if(!pageEditorReady())return;flushDrafts();
 const dialog=modal('添加内容','',`<label class="field"><span>查找组件</span><input type="search" data-add-type-search autofocus></label><div class="modal-menu">${BLOCK_TYPES.map(t=>`<button class="choice-card" data-add-type="${t.type}"><span class="choice-icon">${icon(t.icon,21)}</span><span><strong>${t.name}</strong><small>${t.hint}</small></span></button>`).join('')}</div><p class="outline-empty" data-add-type-empty hidden>没有匹配的组件</p>`,{wide:true});
 const field=dialog.querySelector('[data-add-type-search]'),choices=[...dialog.querySelectorAll('[data-add-type]')];
 const pageId=state.pageId,origin=captureResourceSession(session);
 for(const choice of choices)choice.onclick=()=>{
  if(dialog.open&&state.pageId===pageId&&matchesResourceSession(session,origin))insertPageBlock(choice.dataset.addType,afterId);
 };
 field.addEventListener('input',()=>{
  const query=field.value.trim().toLowerCase();
  for(const choice of choices)choice.hidden=!(choice.dataset.addType+' '+choice.textContent).toLowerCase().includes(query);
  dialog.querySelector('[data-add-type-empty]').hidden=choices.some(choice=>!choice.hidden);
 });
 field.addEventListener('keydown',event=>{
  if(event.isComposing||!['Enter','ArrowDown'].includes(event.key))return;
  const first=choices.find(choice=>!choice.hidden);
  if(!first)return;
  event.preventDefault();
  if(event.key==='Enter')first.click();else first.focus();
 });
 field.focus();
}
async function openSmartEmbeddedEditor({blockId,pageId,homeModuleId,record}={}){
 if(richEditorOpen)return;
 const origin=captureResourceSession(session),homeDraft=homeModuleId?state.homeDraft:null;
 const locate=(snapshot=project(),authoritative=false)=>{
  if(record){
   const source=resolveResource(snapshot,record);
   if(source.resource)return {document:source.resource.smartTable,title:source.resource.name,source};
   return {document:source.block.smartTable,title:record.title,source};
  }
  if(homeModuleId){
   const home=authoritative?snapshot.home:state.homeDraft?.value;
   if(!authoritative&&(!state.homeEditing||state.homeDraft!==homeDraft&&state.homeDraft?.projectId!==homeDraft?.projectId))throw new Error('首页编辑已结束，智能表格草稿仍可导出。');
   const module=home?.modules.find(item=>item.id===homeModuleId),block=module?.block;
   if(!block||block.id!==blockId||block.type!=='smartTable')throw new Error('首页智能表格组件已改变，草稿仍可导出。');
   return {document:block.smartTable,title:findHomeResource(snapshot,state.homeDraft,block.resourceId)?.name||module.title||'智能表格',source:{homeModule:module,block}};
  }
  const page=snapshot.pages?.find(item=>item.id===pageId&&!item.archived),block=page?.blocks.find(item=>item.id===blockId&&item.type==='smartTable');
  if(!block)throw new Error('页面智能表格组件已不存在，当前草稿仍可导出。');
  return {document:block.smartTable,title:block.caption||page.title,source:{page,block}};
 };
 const initial=locate(),resourceId=initial.source.resource?.id||initial.source.block?.resourceId||'';
 const contactReminderSourceId=homeModuleId?undefined:resourceId?`resource:${resourceId}`
  :contextResource(initial.source.block,{pageId:initial.source.page?.id,homeModuleId:initial.source.homeModule?.id})?.id;
 const readSource=()=>{
  const current=locate();if((current.source.resource?.id||current.source.block?.resourceId||'')!==resourceId)throw new Error('组件引用的资料已改变，当前草稿仍可导出。');return current;
 };
 try{
  richEditorOpen=true;const {openSmartDocumentEditor}=await import('./smart-document-editor.js');
  if(!matchesResourceSession(session,origin))throw new Error('工程已改变，请重新打开智能表格。');
  let lastNotice='';activeSmartHost=mountSmartDocumentHost(null,{session,resourceId,readSource,getRelationSourceHistory:readRelationSourceHistory,autosaveRichText:!homeModuleId,contactReminderSourceId,
   readConfirmed:()=>{try{return locate(session.authoritative,true).document;}catch{return undefined;}},
   mountEditor:(_,options)=>openSmartDocumentEditor(options),
   persistDocument:async(document,base,{contactReminders}={})=>{
    const current=readSource(),source=current.source;
    if(homeModuleId){
     const patch={smartTable:document},draft=state.homeDraft;
     const next=resourceId?editHomeResource(project(),draft,resourceId,patch):changeHomeDraft(draft,applyHomeEdit(draft.value,{kind:'block',id:homeModuleId,patch}));
     changeTrackedHomeDraft(next);persistHomeDraft();render({force:true});return {status:'saved',message:'已写入首页草稿；保存首页后提交'};
    }
    let ops;
    if(source.resource)ops=[{kind:'resource:update',resourceId:source.resource.id,patch:{smartTable:document},expected:{smartTable:base}}];
    else if(source.page)ops=[{kind:'block:update',pageId:source.page.id,id:source.block.id,patch:{smartTable:document},expected:{smartTable:base,resourceId}}];
    else if(source.homeModule){
     if(homeDraftDirty(state.homeDraft))throw new Error('首页有未保存修改，请先保存首页后再修改此资料。');
     const expected=structuredClone(project().home),home=structuredClone(expected);home.modules.find(item=>item.id===source.homeModule.id).block.smartTable=document;ops=[{kind:'home:replace',home,expected}];
    }else throw new Error('资料来源已不存在。');
    return commitAutomation({session,ops,commit,contactReminders,sharedSmartTable:true});
   },
   onClose:()=>{activeSmartHost=null;richEditorOpen=false;},onState:()=>renderStatus(),onMessage:(text,error)=>{if(text&&text!==lastNotice)toast(text,error?'error':undefined);lastNotice=text;}
  });
 }catch(error){activeSmartHost=null;richEditorOpen=false;toast(error.message,'error');}
}
function saveRenderingCopy(origin){
 return async ({name,content,language})=>{
  if(!matchesResourceSession(session,origin)||!editable())throw new Error('工程或编辑权限已改变，请重新打开资料。');
  const resource=createResource('webgl',{name,content,language});
  const result=await commitAutomation({session,ops:[{kind:'resource:add',resource}],commit});
  return result;
 };
}
async function openRichBlockEditor(blockId){
 if(state.route==='resource')return openStandaloneResourceEditor();
 if(!editable()||richEditorOpen)return;
 const page=currentPage(),homeModule=state.route==='home'&&state.homeEditing?state.homeDraft?.value.modules.find(m=>m.block?.id===blockId):null;
 const block=homeModule?.block||page?.blocks.find(b=>b.id===blockId);if(!block||block.unconfigured||!['spreadsheet','smartTable','plot','webgl'].includes(block.type))return;
 if(block.resourceId&&!homeModule)return openStandaloneResourceEditor(`resource:${block.resourceId}`);
 if(block.type==='smartTable')return openSmartEmbeddedEditor({blockId,pageId:page?.id,homeModuleId:homeModule?.id});
 const origin=captureResourceSession(session),baseResourceId=block.resourceId||'',pageId=page?.id,isWebGL=block.type==='webgl',field=isWebGL?'webgl':block.type==='plot'?'plot':'workbook';
 const homeName=()=>state.homeDraft?.resourceSnapshots?.[baseResourceId]?.nextName||findHomeResource(project(),state.homeDraft,baseResourceId)?.name;
 const model=b=>isWebGL?{content:b.content,language:b.language,caption:homeName()??b.caption}:b[field];
 let base=structuredClone(model(block));
 const bindPeers=(dialog,editor)=>bindDetailPresence(dialog,{
  session,editable:true,sourceKey:sourceKey({resourceId:baseResourceId,pageId,homeModuleId:homeModule?.id,blockId}),
  base:()=>base,accept:next=>{base=structuredClone(next);},
  read:homeModule?null:snapshot=>{
   const current=snapshot.pages.find(p=>p.id===pageId&&!p.archived)?.blocks.find(b=>b.id===blockId);
   if(current?.type===block.type&&(current.resourceId||'')===baseResourceId)return model(current);
  }
 },editor);
 const options={bindPeers,title:homeName()||homeModule?.title,resourceId:baseResourceId,editable:true,[field]:base,getAssetSession:assetSessionReader(),onSaveAs:isWebGL?saveRenderingCopy(origin):undefined,listResources:()=>matchesResourceSession(session,origin)?project().resources||[]:[],resolveResource:id=>matchesResourceSession(session,origin)?project().resources?.find(r=>r.id===id):null,onConvertToSmartTable:(workbook,context)=>{if(!matchesResourceSession(session,origin))throw new Error('工程已改变。');return convertToSmartTable(workbook,page?.title||homeModule?.title,context);},onClose:()=>{richEditorOpen=false;},onSave:async (value,saveOptions={})=>{
  const expectedValue=field==='workbook'&&saveOptions.base?saveOptions.base:base;
  if(!matchesResourceSession(session,origin)||!editable())throw new Error('工程或编辑权限已改变，请导出当前草稿后重新打开。');
  if(homeModule){
   const draft=state.homeDraft;
   if(!state.homeEditing||!draft||draft.pending||draft.conflict)throw new Error('首页编辑已结束或存在保存冲突，当前草稿仍保留在编辑器中。');
   const current=draft.value.modules.find(m=>m.id===homeModule.id)?.block;
   if(!current||current.id!==blockId||current.type!==block.type||(current.resourceId||'')!==baseResourceId||JSON.stringify(model(current))!==JSON.stringify(base))throw new Error('首页组件已经改变，请保留当前草稿后重新打开。');
   const patch=isWebGL?value:{[field]:value};
   const next=baseResourceId?editHomeResource(project(),draft,baseResourceId,isWebGL?{language:value.language,content:value.content,name:value.caption.trim()||homeName()}:patch)
    :changeHomeDraft(draft,applyHomeEdit(draft.value,{kind:'block',id:homeModule.id,patch}));
   changeTrackedHomeDraft(next);persistHomeDraft();base=structuredClone(model(next.value.modules.find(m=>m.id===homeModule.id).block));render({force:true});
  }else{
   const result=await commitAutomation({session,ops:[{kind:'block:update',pageId,id:blockId,patch:isWebGL?value:{[field]:value},expected:{resourceId:baseResourceId,...(isWebGL?base:{[field]:expectedValue})}}],commit,sharedWorkbook:field==='workbook'&&!saveOptions.replace});
   if(result.status!=='saved')throw Object.assign(new Error('保存仍在等待确认，请稍后检查保存状态；当前草稿已保留。'),{requestId:result.requestId});
   base=structuredClone(result.workbook??value);render({force:true});
  }
  if(field==='workbook')return {workbook:base};
 }};
 try{richEditorOpen=true;if(block.type==='spreadsheet'){const {openSpreadsheetEditor}=await import('./spreadsheet-editor.js');if(!matchesResourceSession(session,origin))throw new Error('工程已改变，请重新打开资料。');openSpreadsheetEditor({...options,session,pageId,blockId,homeModuleId:homeModule?.id,homeDraft:!!homeModule});}else if(isWebGL){const {openRenderingEditor}=await import('./rendering-editor.js');await openRenderingEditor(options);}else{const {openPlotEditor}=await import('./plot-editor.js');openPlotEditor(options);}}
 catch(error){richEditorOpen=false;toast(error.message,'error');}
}
async function openStandaloneResourceEditor(resourceId,{saveAs=false}={}){
 const current=resourceId?findResourcePage(project(),resourceId):currentResource();if(!current?.block||!['spreadsheet','smartTable','plot','webgl','extension'].includes(current.record.kind)||richEditorOpen)return;
 if(current.record.kind==='smartTable')return openSmartEmbeddedEditor({record:current.record});
 const origin=captureResourceSession(session),record={...current.record},baseSourceId=current.source.resource?.id||'',baseResourceId=current.source.block?.resourceId||'',writable=editable();
 const isWebGL=record.kind==='webgl',field=isWebGL?'webgl':record.kind==='plot'?'plot':record.kind==='extension'?'extension':'workbook';
 const valueOf=source=>{const block=source.resource?resourceToBlock(source.resource,{id:source.resource.id,caption:source.resource.name}):source.block;return isWebGL?{content:block.content,language:block.language,caption:block.caption}:block[field];};
 let base=structuredClone(valueOf(current.source)),baseName=current.source.resource?.name;
 const bindPeers=(dialog,editor)=>bindDetailPresence(dialog,{
  session,editable:writable,sourceKey:record.id,base:()=>base,
  accept:next=>{base=structuredClone(next);if(isWebGL&&baseSourceId)baseName=next.caption;},
  read:snapshot=>{
   const source=resolveResource(snapshot,record);
   if((source.resource?.id||'')===baseSourceId&&(source.block?.resourceId||'')===baseResourceId)return valueOf(source);
  }
 },editor);
 const options={bindPeers,title:record.title,resourceId:baseSourceId||baseResourceId,editable:writable,[field]:base,getAssetSession:assetSessionReader(),onSaveAs:isWebGL?saveRenderingCopy(origin):undefined,saveAs,listResources:()=>matchesResourceSession(session,origin)?project().resources||[]:[],resolveResource:id=>matchesResourceSession(session,origin)?project().resources?.find(r=>r.id===id):null,onConvertToSmartTable:(workbook,context)=>{if(!matchesResourceSession(session,origin))throw new Error('工程已改变。');return convertToSmartTable(workbook,record.title,context);},onClose:()=>{richEditorOpen=false;},onSave:async (value,saveOptions={})=>{
  const expectedValue=field==='workbook'&&saveOptions.base?saveOptions.base:base;
  if(!matchesResourceSession(session,origin)||!editable())throw new Error('工程或编辑权限已改变，请导出当前草稿后重新打开。');
  const source=resolveResource(project(),record);let ops;
  if((source.resource?.id||'')!==baseSourceId||(source.block?.resourceId||'')!==baseResourceId)throw new Error('此组件引用的资料已经改变，请保留草稿后重新打开。');
  if(source.resource){
   const patch=isWebGL?{content:value.content,language:value.language,name:value.caption||baseName}:{[field]:value};
   const expected=isWebGL?{content:base.content,language:base.language,name:baseName}:{[field]:expectedValue};
   ops=[{kind:'resource:update',resourceId:source.resource.id,patch,expected}];
  }else if(source.page)ops=[{kind:'block:update',pageId:source.page.id,id:source.block.id,patch:isWebGL?value:{[field]:value},expected:{resourceId:baseResourceId,...(isWebGL?base:{[field]:expectedValue})}}];
  else if(source.homeModule){
   if(JSON.stringify(valueOf(source))!==JSON.stringify(expectedValue))throw new Error('资料已经改变，请保留当前草稿后重新打开。');
   if(homeDraftDirty(state.homeDraft))throw new Error('首页有未保存修改，请先保存首页后再修改此资料。');
   const expected=structuredClone(project().home),next=structuredClone(expected),module=next.modules.find(item=>item.id===source.homeModule.id);
   Object.assign(module.block,isWebGL?value:{[field]:value});ops=[{kind:'home:replace',home:next,expected}];
  }else throw new Error('资料来源已不存在。');
  const result=await commitAutomation({session,ops,commit,sharedWorkbook:field==='workbook'&&!saveOptions.replace});
  if(result.status!=='saved')throw Object.assign(new Error('保存仍在等待确认，请稍后检查保存状态；当前草稿已保留。'),{requestId:result.requestId});
  base=structuredClone(result.workbook??value);if(source.resource&&isWebGL)baseName=value.caption||baseName;render({force:true});
  if(field==='workbook')return {workbook:base};
 }};
 try{
  richEditorOpen=true;
  if(record.kind==='spreadsheet'){const {openSpreadsheetEditor}=await import('./spreadsheet-editor.js');if(!matchesResourceSession(session,origin))throw new Error('工程已改变，请重新打开资料。');openSpreadsheetEditor({...options,session,pageId:current.source.page?.id,blockId:current.source.block?.id,homeModuleId:current.source.homeModule?.id});}
  else if(record.kind==='extension'){
   const hash=location.hash,isCurrent=()=>matchesResourceSession(session,origin)&&hash===location.hash;
   openExtensionResourceEditor({...options,isCurrent,canEdit:()=>isCurrent()&&writable&&editable()});
  }
  else if(isWebGL){const {openRenderingEditor}=await import('./rendering-editor.js');if(!matchesResourceSession(session,origin))throw new Error('工程已改变，请重新打开资料。');await openRenderingEditor(options);}
  else{const {openPlotEditor}=await import('./plot-editor.js');if(!matchesResourceSession(session,origin))throw new Error('工程已改变，请重新打开资料。');openPlotEditor(options);}
 }catch(error){richEditorOpen=false;toast(error.message,'error');}
}
function renameCurrentResource(target){
 const current=currentResource(),source=current?.source.resource;
 const page=target?.dataset?.resourceTitle==='page'?currentPage():null;
 if(!editable()||!source&&!page?.resourceId)return;
 const existing=$('#rename-resource-form');
 if(existing){existing.querySelector('input').focus();return;}
 const title=target?.matches?.('[data-resource-title]')?target:$('.resource-page__header h1')||$('[data-resource-title]');
 if(!title)return;
 const origin=captureResourceSession(session),resourceId=page?.resourceId||source.id;
 const key=page?'title':'name';
 const read=snapshot=>page?snapshot.pages?.find(p=>p.id===page.id&&!p.archived&&p.resourceId===resourceId)?.title:
    snapshot.resources?.find(item=>item.id===resourceId)?.name;
 let base=page?page.title:source.name;
 const form=document.createElement('form');
 form.id='rename-resource-form';
 if(page)form.dataset.page=page.id;
 form.innerHTML=`<input name="name" aria-label="${page?'页面标题':'资料名称'}" required maxlength="${page?160:120}" autocomplete="off"><button type="submit" class="button primary small">保存名称</button><button type="button" class="button quiet small">取消</button><span class="form-error" role="alert"></span>`;
 const input=form.elements.namedItem('name'),save=form.querySelector('[type=submit]'),cancel=form.querySelector('[type=button]');
 input.value=base;input.style.font=getComputedStyle(title).font;
 title.hidden=true;title.after(form);
 const active=()=>form.isConnected&&matchesResourceSession(session,origin)&&(page?
  state.route==='page'&&state.pageId===page.id&&currentPage()?.resourceId===resourceId:currentResource()?.record.id===current.record.id);
 form.isCurrent=active;
 form.isDirty=()=>input.value!==base;
 const dispose=bindDetailPresence(form,{session,sourceKey:sourceKey({resourceId}),editable:true,base:()=>base,
  accept:value=>{base=value;},read},{
   isBusy:()=>save.disabled,isDirty:form.isDirty,replace:value=>updateTextControl(input,value),draft:()=>({[key]:input.value})
  });
 const observer=new MutationObserver(()=>{if(!form.isConnected)cleanup();});
 observer.observe($('#main-content'),{childList:true});observer.observe($('#topbar'),{childList:true});
 function cleanup(){
  observer.disconnect();dispose?.();title.hidden=false;form.remove();
 }
 form.cancelEdit=cleanup;
 cancel.onclick=()=>{cleanup();render({force:true});};
 form.onkeydown=e=>{
  if(e.isComposing)return;
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel.click();}
 };
 form.onsubmit=async event=>{
  event.preventDefault();
  if(save.disabled||!active())return;
  const name=input.value.trim();
  save.disabled=cancel.disabled=input.readOnly=true;
  try{
   if(!editable())throw new Error('编辑权限已改变。');
   if(!name)throw new Error(page?'请输入页面标题。':'请输入资料名称。');
   const op=page?{kind:'page:update',pageId:page.id}:{kind:'resource:update',resourceId};
   const result=name===base?{status:'saved'}:await commitAutomation({session,ops:[{...op,patch:{[key]:name},expected:{[key]:base}}],commit});
   if(!active())return;
   if(result.status!=='saved')throw new Error('名称已提交，仍在等待服务器确认。');
   cleanup();render({force:true});
  }catch(error){
   if(active()){
    form.querySelector('.form-error').textContent=error.message;
    save.disabled=cancel.disabled=input.readOnly=false;
   }
  }
 };
 input.focus({preventScroll:true});input.select();
}
for(const type of ['dblclick','keydown'])document.addEventListener(type,event=>{
 if(event.defaultPrevented||event.isComposing||type==='keydown'&&event.key!=='Enter')return;
 const title=event.target.closest?.('[data-resource-title]');
 if(title){event.preventDefault();renameCurrentResource(title);}
});
function blockAction(action,id=state.selectedBlockId){
 const page=currentPage(),block=page?.blocks.find(b=>b.id===id);if(!block||!editable())return;flushDrafts();const index=page.blocks.findIndex(b=>b.id===id);
 if(action==='select')return selectBlock(id);
 if(action==='edit-text')return beginInlineBlockEdit(id);
 if(action==='insert')return addBlockModal(id);
 if(action==='duplicate'){const copied={...structuredClone(block),id:makeId('block')};if(commit([{kind:'block:add',pageId:page.id,block:copied,afterId:id}])){state.selectedBlockId=copied.id;render({force:true});}}
 if(action==='remove')return removePageBlocks([id]);
 if(action==='up'&&index>0)commit([{kind:'block:move',pageId:page.id,id,beforeId:page.blocks[index-1].id}]);
 if(action==='down'&&index<page.blocks.length-1)commit([{kind:'block:move',pageId:page.id,id,beforeId:page.blocks[index+2]?.id||null}]);
}
function removePageBlocks(ids){
 if(!pageEditorReady()||!ids.length)return false;
 flushDrafts();
 const page=currentPage(),selected=new Set(ids),blocks=page.blocks.filter(block=>selected.has(block.id));
 if(!blocks.length)return false;
 if(Object.values(state.drafts).some(draft=>draft.pageId===page.id&&selected.has(draft.blockId))){
  toast('所选组件还有待保存或冲突的文字，请先处理草稿。','error');return false;
 }
 const remove=blocks.map(block=>({kind:'block:remove',pageId:page.id,id:block.id}));
 const backup={pageId:page.id,blocks:structuredClone(blocks),order:page.blocks.map(block=>block.id)};
 if(!commit(remove))return false;
 state.lastRemoved=backup;state.selectedBlockId='';render({force:true});sendPresence();
 toast(`已删除 ${blocks.length} 个组件，可用 Ctrl+Z 或“撤销删除”恢复。`);return true;
}
function undoBlock(){
 const backup=state.lastRemoved;
 if(!backup)return;
 const page=project().pages.find(item=>item.id===backup.pageId&&!item.archived);
 if(!page){toast('请先恢复原页面。','error');return;}
 const present=new Set(page.blocks.map(block=>block.id)),ops=[];
 for(const block of backup.blocks.slice().reverse()){
  if(present.has(block.id))continue;
  const beforeId=backup.order.slice(backup.order.indexOf(block.id)+1).find(id=>present.has(id));
  ops.push({kind:'block:add',pageId:page.id,block});
  if(beforeId)ops.push({kind:'block:move',pageId:page.id,id:block.id,beforeId});
  present.add(block.id);
 }
 if(!ops.length){state.lastRemoved=null;render({force:true});return;}
 commit(ops,{kind:'wiki-undo',projectId:project().id,pageId:page.id,blockIds:backup.blocks.map(block=>block.id)});
}
function pageSettings(id=state.pageId){
 if(!editable())return;flushDrafts();const origin=captureResourceSession(session),page=structuredClone(project().pages.find(p=>p.id===id));if(!page)return;
 const descendants=new Set([id]);let changed=true;while(changed){changed=false;for(const p of project().pages)if(descendants.has(p.parentId)&&!descendants.has(p.id)){descendants.add(p.id);changed=true;}}
 modal('页面设置','',`<form id="page-settings-form"><label class="field"><span>标题</span><input name="title" value="${esc(page.title)}" maxlength="160" required></label><label class="field"><span>摘要</span><textarea name="summary" maxlength="1000">${esc(page.summary)}</textarea></label><div class="field-grid">${renderPageIconInput(page.icon)}<label class="field"><span>页面色彩</span><select name="cover">${[['sage','鼠尾草绿'],['blue','雾蓝'],['amber','暖金'],['rose','浅陶红'],['violet','淡紫'],['slate','石灰']].map(([v,l])=>`<option value="${v}" ${page.cover===v?'selected':''}>${l}</option>`).join('')}</select></label></div><label class="field"><span>父页面</span><select name="parentId"><option value="">项目根目录</option>${project().pages.filter(p=>!p.archived&&!descendants.has(p.id)).map(p=>`<option value="${esc(p.id)}" ${page.parentId===p.id?'selected':''}>${esc(getBreadcrumbs(project(),p.id).map(p=>p.title).join(' / '))}</option>`).join('')}</select></label><div class="page-tag-editor"></div><div class="modal-actions"><button class="button quiet" type="button" data-modal-close>取消</button><button class="button primary" type="submit">保存设置</button></div></form>`);
 const form=$('#page-settings-form'),iconInput=form.querySelector('[data-page-icon-input]');
 const readTags=pageTagEditor(page,project(),form.querySelector('.page-tag-editor'));
 bindPageIconInput(iconInput,{captureContext:()=>{const isCurrent=captureIconPasteContext(iconInput,id);return ()=>matchesResourceSession(session,origin)&&isCurrent();}});
 form.onsubmit=e=>{
  e.preventDefault();let customIcon;
  try{if(!matchesResourceSession(session,origin)||!editable())throw new Error('工程或编辑权限已改变，请重新打开页面设置。');customIcon=readPageIconInput(iconInput,{requireReady:true});}catch(error){toast(error.message,'error');return;}
  const tags=readTags();if(!tags)return;
  const f=new FormData(e.target),values={title:String(f.get('title')).trim(),summary:f.get('summary'),icon:customIcon,cover:f.get('cover'),tags};
  const patch=Object.fromEntries(Object.entries(values).filter(([key,value])=>JSON.stringify(value)!==JSON.stringify(page[key]))),keys=Object.keys(patch),expected=Object.fromEntries(keys.map(k=>[k,page[k]]));
  if(keys.some(field=>state.drafts[draftKey(id,null,field)])){toast('这些页面属性还有待保存或冲突的草稿，请先处理后再保存设置。','error');return;}
  const ops=keys.length?[{kind:'page:update',pageId:id,patch,expected}]:[];const parentId=f.get('parentId')||null;if(parentId!==page.parentId)ops.push({kind:'page:move',pageId:id,parentId});
  if(!ops.length){closeModal();return;}
  try{applyOperations(project(),ops);}catch(error){toast(error.message,'error');return;}
  const entries=keys.map(field=>{const key=draftKey(id,null,field);state.drafts=updateDraft(state.drafts,{pageId:id,field},patch[field],page[field]);return state.drafts[key].pending=fieldDraftSubmission(key,state.drafts[key]);});
  const context=entries.length?{kind:'wiki-fields',projectId:project().id,entries}:null;persistDrafts();
  if(commit(ops,context)){closeModal();render({force:true});}else if(context){state.drafts=settleDrafts(state.drafts,{status:'rejected',context});persistDrafts();renderStatus();}
 };
}
function canExportRenderPage(page){
 return !!(session.room?.token||session.activeLocalProjectId)&&page?.blocks.some(block=>block.type==='webgl'&&(block.language==='material'||isArchivedRendering(block.language)));
}
function canImportIntoPage(page){
 return !!page&&!page.archived&&state.route==='page'&&page.id===state.pageId&&editable()
  &&(['smartTable','spreadsheet','board'].includes(page.kind)||((!page.kind||page.kind==='document')&&state.mode==='edit'));
}
function checkMarkdownCreation(ops){
 if(!manages()&&ops.some(op=>op.kind==='page:add'&&op.page.markdownFile))
  throw Error('新增 Markdown 资料需要项目管理权限。你可以在可编辑页面引用已有资料，或选择「追加正文」。');
}
function openPageFileImport(){
 const page=currentPage();
 if(!canImportIntoPage(page))return;
 const replace=['smartTable','spreadsheet'].includes(page.kind),board=page.kind==='board';
 const type=page.kind==='spreadsheet'?'电子表格':'智能表格';
 const requireCurrent=()=>{
  const live=currentPage();
  if(live?.id!==page.id||live.kind!==page.kind||live.resourceId!==page.resourceId||!canImportIntoPage(live))throw new Error('当前页面、引用资料或编辑权限已改变，请重新打开导入。');
  if((replace||board)&&(typedPageController?.isDirty()||typedPageController?.isBusy()||typedPageController?.isInteracting?.()))
   throw new Error('当前页面仍有未保存或待确认的修改，请先完成保存。');
 };
 try{requireCurrent();}catch(error){toast(error.message,'error');return;}
 const description=replace?`导入将替换当前${type}的数据和设置。引用这份资料的页面和组件也会受影响。若需保留原版，可从资料窗口导入为副本。`:board?'导入的元素或便签会追加到当前白板右侧。':'可以追加文件内容，或将 Markdown 存入资料并引用。';
 const formats=board?'Markdown 或 TXT':replace?`Markdown、Excel / WPS、CSV / TSV、ODS 或${type} JSON`:'Markdown、TXT、Excel / WPS、CSV / TSV、ODS 或络简资料 JSON';
 const dialog=modal('导入文件到当前页面',description,`<section data-resource-library-disabled><form data-page-import-form><label class="field"><span>选择文件</span><input type="file" name="file" accept="${esc(pageImportAccept(page.kind))}"><small>${formats}</small></label><div hidden data-page-import-mode>
   <div class="md-import-options" role="group" aria-label="Markdown 导入方式">
    <label><input type="radio" name="markdownMode" value="append" checked><span>追加正文</span></label>
    <label><input type="radio" name="markdownMode" value="reference"><span>引用为页面</span></label>
   </div>
   <div data-reference-preview hidden></div>
  </div><div hidden data-page-import-title><label class="checkbox-field"><input type="checkbox" name="replaceTitle"><span>使用 Markdown 标题替换页面名</span></label><small></small></div><p data-page-import-status role="status"></p><ul class="hint-note" data-page-import-warnings hidden></ul><p class="form-error" role="alert" data-page-import-error></p><div class="modal-actions"><button type="button" class="button quiet" data-modal-close>取消</button><button type="submit" class="button ${replace?'danger':'primary'}" disabled>${replace?'替换'+type:board?'追加到白板':'追加到页面'}</button></div></form></section>`);
 const form=dialog.querySelector('[data-page-import-form]'),input=form.elements.file,confirm=form.querySelector('[type=submit]');
 const status=form.querySelector('[data-page-import-status]'),warnings=form.querySelector('[data-page-import-warnings]'),error=form.querySelector('[data-page-import-error]');
 const isCurrent=captureResourceModal(form,session,()=>location.hash);
 const titleOption=form.querySelector('[data-page-import-title]'),rename=form.elements.replaceTitle,defaultAction=confirm.textContent;
 const modes=form.querySelector('[data-page-import-mode]'),preview=form.querySelector('[data-reference-preview]');
 let prepared=null,readVersion=0,snapshot;
 input.onchange=()=>{
  snapshot=project();rename.checked=false;
  modes.hidden=replace||board||!/\.(md|markdown)$/i.test(input.files[0]?.name||'');
  form.elements.markdownMode.value='append';
  readFile();
 };
 for(const option of form.elements.markdownMode)option.onchange=readFile;
 rename.onchange=readFile;
 async function readFile(){
  const file=input.files[0],version=++readVersion,live=()=>isCurrent()&&version===readVersion;
  const reference=!modes.hidden&&form.elements.markdownMode.value==='reference';
  titleOption.hidden=reference||!/\.(md|markdown)$/i.test(file?.name||'');
  if(titleOption.hidden)rename.checked=false;
  rename.disabled=titleOption.hidden;
  titleOption.querySelector('small').textContent='没有一级标题时使用文件名。';
  prepared=null;confirm.disabled=true;error.textContent='';status.textContent='';warnings.replaceChildren();warnings.hidden=true;
  preview.hidden=true;preview.replaceChildren();
  confirm.textContent=reference?'插入页面引用':defaultAction;
  if(!file)return;
  try{
   requireCurrent();status.textContent='正在读取文件…';
   const result=reference?planMarkdownResources(await readMarkdownFiles([file]),snapshot,{targetPageId:page.id})
    :await preparePageFileImport(file,snapshot,page.id,{replaceTitle:rename.checked});
   if(!live())return;
   if(reference)checkMarkdownCreation(result.ops);
   const missing=[];
   if(!session.isShared&&session.activeLocalProjectId){
    const before=projectMediaIds(snapshot),added=[...projectMediaIds(applyOperations(snapshot,result.ops))].filter(id=>!before.has(id));
    if(added.length){
     const assets=await session.localRepository.listAssetMetadata(session.activeLocalProjectId);
     const available=new Set(assets.map(asset=>asset.id));
     missing.push(...added.filter(id=>!available.has(id)));
    }
   }
   if(!live())return;
   requireCurrent();prepared={ops:result.ops,missing,reference,graph:reference&&!!result.references[0].graph};
   if(!titleOption.hidden && result.suggestedTitle){
    const previous=snapshot.pages.find(p=>p.id===page.id).title;
    titleOption.querySelector('small').textContent=`当前「${previous}」 → 勾选后「${result.suggestedTitle}」`;
   }
   if(reference){
    preview.innerHTML=markdownImportList(result);preview.hidden=false;
    confirm.textContent=result.conflicts.length?'另建并引用':result.references[0].graph?'插入图表':'插入页面引用';
    status.textContent=result.conflicts.length?'':result.references[0].graph?'引用会显示同一张图表的最新内容。':'引用会显示同一份文档的最新内容。';
   }else{
    confirm.textContent=result.titleOnly?'替换页面名':defaultAction;
    status.textContent=result.titleOnly?'仅替换页面名，原有内容和摘要保持不变。':board?`将追加 ${result.elementCount} 个白板元素。`:replace?`已读取 ${result.tableCount} 张数据表。`:`将追加 ${result.blockCount} 个内容块。`;
   }
   const notices=[...result.warnings];
   if(missing.length)notices.push(`当前工程缺少文件中引用的 ${missing.length} 项媒体。导入会保留引用，媒体内容需要另行恢复。`);
   for(const notice of notices){const item=document.createElement('li');item.textContent=notice;warnings.append(item);}
   warnings.hidden=!notices.length;confirm.disabled=false;
  }catch(problem){if(live()){status.textContent='';error.textContent=problem.message;}}
 }
 form.onsubmit=async event=>{
  event.preventDefault();
  if(!prepared||confirm.disabled||!isCurrent())return;
  const {ops,missing,reference,graph}=prepared;
  confirm.disabled=true;input.disabled=true;rename.disabled=true;error.textContent='';
  for(const option of form.elements.markdownMode)option.disabled=true;
  try{
   requireCurrent();
   if(reference)checkMarkdownCreation(ops);
   if(reference&&snapshot.revision!==project().revision)throw Error('工程已更新，请重新选择文件并核对引用。');
   if(rename.checked && state.drafts[draftKey(page.id,null,'title')])throw new Error('页面名还有待保存或冲突的草稿，请先处理后再替换。');
   flushDrafts();applyOperations(project(),ops);
   const saved=await commitAutomation({session,ops,commit:(ops,context)=>session.commit(ops,{...context,importedMissingAssetIds:missing})});
   if(!isCurrent())return;
   closeModal();
   toast(saved.status==='saved'?(graph?'图表已插入。':reference?'页面引用已插入。':'文件已导入。'):'导入已提交，正在等待保存确认，请勿重复导入。');
  }catch(problem){if(isCurrent()){error.textContent=problem.message;input.disabled=false;rename.disabled=titleOption.hidden;for(const option of form.elements.markdownMode)option.disabled=false;confirm.disabled=false;}}
 };
}
function pageMenu(id=state.pageId){const page=project().pages.find(p=>p.id===id&&!p.archived);if(!page)return;
 const menuOrigin=captureResourceSession(session),boardOrigin=page.kind==='board'&&menuOrigin;
 const editChoice=boardOrigin&&pageEditAction(session)!=='authenticate'?'':`<button class="choice-card" data-page-command="edit">${icon('edit',20)}<span><strong>编辑此页</strong><small>${pageEditAction(session)==='authenticate'?'使用编辑密码继续修改':'修改自动保存'}</small></span></button>`;
 const exportLabel=boardOrigin?'导出白板 JSON':'导出 Markdown';
 const exportDetail=boardOrigin?'可从资料库导入为独立白板':'包含文字、图表和媒体引用';
 const prototypeExport=canExportRenderPage(page)?`<button class="choice-card" data-page-command="export-prototype">${icon('download',20)}<span><strong>导出页面和渲染资料</strong><small>包含引用的材质、原包及预览附件</small></span></button>`:'';
 const importChoice=canImportIntoPage(page)?`<button class="choice-card" data-page-command="import">${icon('upload',20)}<span><strong>导入文件</strong><small>${page.kind==='smartTable'?'从文件填充当前智能表格':page.kind==='spreadsheet'?'从文件填充当前电子表格':boardOrigin?'追加 Markdown 或 TXT 到白板':'追加正文或引用 Markdown 文档'}</small></span></button>`:'';
 modal(page.title,'',`<div class="modal-menu">${editChoice}${session.writable&&manages(id)?`<button class="choice-card" data-page-command="settings">${icon('settings',20)}<span><strong>页面设置</strong><small>修改层级、摘要和标签</small></span></button><button class="choice-card" data-page-command="child">${icon('plus',20)}<span><strong>新建子页面</strong><small>在此页面下创建</small></span></button><button class="choice-card" data-page-command="duplicate">${icon('copy',20)}<span><strong>复制这份页面</strong><small>${boardOrigin?'创建独立白板副本':'复制布局与内容'}</small></span></button>`:''}${importChoice}${boardOrigin?`<button class="choice-card" data-page-command="export-markdown">${icon('download',20)}<span><strong>导出 Markdown</strong><small>包含白板元素、连线、布局和媒体引用</small></span></button>`:''}<button class="choice-card" data-page-command="export">${icon('download',20)}<span><strong>${exportLabel}</strong><small>${exportDetail}</small></span></button>${prototypeExport}<button class="choice-card" data-page-command="link">${icon('link',20)}<span><strong>复制阅读链接</strong><small>让伙伴直接打开这一页</small></span></button>${session.writable&&manages(id)?`<button class="choice-card" data-page-command="store">${icon('archive',20)}<span><strong>归档文档</strong><small>压缩当前页面，子页面上移一级</small></span></button><button class="choice-card" data-page-command="archive">${icon('trash',20)}<span><strong>移入回收站</strong><small>连同子页面保留，可随时恢复</small></span></button>`:''}</div>`);
 if(wpsLevel(id)){
  const menu=$('#wiki-modal .modal-menu');
  if(!manages(id))for(const action of ['settings','child','duplicate','store','archive'])menu.querySelector('[data-page-command="'+action+'"]')?.remove();
  if(!canEditPage(id))for(const action of ['edit','import'])menu.querySelector('[data-page-command="'+action+'"]')?.remove();
  if(!canExport(id))menu.querySelectorAll('[data-page-command^="export"]').forEach(item=>item.remove());
  menu.insertAdjacentHTML('beforeend','<button class="choice-card" data-page-command="permissions">'+icon('users',20)+'<strong>分享页面</strong></button>'+(manages(id)?'<button class="choice-card" data-page-command="versions">'+icon('clock',20)+'<strong>页面版本与回退</strong></button>':''));
 }
 for(const btn of document.querySelectorAll('[data-page-command]'))btn.onclick=()=>{
  const action=btn.dataset.pageCommand;closeModal();
  if(!matchesResourceSession(session,menuOrigin))return toast('工程已切换，请重新打开页面选项。','error');
  if(action==='permissions'||action==='versions')return projectManager.permissions(id,action==='versions');
  if(boardOrigin&&action==='duplicate')return duplicateBoardPage(page);
  if(boardOrigin&&action==='archive'&&typedPageController?.resourceId===page.resourceId&&(typedPageController.isDirty()||typedPageController.isBusy()))return toast('请先完成白板保存再移入回收站。','error');
  if(action==='edit')openPageForEditing(id);
  if(action==='settings')pageSettings(id);
  if(action==='child')newPageModal(id);
  if(action==='duplicate'){const copied=createPage(page.title+' · 副本',{...structuredClone(page),markdownFile:undefined,id:makeId('page'),blocks:page.blocks.map(b=>({...structuredClone(b),id:makeId('block')})),order:listChildren(project(),page.parentId).length,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});if(commit([{kind:'page:add',page:copied}]))navigatePage(copied.id);}
  if(action==='export')exportPage(page);
  if(action==='export-markdown')exportMarkdown({page});
  if(action==='import')openPageFileImport();
  if(action==='export-prototype')void exportPrototypePage(page.id).catch(error=>toast(error.message,'error'));
  if(action==='link')copyText(readingLink(id),'阅读链接已复制');
  if(action==='store')return confirmStorePage(id);
  if(action==='archive'){modal('移入回收站',`“${page.title}”与其子页面会从阅读目录中收起，内容可以恢复。`,`<div class="modal-actions"><button class="button quiet" data-modal-close>取消</button><button class="button danger" id="confirm-archive">移入回收站</button></div>`);$('#confirm-archive').onclick=()=>{if(commit([{kind:'page:archive',pageId:id,archived:true}])){closeModal();navigate('home');toast('页面已移入回收站。');}};}
 };
}
function boardPageSource(page){
 const latest=project().pages.find(p=>p.id===page.id&&p.kind==='board'&&!p.archived&&p.resourceId===page.resourceId);
 const resource=latest&&project().resources?.find(item=>item.id===latest.resourceId&&item.type==='visualBoard');
 if(!resource)throw new Error('白板页面或资料已改变，请重新打开后重试。');
 return {latest,resource};
}
function duplicateBoardPage(page){
 try{
  if(!editable())throw new Error('当前没有复制白板的权限。');
  if(typedPageController?.isDirty()||typedPageController?.isBusy())throw new Error('请先完成当前资料的保存再复制白板。');
  const {latest,resource}=boardPageSource(page);
  const {summary,icon,cover,tags,parentId}=latest;
  const copy=createTypedPageOperations('board',latest.title.slice(0,155)+' · 副本',{
   summary,icon,cover,tags,parentId,order:listChildren(project(),parentId).length,board:resource.board,
  },project());
  if(commit(copy.operations))navigatePage(copy.page.id);
 }catch(error){toast(error.message,'error');}
}
function exportPage(page=currentPage()){
 if(!canExport(page?.id))return downloadNotice();

 if(!page)return;
 if(page.kind==='board'){
  try{
   const {latest,resource}=boardPageSource(page);
   if(typedPageController?.kind==='board'&&typedPageController.resourceId===resource.id&&typedPageController.sameSession())return typedPageController.exportJSON();
   downloadFile(fileName(latest.title)+'.wenshu-resource.json',exportStandaloneResource(resource),'application/json');
  }catch(error){toast(error.message,'error');}
  return;
 }
 exportMarkdown({page});
}
function chooseMarkdown(){
 if(!editable())return;
 const input=$('#markdown-file');
 closeModal();input.click();
}
function exportMarkdown({page,resource=false}={}){
 if(!canExport(page?.id))return downloadNotice();

 try{
  flushDrafts();
  const snapshot=project();
  if(!snapshot)throw Error('请先打开工程。');
  const target=resource?currentResource():null;
  if(resource&&!target)throw Error('资料已改变，请重新打开。');
  const latest=page&&snapshot.pages.find(item=>item.id===page.id&&!item.archived);
  if(page&&!latest)throw Error('页面已删除或归档，请重新选择。');
  const name=latest?.title||target?.record.title||snapshot.name;
  const item=target&&(target.source.resource||createResource(target.record.kind,{...target.block,name:target.record.title}));
  const text=latest?pageToMarkdown(latest,snapshot):item?resourceToMarkdown(item,snapshot):projectToMarkdown(snapshot);
  downloadFile(fileName(name)+'.md',text,'text/markdown;charset=utf-8');
  const dirty=typedPageController?.isDirty()||typedPageController?.isBusy()||Object.values(state.drafts).some(d=>d.conflict)
   ||(!page&&!resource&&homeDraftDirty(state.homeDraft))||$('#rename-resource-form')?.isDirty();
  const note=document.createElement('p');note.className='hint-note';
  note.textContent=(dirty?'未提交的编辑器草稿或冲突内容不包含在本次导出中。':'')+(!page&&!resource?'工程 Markdown 包含归档页面。':'')+'保留络简格式注释可恢复布局和结构。注释可能含完整表格（包括隐藏字段和未显示的行）或源码，分享前请检查。原始工作簿、媒体和附件请使用工程 ZIP。';
  $('#modal-content .download-file')?.after(note);
 }catch(error){toast(error.message,'error');}
}
async function exportPrototypePage(pageId){
 if(!canExport(pageId))return downloadNotice();

 const readSession=assetSessionReader(),validate=()=>{if(!readSession())throw Error('工程会话已改变，请重新选择导出的页面。');};
 validate();flushDrafts();
 if(Object.values(state.drafts).some(draft=>draft.pageId===pageId&&draft.conflict))throw Error('请先处理页面中的冲突草稿。');
 await waitForGraphNavigationWrites(session,validate);
 const page=project().pages.find(item=>item.id===pageId&&!item.archived);
 if(!canExportRenderPage(page))throw Error('此页面已没有可导出的渲染资料。');
 let zip;
 if(session.isShared){
  const access=readSession();
  const response=await fetch('/api/rendering/page-backup?'+new URLSearchParams({project:access.projectId,page:pageId}),{headers:{Authorization:'Bearer '+access.sessionToken}});
  if(!response.ok)throw Error((await response.json()).message||'页面导出失败');
  zip=await response.blob();
 }
 else{
  const bundle=await session.exportLocalProject();
  validate();
  const stored=bundle.project.pages.find(item=>item.id===pageId&&!item.archived);
  if(!canExportRenderPage(stored))throw Error('请先保存页面再导出渲染资料。');
  const subset=projectForRenderPage(bundle.project,stored);
  const assets=projectMediaIds(subset);
  ({blob:zip}=await prepareLocalBackup({project:subset,assets:bundle.assets.filter(asset=>assets.has(asset.id))}));
 }
 validate();downloadMaterialFile(zip,fileName(page.title)+'.luojian-page.zip');
}
async function exportCurrentResource(){
 if(!canExport())return downloadNotice();

 const current=currentResource();
 if(!current?.block)return;
 if(current.block.type==='webgl'&&(current.block.language==='material'||isArchivedRendering(current.block.language))){
  const getSession=assetSessionReader();
  const {exportMaterialBundle,legacyArchive}=await import('./material-workspace.js');
  const {materialAssets}=await import('./material-assets.js');
  const material=current.block.language==='material';
  const zip=material?await exportMaterialBundle({...current.block,name:current.record.title},getSession):await legacyArchive(JSON.parse(current.block.content),materialAssets(getSession));
  if(!getSession())throw Error('工程会话已改变');
  downloadMaterialFile(zip,fileName(current.record.title)+(material?'.material.zip':'.zip'));return;
 }
 const resource=current.source.resource||createResource(current.record.kind,{...current.block,name:current.record.title});
 downloadFile(fileName(current.record.title)+'.wenshu-resource.json',exportStandaloneResource(resource),'application/json');
}
function readingLink(pageId){
 const target=pageId===undefined&&state.route==='resource'?{resourceId:state.resourceId}:{pageId:pageId??state.pageId};
 return projectShareURL(session,target).href;
}
function profileModal(){
 if(session.isShared&&session.room.authProvider==='wps')return showWpsAccount(session,modal,projectManager,joinProjectModal);
 editNickname(session,modal,closeModal,renderSidebarFooter);
}
async function workspaceModal(){return projectManager.list();}
async function switchLocalWorkspace(kind){if(kind==='demo')return projectManager.openDemo();return projectManager.openFirstLocal();}
function recoverLegacyLocal(){
 const legacy=session.legacyLocalProject();if(!legacy){toast('没有可恢复的旧版本机资料。');return;}
 modal('恢复旧版本机资料','这份资料来自旧版浏览器存储。确认后复制到当前服务的本机工作空间，原数据仍保留。',`<div class="project-storage"><div><strong>${esc(legacy.name)}</strong><p>${legacy.pages?.length||0} 个页面 · ${legacy.documents.length} 张图表</p></div></div><div class="modal-actions"><button class="button quiet" id="export-legacy-local">导出 JSON</button><button class="button primary" id="confirm-legacy-local">恢复到本机工作空间</button></div>`);
 $('#export-legacy-local').onclick=()=>downloadFile(`${fileName(legacy.name)}_旧版资料.json`,JSON.stringify({format:'linkweave-project',project:legacy},null,2),'application/json');
 $('#confirm-legacy-local').onclick=()=>{flushDrafts();const blocked=projectSwitchBlocker(session,{drafts:state.drafts,homeDraft:state.homeDraft,uploading:!!pendingPageUploads||!!homeUploads?.hasPendingUploads()});if(blocked){toast(blocked,'error');return;}try{session.recoverLegacyLocal();closeModal();state.mode='read';navigate('home');}catch(error){toast(error.message,'error');}};
}
function downloadProjectModal(){return projectManager.download();}
function createProjectModal(){return projectManager.create();}
function joinProjectModal(id=params.get('project')||'',defaultRole=params.get('view')==='read'?'reader':'editor',{editAfterJoin=false,editHomeAfterJoin=false,resourceActionAfterJoin=false,onCancelled}={}){
 if(projectManager.busy){toast('工程操作正在进行，请稍候','error');return;}
 const upgrading=editAfterJoin||editHomeAfterJoin||resourceActionAfterJoin;let joined=false;
 flushDrafts();modal(upgrading?'取得编辑权限':'加入服务器项目',upgrading?'按工程访问设置取得编辑权限。':'填写项目编号并选择访问身份，密码要求由工程设置决定。',`<form id="join-form"><label class="field"><span>项目编号</span><input name="projectId" required maxlength="64" value="${esc(id)}" ${upgrading?'readonly':''} placeholder="例如：P…" autocomplete="off"></label><div class="field-grid"><label class="field"><span>访问身份</span><select name="role" ${upgrading?'disabled':''}><option value="reader" ${defaultRole==='reader'?'selected':''}>阅读者 · 只读</option><option value="editor" ${defaultRole==='editor'?'selected':''}>编辑者 · 可修改</option></select></label></div><label class="field" data-password-field><span>项目密码</span><input name="password" type="password" required maxlength="128" autocomplete="current-password" placeholder="阅读密码或编辑密码"></label><p class="modal-note" data-access-status role="status"></p><div id="join-error" class="form-error" role="alert"></div><div class="modal-actions"><button type="button" class="button quiet" data-modal-close>取消</button><button type="submit" class="button primary"><span data-join-label>加入项目</span> ${icon('arrow',14)}</button></div></form>`);
 const joinForm=$('#join-form');if(upgrading)joinForm.elements.role.value='editor';const joinAccess=bindJoinAccess(joinForm,{session});$('#wiki-modal').addEventListener('close',()=>joinAccess.dispose(),{once:true});
 $('#join-form').onsubmit=async e=>{
  e.preventDefault();const form=e.currentTarget,dialog=form.closest('dialog'),f=new FormData(form),submit=form.querySelector('[type=submit]'),errorField=form.querySelector('#join-error');
  if(submit.disabled)return;const isCurrent=()=>form.isConnected&&dialog?.open&&$('#join-form')===form,assertCurrent=()=>{if(!isCurrent())throw Object.assign(new Error('加入表单已关闭，请重新打开。'),{code:'DIALOG_CLOSED'});};
  if(upgrading&&joinAccess.access?.mode!=='wps')f.set('role','editor');submit.disabled=true;errorField.textContent='';
  try{
   const expectedWps=confirmedWpsIdentity(form);if(joinAccess.access?.mode!=='wps')f.set('nickname',session.ordinaryNickname);await projectManager.perform(()=>{assertCurrent();return session.join(Object.fromEntries(f),{assertCurrent,expectedWps});});assertCurrent();joined=true;
   const canEdit=session.writable;state.mode=editAfterJoin&&canEdit?'edit':session.role==='reader'?'read':state.mode;closeModal();routeFromHash();scheduleInitialAction();if(editHomeAfterJoin&&canEdit)editHome();
   toast(upgrading&&!canEdit?'已加入项目，当前账号只有阅读权限。':editAfterJoin?'已获得编辑权限，可以继续修改此页。':'已加入服务器项目，正在同步最新内容。');
  }catch(error){if(isCurrent()){errorField.textContent=error.message;submit.disabled=false;}}
 };
 if(onCancelled)$('#wiki-modal').addEventListener('close',()=>{if(!joined)onCancelled();},{once:true});
}
function shareModal(){
 if(!session.isShared)return createProjectModal();const id=project().id,url=readingLink();
 const hint=session.workspace?.publicUrl?'阅读链接使用管理员配置的 HTTPS 地址。':'使用内置 HTTPS 时，接收方需要信任本服务的证书；分享给其他设备时请从局域网地址打开。';
 modal('分享项目','',`<label class="field"><span>项目编号</span><div class="project-code">${esc(id)}</div></label><label class="field"><span>阅读链接</span><input readonly value="${esc(url)}" aria-label="项目阅读链接"></label><p class="hint-note" id="share-access-info">正在读取工程访问设置…</p><p class="hint-note">${hint}</p><div class="modal-actions">${session.writable&&(session.room?.access?.mode!=='wps'||session.room.access.canManageAccess===true)?'<button class="button outline" id="share-access-settings">访问设置</button>':''}<button class="button quiet" id="copy-project-id">复制项目编号</button><button class="button primary" id="copy-reading-link">复制阅读链接</button></div>`);
 if(state.route==='page'&&wpsLevel(state.pageId)){
  const button=document.createElement('button');
  button.className='button outline';button.textContent='设置页面权限';button.dataset.pageShare='';
  button.onclick=()=>projectManager.permissions(state.pageId);
  $('#copy-project-id').before(button);
 }
 $('#copy-project-id').onclick=()=>copyText(id);$('#copy-reading-link').onclick=()=>copyText(url);
 $('#share-access-settings')?.addEventListener('click',()=>{if(session.project?.id===id)projectManager.access();});
 const info=$('#share-access-info'),current=()=>info.isConnected&&$('#wiki-modal').open&&session.isShared&&project()?.id===id;
 readProjectAccess(id).then(access=>{if(current())info.textContent=accessSummary(access);}).catch(()=>{if(current())info.textContent='暂时无法读取访问设置，可稍后重新打开分享窗口。';});
}
function projectBackup(){
 if(!canExport())return downloadNotice();
flushDrafts();downloadFile(`${fileName(project().name)}_v${APP_VERSION}.json`,JSON.stringify({format:'linkweave-project',version:2,exportedAt:new Date().toISOString(),project:project(),note:'本 JSON 只包含数据和媒体引用。包含媒体本体的完整备份请使用“下载项目”。'},null,2),'application/json');}
document.addEventListener('click',event=>{
 if(!session.room?.access||session.room.access.mode!=='wps'||canExport(state.route==='page'?state.pageId:null))return;
 const target=event.target.closest?.('a[download],a[href*="download=1"],[data-attachment-download-wps],[data-attachment-authorize-download-wps],[data-print-export-word],[data-print-export-excel],[data-ws-export],[data-reader-export],[data-export-resource],[data-webgl-export],[data-extension-export],[data-signature-download]');
 if(!target)return;
 event.preventDefault();event.stopImmediatePropagation();downloadNotice();
},true);
function mediaModal(pageId,blockId){
 const page=project().pages.find(p=>p.id===pageId),block=page?.blocks.find(b=>b.id===blockId);if(!block||!editable())return;
 const isModel=block.type==='model',isPdf=block.type==='pdf';
 activeMediaTarget={projectId:project().id,pageId,blockId,type:block.type,url:block.url,assetId:block.assetId,token:session.room?.token};
 modal(isPdf?'添加 PDF 文档':isModel?'添加三维模型':block.type==='video'?'添加视频':'添加图片或 GIF','',`<div class="upload-zone">${icon(isPdf?'pdf':isModel?'cube':block.type==='video'?'video':'image',30)}<strong>拖入文件，或从电脑选择</strong><p>${isPdf?'PDF':isModel?'FBX / OBJ / Maya（.ma、.mb）':block.type==='video'?'MP4 / WebM / Ogg':'PNG / JPEG / WebP / GIF'} · 每个文件最多 100 MiB<br>${session.isShared?'保存至服务器工程':'保存至当前本地工程'}</p><button class="button primary" id="choose-media-file">${icon('upload',14)} 选择文件</button><div id="upload-progress" class="form-error" role="status"></div></div>${isModel||isPdf?'':`<details${block.type==='video'?' open':''}><summary>${block.type==='video'?'使用视频链接':'使用图片地址'}</summary><label class="field"><span>HTTP(S) 图片或视频链接</span><input id="media-url" value="${esc(block.url)}" placeholder="https://…"><small>${block.type==='video'?'支持视频文件直链、哔哩哔哩、YouTube 和 Vimeo。':'请输入图片文件的直接地址。'}</small></label><button class="button quiet small" id="use-media-url">使用这个地址</button></details>`}${'<div class="section-heading" style="margin-top:23px"><h2>项目媒体库</h2><span class="badge-soft">可重复使用</span></div><div class="asset-grid" id="asset-grid"><div class="outline-empty">正在读取媒体…</div></div>'}`,{wide:true});
 $('#choose-media-file').onclick=()=>{$('#media-file').accept=isPdf?'.pdf,application/pdf':isModel?'.obj,.fbx,.ma,.mb':block.type==='video'?'.mp4,.webm,.ogg,video/mp4,video/webm,video/ogg':'.png,.jpg,.jpeg,.gif,.webp,image/png,image/jpeg,image/gif,image/webp';$('#media-file').click();};
 if(!isModel&&!isPdf)$('#use-media-url').onclick=()=>{const value=$('#media-url').value.trim(),url=safeUrl(value,{image:true});if(!url){toast('请输入有效的 HTTP(S) 媒体文件地址。','error');return;}applyMedia({url,id:''},activeMediaTarget);};
 const zone=document.querySelector('.upload-zone');zone.ondragover=e=>{e.preventDefault();};zone.ondrop=e=>{e.preventDefault();if(e.dataTransfer.files[0])uploadMedia(e.dataTransfer.files[0]);};
 loadAssets(block.type,activeMediaTarget);
}
async function loadAssets(type,target){try{let body;if(!session.isShared){body={assets:await session.localRepository.listAssetMetadata(session.activeLocalProjectId)};}else{const res=await fetch(`/api/projects/${encodeURIComponent(target.projectId)}/assets`,{headers:{Authorization:`Bearer ${session.room.token}`}});body=await res.json();if(!res.ok)throw new Error(body.message||body.error||'媒体库读取失败');}const grid=$('#asset-grid');if(!grid||activeMediaTarget!==target)return;const assets=body.assets.filter(a=>type==='pdf'?a.mime==='application/pdf':type==='model'?isModelMime(a.mime):type==='video'?a.mime.startsWith('video/')||a.mime==='application/ogg':a.mime.startsWith('image/'));grid.innerHTML=assets.map(a=>`<button class="asset-card" data-asset-id="${esc(a.id)}">${a.mime.startsWith('image/')?`<img src="${esc(renderedMediaURL(a.url))}" alt="${esc(a.name)}" loading="lazy">`:`<span class="asset-thumb">${icon(type==='pdf'?'pdf':type==='model'?'cube':'video',25)}</span>`}<strong>${esc(a.name)}</strong><small>${(a.size/1024/1024).toFixed(2)} MiB</small></button>`).join('')||'<p class="outline-empty">这里还没有对应类型的媒体。上传第一份文件，它会显示在这里。</p>';for(const el of grid.querySelectorAll('[data-asset-id]'))el.onclick=()=>applyMedia(assets.find(a=>a.id===el.dataset.assetId),target);}catch(error){const grid=$('#asset-grid');if(grid)grid.textContent=error.message;}}
async function uploadMedia(file){
 if(!file||!activeMediaTarget)return;if(!editable()){toast('需要工程编辑权限。','error');return;}if(file.size>100*1024*1024){toast('文件不能超过 100 MiB。','error');return;}
 const target=activeMediaTarget,token=session.room?.token,block=project().pages.find(p=>p.id===target.pageId)?.blocks.find(b=>b.id===target.blockId);if(!block)return;
 const mime=block.type==='pdf'?projectAssetMime(file.name,file.type):block.type==='model'?modelFileMime(file):file.type||({png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',mp4:'video/mp4',webm:'video/webm',ogg:'video/ogg'}[file.name.split('.').at(-1).toLowerCase()]);
 if(block.type==='pdf'?mime!=='application/pdf':!mime||!mime.startsWith(block.type+'/')){toast('请选择与当前内容块相符的文件。','error');return;}
 pendingPageUploads++;const progress=$('#upload-progress'),button=$('#choose-media-file');if(button)button.disabled=true;if(progress)progress.innerHTML=`<span class="spin"></span> 正在上传 ${(file.size/1024/1024).toFixed(2)} MiB…`;
 try{if(!session.isShared){const id=session.activeLocalProjectId,blob=file.slice(0,file.size,mime),asset=await session.putLocalAsset({blob,name:file.name,mime});if(project()?.id===target.projectId){registerLocalMedia(id,{...asset,blob});applyMedia(asset,target);}return;}const res=await fetch(`/api/projects/${encodeURIComponent(target.projectId)}/assets?name=${encodeURIComponent(file.name)}`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':mime},body:file,signal:AbortSignal.timeout(300000)});const body=await res.json();if(!res.ok)throw new Error(body.message||body.error||'上传失败');if(project().id!==target.projectId){toast('媒体已上传到原项目的媒体库。');return;}if(applyMedia(body.asset,target))toast('媒体已上传至项目媒体库。');}catch(error){if(progress?.isConnected)progress.textContent=error.message;else toast(error.message,'error');if(button?.isConnected)button.disabled=false;}finally{pendingPageUploads--;}
}
function applyMedia(asset,target){
 if(!asset||!target||activeMediaTarget!==target||!$('#wiki-modal[open] #choose-media-file')||project().id!==target.projectId||session.room?.token!==target.token||!editable())return;
 const block=project().pages.find(p=>p.id===target.pageId)?.blocks.find(b=>b.id===target.blockId);
 if(!block||block.type!==target.type||block.url!==target.url||block.assetId!==target.assetId){
  toast('原内容块已被移除或更换，上传文件仍保留在媒体库。');closeModal();return;
 }
 const patch={url:asset.url,assetId:asset.id||'',alt:(block.type==='model'||block.type==='pdf'?'':block.alt)||asset.name||''};
 if(commit([{kind:'block:update',pageId:target.pageId,id:target.blockId,patch,expected:{url:block.url,assetId:block.assetId}}])){
  closeModal();render({force:true});return true;
 }
}
async function importMindmapFile(file){
 if(!editable())return;const origin=captureResourceSession(session);
 try{
  if(file.size>MINDMAP_LIMITS.archiveBytes)throw new Error('脑图文件不能超过 16 MiB');
  const parsed=await parseMindmapFile(await file.arrayBuffer(),{filename:file.name});
  if(!matchesResourceSession(session,origin)||!editable())throw new Error('工作空间或编辑权限已改变，请重新导入。');
  const pageTitle=file.name.replace(/\.[^.]+$/,'').slice(0,160)||'导入脑图',preview=prepareMindmapImport(project(),parsed,{pageTitle});
  const warnings=(parsed.warnings||[]).map(w=>w.message||String(w)),nodes=parsed.documents.reduce((n,d)=>n+d.graph.nodes.length,0);
  modal('导入脑图',`1 个页面 · ${parsed.documents.length} 张图表 · ${nodes} 个节点`,`${warnings.length?`<div class="hint-note">${warnings.map(esc).join('<br>')}</div>`:''}<div class="recent-list">${preview.documents.map(d=>`<div class="recent-row">${icon('nodes',18)}<span><strong>${esc(d.name)}</strong><small>${d.graph.nodes.length} 个节点 · ${d.graph.edges.length} 条关系</small></span></div>`).join('')}</div><div class="modal-actions"><button class="button quiet" data-modal-close>取消</button><button class="button primary" id="confirm-mindmap-import">导入为页面与图表</button></div>`);
  const confirm=$('#confirm-mindmap-import'),isCurrent=captureResourceModal(confirm,session,()=>location.hash);
  confirm.onclick=async()=>{
   if(!isCurrent()||confirm.disabled)return;
   confirm.disabled=true;
   try{
    if(!editable())throw new Error('编辑权限已改变，请重新导入。');
    const plan=prepareMindmapImport(project(),parsed,{pageTitle});
    const saved=await commitAutomation({session,ops:plan.ops});
    if(!isCurrent())return;
    closeModal();
    if(saved.status==='saved'){state.mode='read';navigatePage(plan.result.pageIds[0]);toast(`已导入 ${parsed.documents.length} 张脑图`);}
    else toast('导入已提交，正在等待保存确认，请勿重复导入。');
   }catch(error){if(isCurrent()){toast(error.message,'error');confirm.disabled=false;}}
  };
 }catch(error){toast(`导入未完成：${error.message}`,'error');}
}
async function importSpreadsheetFile(file){
 if(!editable())return;const origin=captureResourceSession(session);
 modal('导入电子表格','',`<p data-spreadsheet-import-loading role="status">正在读取 ${esc(file.name)}…</p>`);const loading=$('[data-spreadsheet-import-loading]');
 const isCurrent=captureResourceModal(loading,session,()=>location.hash);
 try{
  const {resource,warnings}=await prepareWorkbookFileImport(file);
  if(!isCurrent()||!editable())return;
  confirmWorkbookImport(resource,origin,warnings,file.name);
 }catch(error){if(isCurrent())loading.textContent=error.message;}
}
function confirmWorkbookImport(resource,origin,warnings=[],fileName=resource.name){
 const page=currentPage(),current=page&&(!page.kind||page.kind==='document')?page:null;
 const notices=warnings.length?`<ul class="hint-note">${warnings.map(warning=>`<li>${esc(warning)}</li>`).join('')}</ul>`:'';
 modal('导入电子表格','',`<p>${esc(fileName)} · ${resource.workbook.sheets.length} 个工作表</p>${notices}<label class="field"><span>保存位置</span><select id="spreadsheet-import-target"><option value="new">新建表格页面</option><option value="resource">独立资料</option>${current?`<option value="current">嵌入当前页面：${esc(current.title)}</option>`:''}</select></label><p class="form-error" role="alert" id="spreadsheet-import-error"></p><div class="modal-actions"><button class="button quiet" data-modal-close>取消</button><button class="button primary" id="spreadsheet-import-confirm">导入</button></div>`);
 const trigger=$('#spreadsheet-import-confirm'),importTarget=$('#spreadsheet-import-target'),importError=$('#spreadsheet-import-error');trigger.onclick=async()=>{if(trigger.disabled)return;const isCurrent=captureResourceModal(trigger,session,()=>location.hash);trigger.disabled=true;try{
  if(!matchesResourceSession(session,origin)||!editable())throw new Error('工程或权限已改变，请重新导入。');
  const target=importTarget.value;
  const {operations,pageId}=prepareWorkbookImportPlacement(project(),resource,{target,pageId:current?.id});
  const saved=await commitAutomation({session,ops:operations,commit});
  if(!isCurrent()||!matchesResourceSession(session,origin))return;closeModal();
  if(saved.status!=='saved'){toast('表格已提交，正在等待保存确认，请勿重复导入。');return;}
  if(pageId){state.mode=target==='current'?'edit':'read';navigatePage(pageId);}else navigateResource('resource:'+resource.id);
 }catch(error){if(isCurrent()){importError.textContent=error.message;trigger.disabled=false;}}};
}
function confirmStandaloneImport(resource,origin,warnings=[],missingAssetIds=[],imageSources){
 if(resource.type==='spreadsheet')return confirmWorkbookImport(resource,origin,warnings);
 const label={smartTable:'智能表格',spreadsheet:'电子表格',plot:'函数绘图',webgl:'渲染预览',extension:'扩展资料',visualBoard:'视觉白板'}[resource.type];
 const notices=warnings.length?`<ul class="hint-note">${warnings.map(warning=>`<li>${esc(warning)}</li>`).join('')}</ul>`:'';
 modal('导入'+label,'',`<p>${esc(resource.name)}</p>${notices}<p class="form-error" role="alert" id="resource-import-error"></p><div class="modal-actions"><button class="button quiet" data-modal-close>取消</button><button class="button primary" id="confirm-resource-import">导入为独立资料</button></div>`);
 const button=$('#confirm-resource-import'),importError=$('#resource-import-error');button.onclick=async()=>{if(button.disabled)return;const isCurrent=captureResourceModal(button,session,()=>location.hash);button.disabled=true;try{
  if(!matchesResourceSession(session,origin)||!editable())throw new Error('工程或权限已改变，请重新导入。');
  const result=await commitAutomation({session,ops:[{kind:'resource:add',resource}],commit:(ops,context)=>
   commit(ops,missingAssetIds.length?{...context,importedMissingAssetIds:missingAssetIds,importedImageSources:imageSources}:context)});
  if(!isCurrent()||!matchesResourceSession(session,origin))return;closeModal();
  if(result.status!=='saved'){toast('资料已提交，正在等待保存确认，请勿重复导入。');return;}
  navigateResource('resource:'+resource.id);
 }catch(error){if(isCurrent()){importError.textContent=error.message;button.disabled=false;}}};
}
async function importFiles(files,{asResource=false,targetPageId,afterId}={}){
 if(!files.length)return;
 if(files.length===1&&!/\.(md|markdown)$/i.test(files[0].name))return importFile(files[0]);
 const origin=captureResourceSession(session),route=location.hash;
 if(!editable())return;
 try{
  const entries=await readMarkdownFiles(files);
  if(!matchesResourceSession(session,origin)||route!==location.hash||!editable())throw Error('页面、工程或编辑权限已改变，请重新导入。');
  const useResource=asResource||!entries.some(isMarkdownSnapshot);
  const plan=useResource?planMarkdownResources(entries,project(),{targetPageId,afterId}):prepareMarkdownFiles(entries,project());
  if(plan.references)confirmMarkdownResources(plan,asResource?null:entries);
  else confirmProjectContentsImport(plan);
 }catch(error){toast('导入未完成。'+error.message,'error');}
}
async function importFile(file){if(!file)return;
 const origin=captureResourceSession(session);
 if(editable() && /\.zip$/i.test(file.name)){
  const getAssetSession=assetSessionReader();
  try{
   let zip;
   const portableMaterial=/\.material\.zip$/i.test(file.name);
   if(portableMaterial||/\.zip$/i.test(file.name)&&file.size<=100*1024*1024){
    const {openPortableZip}=await import('./core/portable-archive.js');
    zip=portableMaterial?await openPortableZip(file,{maxEntries:4096}):
      await openPortableZip(file,{maxBytes:100*1024*1024,maxEntries:4096,allowDirectories:true}).catch(()=>null);
   }
   if(!editable()||!matchesResourceSession(session,origin)||!getAssetSession())return;
   if(portableMaterial&&!zip.entries.has('material.json'))throw Error('材质资料包缺少 material.json');
   if(zip?.entries.has('material.json')){
    const {importMaterialBundle}=await import('./material-workspace.js');
    const item=await importMaterialBundle(zip,getAssetSession);
    if(getAssetSession())confirmStandaloneImport(createResource('webgl',item),origin,[]);
    return;
   }
  }catch(error){toast(error.message,'error');return;}
 }
 if(/\.(js|html?|webgl|json)$/i.test(file.name)){
  if(!editable())return;
  const canOpen=captureResourceCreateDialog();
  try{
   if(file.size>8*1024*1024)throw new Error('资料文件不能超过 8 MiB。');
   const warnings=[],resource=parseStandaloneResourceFile(file.name,await file.text(),{onWarning:warning=>warnings.push(warning)});
   if(!canOpen())return;
   if(resource){
    if(resource.type==='visualBoard'){
     const repository=origin.shared?{async listAssetMetadata(id){
      const response=await fetch('/api/projects/'+encodeURIComponent(id)+'/assets',{headers:{Authorization:'Bearer '+session.room.token}});
      if(!response.ok)throw new Error('读取项目媒体失败，请检查连接和访问权限。');
      return (await response.json()).assets;
     }}:session.localRepository;
     await checkBoardImport(resource,repository,origin.shared?origin.projectId:origin.localId);
    }
    const prepared=origin.shared?{resource}:await prepareLocalSmartTableImport(resource,session.localRepository,origin.localId,{directory:session.isDirectoryProject});
    if(!canOpen())return;
    if(prepared.warning)warnings.push(prepared.warning);
    confirmStandaloneImport(prepared.resource,origin,warnings,prepared.missingAssetIds,prepared.imageSources);
    return;
   }
  }
  catch(error){toast(`导入未完成：${error.message}`,'error');return;}
 }
 if(/\.(xlsx|xls|et|csv|tsv|ods)$/i.test(file.name)){await importSpreadsheetFile(file);return;}
 if(/\.(xmind|mm|opml|txt)$/i.test(file.name)){await importMindmapFile(file);return;}
 if(/\.zip$/i.test(file.name)){flushDrafts();projectManager.import(file);return;}
 if(!editable())return;
 try{
  if(file.size>8*1024*1024)throw new Error('资料文件不能超过 8 MiB。');
  const source=await file.text();
  if(!matchesResourceSession(session,origin))throw new Error('工作空间已切换，请重新导入。');
  if(/\.json$/i.test(file.name)&&/"rootTopic"\s*:/.test(source)){await importMindmapFile(file);return;}
  const isJson=/\.json$/i.test(file.name);
  const imported=isJson?prepareProjectImport(JSON.parse(source),project()):prepareMarkdownFiles([{text:source,name:file.name}],project());
  applyOperations(project(),imported.ops);
  confirmProjectContentsImport(imported);
 }catch(error){toast(`导入未完成。${error.message}`,'error');}
}

function confirmMarkdownResources(plan,workspaceFiles){
 const {pages,references,targetPageId,conflicts,ops,revision}=plan;
 checkMarkdownCreation(ops);
 const link=!!targetPageId,graph=plan.firstDocumentId;
 const added=pages.length+plan.documents.filter(d=>d.markdownFile).length,reused=references.length-added;
 const linkLabel=references.every(r=>r.graph)?'图表':references.every(r=>!r.graph)?'页面引用':'引用';
 const summary=[added?'新增 '+added+' 份':'',reused?'复用 '+reused+' 份':'',link?'插入 '+references.length+' 个'+linkLabel:graph&&!references[0].graph?'保留图表和正文':''].filter(Boolean).join(' · ');
 const dialog=modal(graph&&references.length===1?'导入图表':'Markdown 资料',summary,
  '<section data-resource-library-disabled>'+markdownImportList(plan)+plan.warnings.map(w=>'<p class="hint-note">'+esc(w)+'</p>').join('')+
  '<p role="status" data-import-save-status></p><p role="alert" class="form-error"></p><div class="modal-actions">'+
  (workspaceFiles?'<button class="button quiet" data-as-ordinary-page>作为普通页面导入…</button>':'')+
  '<button class="button quiet" data-modal-close>取消</button><button class="button primary" id="confirm-import">'+
  (conflicts.length?(link?'另建并引用':'确认另建'):link?'插入'+linkLabel:references.length===1&&graph?(added?'导入并打开图表':'打开已有图表'):added?'导入资料':'打开已有文档')+'</button></div></section>');
 const button=dialog.querySelector('#confirm-import'),isCurrent=captureResourceModal(button,session,()=>location.hash);
 if(workspaceFiles)dialog.querySelector('[data-as-ordinary-page]').onclick=()=>{
  if(!isCurrent()||button.disabled||!editable())return;
  try{confirmProjectContentsImport(prepareMarkdownFiles(workspaceFiles,project()));}
  catch(error){dialog.querySelector('[role=alert]').textContent=error.message;}
 };
 button.onclick=async()=>{
  if(!isCurrent()||button.disabled)return;
  try{
   if(!editable()||project().revision!==revision||link&&currentPage()?.id!==targetPageId)throw Error('工程或权限已变化，请重新导入。');
   checkMarkdownCreation(ops);
   button.disabled=true;
   dialog.querySelector('[data-import-save-status]').textContent='正在等待保存确认…';
   flushDrafts();
   const saved=ops.length?await commitAutomation({session,ops,commit}):{status:'saved'};
   if(!isCurrent())return;
   closeModal();
   if(saved.status!=='saved'){toast('已提交，正在等待保存确认，请勿重复操作。');return;}
   if(link||state.homeEditing||typedPageController?.isDirty()||typedPageController?.isBusy())render({force:true});
   else if(graph)void openPageGraph(graph).catch(error=>toast(error.message,'error'));
   else {state.mode='read';navigatePage(references[0].id);}
   toast(link?linkLabel+'已插入。':added?'Markdown 资料已导入。':'已复用已有资料。');
  }catch(error){if(isCurrent()){button.disabled=false;dialog.querySelector('[data-import-save-status]').textContent='';dialog.querySelector('[role=alert]').textContent=error.message;}}
 };
}

function confirmProjectContentsImport(imported){
 const previews=imported.pages.slice(0,8).map(page=>`<div class="recent-row">${renderPageIcon(page.icon)}<span><strong>${esc(page.title)}</strong><small>${page.blocks.length} 个内容块</small></span></div>`).join('');
 const extras=[...(imported.resources||[]),...imported.documents].slice(0,Math.max(0,8-imported.pages.length)).map(item=>`<div class="recent-row">${icon('file',16)}<span><strong>${esc(item.name)}</strong></span></div>`).join('');
 const dialog=modal('导入资料',`将新增 ${importSummary(imported)}，保留当前项目已有内容。`,
  `${imported.warnings?.length?`<div class="hint-note">${imported.warnings.map(esc).join('<br>')}</div>`:''}
  <div class="recent-list">${previews}${extras}</div>
  ${imported.hasHome?'<label class="check-row"><input type="checkbox" id="import-home-layout">同时导入首页布局（替换当前首页）</label>':''}
  <p role="status" data-import-save-status></p><p class="form-error" role="alert" data-import-save-error></p>
  <div class="modal-actions"><button class="button quiet" data-modal-close>取消</button><button class="button primary" id="confirm-import">导入到项目</button></div>`);
 const confirm=dialog.querySelector('#confirm-import'),home=dialog.querySelector('#import-home-layout');
 const status=dialog.querySelector('[data-import-save-status]'),failure=dialog.querySelector('[data-import-save-error]');
 const isCurrent=captureResourceModal(confirm,session,()=>location.hash);
 confirm.onclick=async()=>{
  if(confirm.disabled||!isCurrent())return;
  failure.textContent='';
  try{
   if(!editable())throw new Error('编辑权限已改变，请重新导入。');
   const withHome=home?.checked;
   if(withHome&&homeUploads?.hasPendingUploads())throw new Error('首页媒体正在上传，完成后再导入布局。');
   if(withHome&&homeDraftDirty(state.homeDraft))throw new Error('首页有未保存修改，请先保存或取消后再导入布局。');
   const ops=withHome&&imported.homeOperation?[...imported.ops,imported.homeOperation]:imported.ops;
   confirm.disabled=true;if(home)home.disabled=true;
   status.textContent='正在等待保存确认…';
   flushDrafts();
   const saved=await commitAutomation({session,ops});
   if(!isCurrent())return;
   closeModal();
   if(saved.status==='saved'){
    if(typedPageController?.isDirty()||typedPageController?.isBusy()||state.homeEditing)render({force:true});
    else if(imported.pages[0]){state.mode='read';navigatePage(imported.pages[0].id);}
    else if(imported.resources?.[0])navigateResource('resource:'+imported.resources[0].id);
    else if(imported.documents?.[0])void openPageGraph(imported.documents[0].id).catch(error=>toast(error.message,'error'));
    else render({force:true});
    toast('资料已导入。');
   }else toast('导入已提交，正在等待保存确认，请勿重复导入。');
  }catch(error){
   if(!isCurrent())return;
   status.textContent='';failure.textContent=error.message;confirm.disabled=false;if(home)home.disabled=false;
  }
 };
}
function draftRecovery(){
 const entries=Object.entries(state.drafts).filter(([,draft])=>draft.conflict), records=otherEditorDrafts();
 const fieldLabels={title:'页面标题',summary:'页面摘要',icon:'图标',cover:'页面色彩',tags:'标签',content:'内容',caption:'说明文字',alt:'图片替代文字',language:'代码语言'};
 const label=draft=>project().pages.find(page=>page.id===draft.pageId)?.title||'原页面已删除';
 const summary=record=>record.kind==='home'?record.value.value?.title||'首页布局'
  :Object.values(record.value).map(draft=>label(draft)+' · '+(fieldLabels[draft.field]||draft.field)).join('，');
 const origin=captureResourceSession(session);
 const recovery=records.map((record,index)=>`<section class="recovery-item"><strong>${esc(summary(record))}</strong>
  ${record.updatedAt?`<small>${esc(new Date(record.updatedAt).toLocaleString('zh-CN'))}</small>`:''}
  <div class="modal-actions"><button class="button quiet small" data-export-editor-draft="${index}">导出草稿</button><button class="button primary small" data-restore-editor-draft="${index}" ${editable()?'':'disabled'}>恢复副本</button></div></section>`);
 const conflicts=entries.map(([,draft],index)=>`<section class="recovery-item">
  <label class="field"><span>${esc(label(draft))} · ${esc(fieldLabels[draft.field]||draft.field)}</span>
  <textarea readonly rows="5">${esc(typeof draft.value==='string'?draft.value:JSON.stringify(draft.value))}</textarea></label>
  <div class="modal-actions"><button class="button quiet small" data-copy-draft="${index}">复制</button><button class="button outline small" data-discard-draft="${index}">采用远端版本</button><button class="button primary small" data-save-draft="${index}" ${currentPage()&&editable()?'':'disabled'}>另存为新块</button></div></section>`);
 const dialog=modal('查看草稿','恢复副本会把选中的版本载入当前标签。遇到内容冲突时可导出或另存。',
  [...recovery,...conflicts].join('')||'<p class="hint-note">当前没有待恢复草稿。</p>',{wide:true});
 for(const button of dialog.querySelectorAll('[data-export-editor-draft]'))button.onclick=()=>{
  const record=records[Number(button.dataset.exportEditorDraft)];
  downloadFile(`${fileName(project().name)}_编辑草稿.json`,JSON.stringify({projectId:currentProjectId,kind:record.kind,draft:record.value},null,2),'application/json');
 };
 for(const button of dialog.querySelectorAll('[data-restore-editor-draft]'))button.onclick=()=>{
  if(!matchesResourceSession(session,origin)||!editable())return;
  const record=records[Number(button.dataset.restoreEditorDraft)];
  const store=record.kind==='home'?homeDrafts:fieldDrafts;
  if(store.read(currentProjectId,record.writer)?.raw!==record.raw){toast('草稿已更新，请重新选择。','error');draftRecovery();return;}
  const snapshot=session.authoritative||project();
  if(record.kind==='home'){
   if(homeDraftDirty(state.homeDraft)||state.homeDraft?.pending){toast('当前标签还有首页草稿，请先处理。','error');return;}
   const restored=beginHomeDraft(currentProjectId,snapshot.home||createDefaultHome(),{...record.value,pending:null,pendingId:undefined});
   if(!writeEditorDraft(homeDrafts,restored))return;
   if(record.writer==='legacy'&&homeDrafts.read(currentProjectId,draftWriter))homeDrafts.discard(currentProjectId,record);
   state.homeDraft=restored;closeModal();navigate('home');editHome();return;
  }
  const collision=Object.keys(record.value).some(key=>Object.hasOwn(state.drafts,key));
  if(collision){toast('当前标签已有相同字段的草稿，请先保存或导出。','error');return;}
  const fields=Object.fromEntries(Object.entries(record.value).map(([key,value])=>[key,{...value,pending:null}]));
  const restored=reconcileDrafts({...state.drafts,...fields},snapshot);
  if(!writeEditorDraft(fieldDrafts,restored))return;
  if(record.writer==='legacy'&&fieldDrafts.read(currentProjectId,draftWriter))fieldDrafts.discard(currentProjectId,record);
  state.drafts=restored;closeModal();render({force:true});
 };
 for(const button of dialog.querySelectorAll('[data-copy-draft]'))button.onclick=()=>copyText(String(entries[Number(button.dataset.copyDraft)][1].value));
 for(const button of dialog.querySelectorAll('[data-discard-draft]'))button.onclick=()=>{
  delete state.drafts[entries[Number(button.dataset.discardDraft)][0]];persistDrafts();closeModal();render({force:true});
 };
 for(const button of dialog.querySelectorAll('[data-save-draft]'))button.onclick=()=>{
  const [key,draft]=entries[Number(button.dataset.saveDraft)],page=currentPage();if(!page)return;
  const block=createBlock('markdown',{content:String(draft.value)});
  if(commit([{kind:'block:add',pageId:page.id,block}],{kind:'wiki-recovery-copy',projectId:project().id,...fieldDraftSubmission(key,draft)})){
   closeModal();render({force:true});toast('正在另存草稿，确认保存后会移除冲突提示。');
  }
 };
}
function expandDiagram(blockId){const resource=currentResource(),block=currentPage()?.blocks.find(b=>b.id===blockId)||(resource?.block?.id===blockId?resource.block:null);if(block)openDiagramPreview(block,project());}
function help(){modal('使用指南',`络简 ${APP_VERSION} · 局域网项目资料库`,`<div class="markdown-body"><h3>给编辑者</h3><p>打开任意已有页面，点击「编辑此页」即可多次修改；阅读者可按当前访问设置切换为编辑身份。点击或拖动右侧组件栏添加正文、图片、图表、表格等内容。拖动已有块的六点手柄，左右落点自动并排，上下落点插入整行，空槽按可用宽度适配。双击标题、正文或图注直接修改。右侧面板可调整文字格式、切换 Markdown 源码和选择列宽。页面文字在输入停顿后自动提交，首页要点击「保存首页」。</p><h3>给阅读者</h3><p>在阅读视图中浏览正文、页内目录和媒体。使用 Ctrl/⌘ + K 搜索，点击星标收藏页面，沿着链接和反向链接继续阅读。</p><h3>图表仍然自由编辑</h3><p>图表块引用项目图文档。双击图表画布空白或标题栏，也可从资料打开图表或点击「编辑图表」；返回时保留来源页面的编辑状态。从指定 pin 拖到目标 pin，移动节点也会保留连接位置；双击节点直接修改文字。图表“放大查看”进入全屏画布，可缩放和拖动，按 Esc 退出。返回项目页面后显示新的布局。</p><h3>协作与保存</h3><p>本机演示只属于当前浏览器。服务器工程支持密码保护、免密预览和完全免密；访问设置可在工作空间或分享窗口调整。上传媒体和页面由局域网服务器保存。在工作空间项目管理中选择“下载项目”，可以将页面、图表和媒体一起保存为 ZIP。通过“导入项目 ZIP”核对备份并选择访问模式，可整体恢复为一个新项目。</p><h3>遇到修改冲突</h3><p>页面正文尝试合并同时输入的文字。无法自动合并时，请核对远端内容，再恢复草稿或另存副本。</p></div><div class="modal-actions"><button class="button primary" data-modal-close>关闭</button></div>`,{wide:true});}
function contextResource(block,{pageId,homeModuleId}={}){
 const kind=block.type==='diagram'?'graph':block.type;
 if(!['graph','spreadsheet','smartTable','plot','webgl'].includes(kind))return null;
 if(kind==='graph'&&block.docId)return {id:'graph:'+block.docId,kind,projectId:project().id,docId:block.docId};
 if(block.resourceId)return {id:'resource:'+block.resourceId,kind,projectId:project().id,resourceId:block.resourceId};
 return {id:pageId?`page:${pageId}:${block.id}`:`home:${homeModuleId}:${block.id}`,kind,projectId:project().id,blockId:block.id,...(pageId?{pageId}:{homeModuleId})};
}
function changeHomeFromMenu(operation){
 if(!canvasResizable()||state.route!=='home')throw new Error('首页编辑状态已改变。');
 changeTrackedHomeDraft(changeHomeDraft(state.homeDraft,applyHomeEdit(state.homeDraft.value,operation)));
 if(operation.kind==='remove'&&state.selectedHomeModuleId===operation.id)state.selectedHomeModuleId='';
 persistHomeDraft();render({force:true});
}
async function resetComponentSize(id){
 const request=createResizeRequest(resizeItems(),id,{span:12,height:null},placementContext());if(!request)return;
 state.resizePending=true;
 try{await resizeCanvasComponent(request);}finally{state.resizePending=false;render({force:true});}
}
function resolveWikiContextMenu(target){
 if(!hasProjectSnapshot(session)||!target?.closest||target.closest('dialog,.resource-library,.diagram-viewer'))return null;
 const tree=target.closest('[data-tree-page]'),element=target.closest('.wiki-block[data-block]'),homeElement=target.closest('[data-home-module]');
 if(!tree&&!element&&!homeElement&&!target.closest('#main-content,#topbar,#sidebar'))return null;
 const origin=captureResourceSession(session),view=placementContext(),navigationPageId=state.pageId;
 const targetPageId=tree?.dataset.treePage||currentPage()?.id||'',blockId=element?.dataset.block||'',homeModuleId=homeElement?.dataset.homeModule||'';
 const source={targetPageId,blockId,homeModuleId,navigationPageId,route:state.route};
 const isCurrent=()=>matchesResourceSession(session,origin)&&state.route===view.route&&state.pageId===navigationPageId&&placementViewVersion===view.viewVersion&&(!targetPageId||project().pages.some(page=>page.id===targetPageId&&!page.archived));
 const items=[],entry=(id,label,run,extra={})=>items.push({id,label,run,...extra}),mutable=()=>editable()&&!projectManager.busy&&!richEditorOpen&&!state.placementDragging&&!state.placementPending&&!state.resizing&&!state.resizePending&&![...composingFields.values()].some(el=>el.isConnected);
 const viewedResource=!tree&&state.route==='resource'&&target.closest('#main-content,#topbar')?currentResource()?.record:null;
 if(viewedResource&&editable()){
  const stillViewing=()=>isCurrent()&&mutable()&&currentResource()?.record.id===viewedResource.id;
  if(viewedResource.kind==='visualBoard'&&!viewedResource.pageId)entry('rename-resource','重命名资料…',renameCurrentResource,{enabled:stillViewing});
  entry('delete-resource','删除资料…',()=>resourceAccess?.remove(viewedResource,{isCurrent:stillViewing}),{danger:true,enabled:stillViewing});
 }
 const page=project().pages.find(p=>p.id===targetPageId&&!p.archived);
 const label=tree?'页面操作':viewedResource?'资料操作':homeModuleId?'首页组件操作':blockId?'组件操作':'页面操作';
 if(!tree&&editable()){
  if(state.route==='home')entry('toggle-page-edit',state.homeEditing?'完成编辑':'进入编辑',state.homeEditing?saveHome:editHome,{enabled:()=>mutable()&&!state.homeDraft?.pending&&!state.homeDraft?.conflict&&!homeUploads?.hasPendingUploads()});
  else if(page&&(!page.kind||page.kind==='document'))entry('toggle-page-edit',state.mode==='edit'?'完成编辑':'进入编辑',state.mode==='edit'?finishPageEditing:editCurrentPage,{enabled:mutable});
 }
 if(tree&&page){
  entry('open-page','打开页面',()=>navigatePage(page.id));
  if(session.writable&&manages(page.id)){entry('page-settings','页面设置…',()=>pageSettings(page.id),{enabled:mutable});entry('child-page','新建子页面…',()=>newPageModal(page.id),{enabled:mutable});}
  if(wpsLevel(page.id))entry('page-share','分享页面…',()=>projectManager.permissions(page.id));
  if(wpsLevel(page.id)==='manager')entry('page-versions','页面版本…',()=>projectManager.permissions(page.id,true));
  entry('page-link','复制页面链接',()=>copyText(readingLink(page.id),'页面链接已复制'));
  entry('export-page',page.kind==='board'?'导出白板 JSON':'导出 Markdown',()=>exportPage(project().pages.find(p=>p.id===page.id)));
  if(page.kind==='board')entry('export-markdown','导出 Markdown',()=>exportMarkdown({page}));
  if(session.writable&&manages(page.id))entry('store-page','归档文档',()=>confirmStorePage(page.id),{enabled:mutable});
  entry('more-page','更多页面操作…',()=>pageMenu(page.id));
 }else if(homeModuleId){
  const home=state.homeEditing&&state.homeDraft?state.homeDraft.value:project().home||createDefaultHome(),module=home.modules.find(item=>item.id===homeModuleId);if(!module)return null;
  const record=module.block&&contextResource(module.block,{homeModuleId});
  if(record)entry('open-resource','打开资料',()=>openResourceSource(record));
  if(module.block?.type==='diagram')entry('preview-graph','放大查看关系图',()=>openDiagramPreview(module.block,project()));
  if(editable())entry('edit-home-module','编辑此组件',()=>{if(!state.homeEditing)editHome();return homeController?.editComponent(homeModuleId);},{enabled:mutable});
  if(state.homeEditing&&editable()){
   entry('reset-size','恢复整行和自动高度',()=>resetComponentSize(homeModuleId),{enabled:()=>mutable()&&canvasResizable()});
   const index=home.modules.findIndex(item=>item.id===homeModuleId);
   entry('move-up','上移组件',()=>changeHomeFromMenu({kind:'move',id:homeModuleId,toIndex:index-1}),{enabled:()=>mutable()&&index>0&&canvasResizable()});
   entry('move-down','下移组件',()=>changeHomeFromMenu({kind:'move',id:homeModuleId,toIndex:index+1}),{enabled:()=>mutable()&&index<home.modules.length-1&&canvasResizable()});
   if(!['search','pages','recent','tags'].includes(module.type))entry('remove-module','删除组件',()=>changeHomeFromMenu({kind:'remove',id:homeModuleId}),{danger:true,enabled:()=>mutable()&&canvasResizable()});
  }
 }else if(blockId&&page){
  const block=page.blocks.find(item=>item.id===blockId);if(!block)return null;
  const record=contextResource(block,{pageId:page.id});
  if(record)entry('open-resource','打开资料',()=>openResourceSource(record));
  if(block.type==='diagram')entry('preview-graph','放大查看关系图',()=>openDiagramPreview(block,project()));
  if(editable())entry('edit-block','编辑此组件',()=>{if(state.mode!=='edit')editCurrentPage();return editPageComponent(blockId);},{enabled:mutable});
  if(state.mode==='edit'&&editable()){
   entry('duplicate-block','复制组件',()=>blockAction('duplicate',blockId),{enabled:mutable});
   entry('insert-after','在下方添加组件',()=>addBlockModal(blockId),{enabled:mutable});
   entry('reset-size','恢复整行和自动高度',()=>resetComponentSize(blockId),{enabled:mutable});
   entry('remove-block','删除组件',()=>blockAction('remove',blockId),{danger:true,enabled:mutable});
  }
  entry('copy-block-link','复制组件链接',()=>{const url=new URL(readingLink(page.id));url.searchParams.set('focusBlock',blockId);copyText(url.href,'组件链接已复制');});
 }else{
  if(state.route==='home'&&editable()){
   if(state.homeEditing){entry('components','显示所有组件',()=>homeController?.select(''));entry('cancel-home','取消首页编辑',cancelHome,{enabled:()=>mutable()&&!state.homeDraft?.pending});}
  }else if(page){
   if(page.kind==='spreadsheet'&&editable())entry('save-sheet','保存表格',()=>typedPageController?.save(),{enabled:()=>mutable()&&!typedPageController?.isBusy()});
   else if((!page.kind||page.kind==='document')&&state.mode==='edit'&&editable())entry('components','显示所有组件',clearBlockSelection,{enabled:mutable});
   if(wpsLevel(page.id))entry('page-share','分享页面…',()=>projectManager.permissions(page.id));
  if(wpsLevel(page.id)==='manager')entry('page-versions','页面版本…',()=>projectManager.permissions(page.id,true));
  entry('page-link','复制页面链接',()=>copyText(readingLink(page.id),'页面链接已复制'));entry('export-page',page.kind==='board'?'导出白板 JSON':'导出 Markdown',()=>exportPage(page));
   if(page.kind==='board')entry('export-markdown','导出 Markdown',()=>exportMarkdown({page}));
  }
  if(editable()){
   entry('new-page','新建普通页面…',()=>newPageModal(),{enabled:mutable});
   entry('new-spreadsheet-page','新建表格页面…',()=>newPageModal(null,'spreadsheet'),{enabled:mutable});
   entry('new-smart-table-page','新建智能表格页面…',()=>newPageModal(null,'smartTable'),{enabled:mutable});
   entry('new-board-page','新建白板页面…',()=>newPageModal(null,'board'),{enabled:mutable});
  }
 }
 if(items.length)items.push('divider');
 if(canExportRenderPage(page))entry('export-prototype-page','导出页面和渲染资料',()=>exportPrototypePage(page.id));
 entry('resources','打开资料库',()=>resourceAccess?.open(),{shortcut:'B'});
 entry('search','搜索项目',searchModal,{shortcut:'Ctrl/⌘ K'});
 return {label,source,isCurrent,items};
}
const actions={'show-library':()=>resourceAccess?.open(),'import-markdown':chooseMarkdown,'import-board-markdown':openPageFileImport,'export-markdown':()=>exportMarkdown(state.route==='resource'?{resource:true}:{page:currentPage()}),'remove-selection':removeSelectedComponents,'clear-block-selection':clearBlockSelection,'new-smartTable':()=>newResourceModal('smartTable'),'new-spreadsheet':()=>newResourceModal('spreadsheet'),plots:()=>navigate('plots'),webgl:()=>navigate('webgl'),'new-plot':()=>newInteractivePage('plot'),'new-webgl':()=>newInteractivePage('webgl'),'restore-demo':()=>projectManager.openDemo(true),'new-graph':newGraphModal,profile:profileModal,'edit-home':editHome,home:()=>navigate('home'),bookmarks:()=>navigate('bookmarks'),recent:()=>navigate('recent'),archives:()=>navigate('archives'),trash:()=>navigate('trash'),'search-page':()=>{state.query='';state.tag='';state.untagged=false;navigate('search');},search:searchModal,'new-page':()=>newPageModal(),'new-spreadsheet-page':()=>newPageModal(null,'spreadsheet'),'new-smart-table-page':()=>newPageModal(null,'smartTable'),'new-board-page':()=>newPageModal(null,'board'),'append-paragraph':()=>insertPageBlock('markdown'),'add-block':()=>{if(state.mode!=='edit')editCurrentPage();addBlockModal();},'page-menu':()=>pageMenu(),'page-settings':()=>pageSettings(),workspace:workspaceModal,'create-project':createProjectModal,'join-project':()=>session.status==='expired'&&session.room?joinProjectModal(session.room.projectId,session.role):joinProjectModal(),'import-project':()=>{flushDrafts();if(!['idle','failed'].includes(projectImporter.snapshot().phase))importWizard.open();else projectManager.import();},share:shareModal,'export-project':projectBackup,'download-project':downloadProjectModal,'edit-page':editCurrentPage,import:()=>$('#import-file').click(),help,'undo-block':undoBlock,'draft-recovery':draftRecovery,'copy-page-link':()=>copyText(readingLink(),'页面阅读链接已复制'),'toggle-sidebar':()=>document.body.classList.toggle('sidebar-open'),'clear-search':()=>{const input=$('#page-search-input');if(input){state.query=input.value='';refreshSearch();input.focus();}},'start-reading':()=>{const first=listChildren(project())[0];if(first)navigatePage(first.id);},'local-workspace':()=>switchLocalWorkspace('local'),'demo-workspace':()=>switchLocalWorkspace('demo'),'recover-legacy-local':recoverLegacyLocal,'retry-workspace':()=>location.reload(),'add-demo-pages':()=>{if(!editable())return;const used=new Set(project().pages.map(p=>p.id)),pages=demoPages().filter(p=>!used.has(p.id));if(commit(pages.map(page=>({kind:'page:add',page})))){navigate('home');toast('已添加示例页面，可直接修改或移入回收站。');}},bookmark:()=>{const id=currentPage()?.id;if(!id)return;const old=bookmarks();writeStore(bookmarkKey(),old.includes(id)?old.filter(i=>i!==id):[id,...old]);render({force:true});}};


actions['local-project-recoveries']=()=>projectManager.localRecoveries();
actions['save-linked-images']=async()=>{
 if(homeDraftDirty(state.homeDraft)||Object.keys(state.drafts).length||typedPageController?.isDirty()||typedPageController?.isBusy()){
  toast('请先保存当前修改，再收集图片。','warning');return;
 }
 const id=session.activeLocalProjectId;
 try{await session.retryFolderImages();}
 catch(error){if(!session.isShared&&id===session.activeLocalProjectId)toast(error.message,'error');}
};
actions['new-extension']=()=>newResourceModal('extension');
actions['new-visualBoard']=()=>newResourceModal('visualBoard');

// The automation surface drives the same models, dialogs and renderer as manual edits.
const requireAutomation=(condition,code,message)=>{if(!condition)throw wikiAutomationError(code,message);};
const automationPage=id=>{const page=project().pages.find(p=>p.id===(id??state.pageId)&&!p.archived);requireAutomation(page,'ENTITY_NOT_FOUND','页面不存在');return page;};
const automationStore=(key,value)=>requireAutomation(writeStore(key,value),'STORAGE_FAILED','本机存储失败，修改尚未保存');
const storeAutomationDraft=(store,value)=>requireAutomation(writeEditorDraft(store,value),'STORAGE_FAILED','本机存储失败，草稿尚未保存');
const automationHome=()=>({home:project().home||createDefaultHome(),draft:state.homeDraft,editing:state.homeEditing,error:state.homeError});
const automationKeys=keys=>{const selected=keys??Object.keys(state.drafts);for(const key of selected){requireAutomation(Object.hasOwn(state.drafts,key),'ENTITY_NOT_FOUND','草稿不存在');requireAutomation(!state.drafts[key].pending,'SYNC_PENDING','草稿正在保存');}return selected;};
async function automationNavigate(route,pageId){
 if(route==='page'){requireAutomation(pageId,'INVALID_ARGUMENT','打开页面需提供 pageId');automationPage(pageId);}
 const hash=route==='page'?`#/page/${encodeURIComponent(pageId)}`:`#/${route}`;
 if(location.hash===hash){routeFromHash();return;}
 await new Promise((resolve,reject)=>{
  const finish=()=>{if(location.hash!==hash)return;clearTimeout(timer);window.removeEventListener('hashchange',finish);if(state.route===route&&(route!=='page'||state.pageId===pageId))resolve();else reject(wikiAutomationError('ROUTE_FAILED','页面路由未完成更新'));};
  const timer=setTimeout(()=>{window.removeEventListener('hashchange',finish);reject(wikiAutomationError('ROUTE_TIMEOUT','等待页面路由更新超时'));},5000);
  window.addEventListener('hashchange',finish);location.hash=hash;
 });
}
async function automationApplyDrafts({keys}){
 const selected=automationKeys(keys);
 if(!selected.length)return {status:'unchanged',revision:project().revision};
 const entries=selected.map(key=>{const draft=state.drafts[key];requireAutomation(!draft.conflict,'DRAFT_CONFLICT','草稿与远端内容冲突，请先处理冲突');return fieldDraftSubmission(key,draft);});
 const ops=selected.map(key=>draftOperation(state.drafts[key],project()));
 const drafts=state.drafts;
 await checkBrowserAiWrite(session,applyOperations(project(),ops),ops);
 requireAutomation(state.drafts===drafts,'DRAFT_CHANGED','草稿已改变，请重新读取');
 const pending={...state.drafts};
 for(const entry of entries){clearTimeout(timers.get(entry.key));timers.delete(entry.key);pending[entry.key]={...pending[entry.key],pending:entry};}
 storeAutomationDraft(fieldDrafts,pending);state.drafts=pending;
 const context={kind:'wiki-fields',projectId:currentProjectId,draftWriter,entries};
 try{return await commitAutomation({session,ops,enforceAiRules:true,commit:(operations,ack)=>session.commit(operations,{...ack,...context})});}
 catch(error){state.drafts=settleDrafts(state.drafts,{status:'rejected',context,project:project()});persistDrafts();throw error;}
 finally{render({force:true});}
}
async function automationSaveHome(){
 requireAutomation(state.homeDraft&&state.homeEditing,'DRAFT_REQUIRED','请先进入首页编辑');
 requireAutomation(!state.homeDraft.pending,'SYNC_PENDING','首页正在保存');
 requireAutomation(!state.homeDraft.conflict,'DRAFT_CONFLICT','首页草稿与远端内容冲突');
 if(!homeDraftDirty(state.homeDraft)){cancelHome();return {status:'unchanged',revision:project().revision};}
 const draft=state.homeDraft,prepared=prepareHomeCommit(project(),draft);
 await checkBrowserAiWrite(session,applyOperations(project(),prepared.operations),prepared.operations);
 requireAutomation(state.homeDraft===draft,'DRAFT_CHANGED','首页草稿已改变，请重新读取');
 storeAutomationDraft(homeDrafts,prepared.draft);state.homeDraft=prepared.draft;state.homeError='';render({force:true});
 try{return await commitAutomation({session,ops:prepared.operations,enforceAiRules:true,commit:(ops,ack)=>session.commit(ops,{...ack,...prepared.context,draftWriter})});}
 catch(error){state.homeDraft=settleHomeSave(state.homeDraft,{status:'rejected',context:prepared.context,project:project()});state.homeError=error.message;persistHomeDraft();throw error;}
 finally{render({force:true});}
}
window.WenShu=createWikiAutomation({
 session,
 getUiState:()=>({workspaceId:session.workspace?.workspaceId,localKind:session.localKind,route:state.route,pageId:state.pageId,mode:state.mode,query:state.query,tag:state.tag,untagged:state.untagged,selectedBlockId:state.selectedBlockId,selectedBlockIds:[...state.selectedBlockIds],editorPanelExpanded:getEditorPanelExpanded($('#main-content')),collapsed:[...state.collapsed],sidebarOpen:document.body.classList.contains('sidebar-open'),dialogOpen:!!$('#wiki-modal')?.open,previewOpen:!!document.querySelector('.diagram-viewer[open]'),homeEditing:state.homeEditing,draftCount:Object.keys(state.drafts).length,homeDraftDirty:homeDraftDirty(state.homeDraft),canUndo:projectEditHistory.canUndo(),canRedo:projectEditHistory.canRedo()}),
 getDrafts:()=>state.drafts,
 hasHomeDraft:()=>!!state.homeDraft,
 isBusy:()=>!!(typedPageController?.isDirty()||typedPageController?.isBusy()||richEditorOpen||projectManager.busy||state.pointerActive||state.placementDragging||state.placementPending||state.dragPage||document.activeElement?.matches('input,textarea,select,[contenteditable="true"]')||$('#wiki-modal')?.open||document.querySelector('.diagram-viewer[open]')||pendingPageUploads||homeUploads?.hasPendingUploads()||['uploading','checking','committing','uncertain'].includes(projectImporter.snapshot().phase)),
 commit:(ops,context)=>session.commit(ops,context),
 handlers:{
  'ui.navigate':({route,pageId})=>automationNavigate(route,pageId),
 'ui.mode.set':({mode})=>{automationPage();if(mode==='edit'){requireAutomation(editable(),'READ_ONLY','当前会话不允许编辑');editCurrentPage();}else finishPageEditing();},
  'ui.search.set':async({query,tag='',untagged=false})=>{state.query=query;state.tag=untagged?'':tag;state.untagged=untagged;await automationNavigate('search');},
  'ui.bookmarks.get':()=>bookmarks(),
  'ui.bookmarks.set':({pageId,bookmarked})=>{automationPage(pageId);const previous=bookmarks(),next=bookmarked?[...new Set([pageId,...previous])]:previous.filter(id=>id!==pageId);automationStore(bookmarkKey(),next);render({force:true});return next;},
  'ui.recent.get':()=>readStore(recentKey(),[]),
  'ui.recent.clear':()=>{automationStore(recentKey(),[]);render({force:true});return [];},
  'ui.tree.set':({pageId,collapsed})=>{automationPage(pageId);const next=new Set(state.collapsed);if(collapsed)next.add(pageId);else next.delete(pageId);automationStore(session.storageKey('linkweave:wiki-collapsed'),[...next]);state.collapsed=next;renderSidebar();},
  'ui.sidebar.set':({open})=>{document.body.classList.toggle('sidebar-open',open);},
  'ui.block.selectMany':({blockIds})=>{const page=automationPage();requireAutomation(editable(),'READ_ONLY','当前会话不允许编辑');const surface=selectionSurface();requireAutomation(surface?.id==='block','EDIT_MODE_REQUIRED','请先进入页面编辑模式');requireAutomation(blockIds.every(id=>page.blocks.some(block=>block.id===id)),'ENTITY_NOT_FOUND','组件不存在');setComponentSelection(surface,blockIds);},
  'ui.block.select':({blockId})=>{const page=automationPage();requireAutomation(editable(),'READ_ONLY','当前会话不允许编辑');requireAutomation(state.mode==='edit','EDIT_MODE_REQUIRED','请先进入编辑模式');if(blockId!==null)requireAutomation(page.blocks.some(b=>b.id===blockId),'ENTITY_NOT_FOUND','内容块不存在');state.selectedBlockId=blockId||'';render({force:true});sendPresence();},
  'ui.editor.panel.get':()=>({expanded:getEditorPanelExpanded($('#main-content'))}),
  'ui.editor.panel.set':({expanded})=>{automationPage();requireAutomation(editable(),'READ_ONLY','当前会话不允许编辑');requireAutomation(state.mode==='edit','EDIT_MODE_REQUIRED','请先进入编辑模式');setEditorPanelExpanded($('#main-content'),expanded);},
  'ui.drafts.get':({pageId})=>Object.fromEntries(Object.entries(state.drafts).filter(([,draft])=>!pageId||draft.pageId===pageId)),
  'ui.drafts.set':async({pageId,blockId,field,value})=>{
   const page=automationPage(pageId);if(blockId)requireAutomation(page.blocks.some(b=>b.id===blockId),'ENTITY_NOT_FOUND','内容块不存在');
   const target={pageId,blockId:blockId||null,field},key=draftKey(pageId,blockId,field),captured=captureField(state.drafts,project(),target);
   const next=recordFieldInput(state.drafts,captured,value,project());const draft=next[key];
   if(draft){
    requireAutomation(!draft.conflict,'DRAFT_CONFLICT','草稿与远端内容冲突');
    const prior=state.drafts,ops=[draftOperation(draft,project())];
    await checkBrowserAiWrite(session,applyOperations(project(),ops),ops);
    requireAutomation(state.drafts===prior,'DRAFT_CHANGED','草稿已改变，请重新读取');
   }
   clearTimeout(timers.get(key));timers.delete(key);storeAutomationDraft(fieldDrafts,next);state.drafts=next;render({force:true});return {key,draft:state.drafts[key]??null};
  },
  'ui.drafts.apply':automationApplyDrafts,
  'ui.drafts.discard':({keys})=>{const selected=automationKeys(keys),next={...state.drafts};for(const key of selected){clearTimeout(timers.get(key));timers.delete(key);delete next[key];}storeAutomationDraft(fieldDrafts,next);state.drafts=next;render({force:true});return {discarded:selected};},
  'ui.home.edit':async()=>{requireAutomation(editable(),'READ_ONLY','当前会话不允许编辑');await automationNavigate('home');editHome();return automationHome();},
  'ui.home.get':automationHome,
  'ui.home.update':({edit})=>{requireAutomation(state.homeEditing&&state.homeDraft,'DRAFT_REQUIRED','请先进入首页编辑');requireAutomation(!state.homeDraft.pending,'SYNC_PENDING','首页正在保存');requireAutomation(!state.homeDraft.conflict,'DRAFT_CONFLICT','首页草稿与远端内容冲突');const value=applyHomeEdit(state.homeDraft.value,edit,project());applyOperations(project(),[{kind:'home:replace',home:value,expected:state.homeDraft.base}]);const next=changeHomeDraft(state.homeDraft,value);storeAutomationDraft(homeDrafts,next);changeTrackedHomeDraft(next);render({force:true});return automationHome();},
  'ui.home.save':automationSaveHome,
  'ui.home.cancel':()=>{requireAutomation(!state.homeDraft?.pending,'SYNC_PENDING','首页正在保存');cancelHome();return automationHome();},
  'ui.preview.open':async({blockId})=>{const page=automationPage(),block=page.blocks.find(b=>b.id===blockId);requireAutomation(block,'ENTITY_NOT_FOUND','内容块不存在');requireAutomation(['diagram','mermaid'].includes(block.type),'INVALID_ARGUMENT','只有图表内容块可以全屏预览');await openDiagramPreview(block,project());requireAutomation(!document.querySelector('.diagram-viewer-error'),'PREVIEW_FAILED','图表预览未能完成渲染');return {open:true,blockId};},
  'ui.preview.close':()=>{closeDiagramPreview();return {open:false};},
  'ui.dialog.open':async({name})=>{if(['page-settings','page-menu','add-block'].includes(name))automationPage();if(['page-settings','new-page','new-spreadsheet-page','new-smart-table-page','new-board-page','add-block'].includes(name))requireAutomation(editable(),'READ_ONLY','当前会话不允许编辑');const result=await actions[name]();return {dialog:name,open:!result?.cancelled&&!!$('#wiki-modal')?.open,...(result?.cancelled?{cancelled:true}:{})};},
  'ui.dialog.close':()=>{closeModal();return {open:false};},
  'ui.project.local':()=>projectManager.openFirstLocal(),
  'ui.project.demo':()=>projectManager.openDemo(),
  'ui.workspace.get':()=>structuredClone(session.workspace),
  'ui.workspace.refresh':()=>session.refreshWorkspace(),
  'ui.history.undo':()=>travelEditHistory(false,true),
  'ui.history.redo':()=>travelEditHistory(true,true),
 },
});

window.WenShu=withProjectAutomation(window.WenShu,{session,manager:projectManager,isBusy:()=>typedPageController?.isDirty()||typedPageController?.isBusy()||richEditorOpen||!!$('#wiki-modal')?.open||state.pointerActive||state.placementDragging||state.placementPending||state.dragPage||document.activeElement?.matches('input,textarea,select,[contenteditable="true"]'),setSection:(section,collapsed)=>{const key='section:'+section;collapsed?state.collapsed.add(key):state.collapsed.delete(key);writeStore(session.storageKey('linkweave:wiki-collapsed'),[...state.collapsed]);renderSidebar();}});

mountComponentMarquee($('#main-content'),{readSurface:selectionSurface,readSelection:surface=>state[surface.key],writeSelection:setComponentSelection,
 onActive:active=>{state.marqueeActive=active;}});
actions['import-project-folder']=()=>projectManager.openFolder();
document.addEventListener('click',event=>{
 if(event.defaultPrevented||!(event.shiftKey||event.ctrlKey||event.metaKey)||document.querySelector('dialog[open]'))return;
 const surface=selectionSurface(),item=surface&&event.target.closest?.(surface.items);
 if(!item||item.parentElement!==surface.grid)return;
 if(event.target.closest('a,button,input,textarea,select,label,summary,video,iframe,[contenteditable],[data-resize-handle]')&&
   !event.target.closest('[data-block-action="select"]'))return;
 const id=item.dataset[surface.id],ids=state[surface.key];
 event.preventDefault();event.stopImmediatePropagation();
 setComponentSelection(surface,ids.includes(id)?ids.filter(value=>value!==id):[...ids,id]);
},true);
document.addEventListener('click',event=>{
 const target=event.target;if(!(target instanceof Element))return;
 const close=target.closest('[data-modal-close]');if(close){closeModal();return;}
 if(target.closest('[data-page-import]')){openPageFileImport();return;}
 const action=target.closest('[data-action]');if(action){event.preventDefault();const pageMenu=action.closest('.page-create-types');if(pageMenu)pageMenu.open=false;actions[action.dataset.action]?.();return;}
 const mode=target.closest('[data-mode]');if(mode){if(mode.dataset.mode==='edit')editCurrentPage();else finishPageEditing();return;}
 if(target.closest('[data-open-resource-editor]')){void openStandaloneResourceEditor();return;}
 const extension=target.closest('[data-open-extension-resource]');if(extension){void openStandaloneResourceEditor('resource:'+extension.dataset.openExtensionResource);return;}
 if(target.closest('[data-save-resource-as]')){void openStandaloneResourceEditor(undefined,{saveAs:true});return;}
 if(target.closest('[data-rename-resource]')){renameCurrentResource();return;}
 if(target.closest('[data-export-resource]')){void exportCurrentResource().catch(error=>toast(error.message,'error'));return;}
 const smartPageLink=target.closest('a[data-page-link][data-page-id]');if(smartPageLink){const id=smartPageLink.dataset.pageId;const page=project().pages.find(item=>item.id===id&&!item.archived);event.preventDefault();if(page){closeModal();navigatePage(id);}else toast('关联页面已归档、删除或无权访问','error');return;}
 const pageLink=target.closest('[data-open-page],[data-wiki-page]');if(pageLink){if(state.route==='page'&&state.mode==='edit'&&pageLink.closest('.wiki-block')&&!event.ctrlKey&&!event.metaKey){event.preventDefault();selectBlock(pageLink.closest('.wiki-block').dataset.block);return;}event.preventDefault();closeModal();navigatePage(pageLink.dataset.openPage||pageLink.dataset.wikiPage);return;}
 const section=target.closest('[data-tree-section]');if(section){const key='section:'+section.dataset.treeSection;if(state.collapsed.has(key))state.collapsed.delete(key);else state.collapsed.add(key);writeStore(session.storageKey('linkweave:wiki-collapsed'),[...state.collapsed]);renderSidebar();return;}
 const toggle=target.closest('[data-toggle-page]');if(toggle){const id=toggle.dataset.togglePage;if(state.collapsed.has(id))state.collapsed.delete(id);else state.collapsed.add(id);writeStore(session.storageKey('linkweave:wiki-collapsed'),[...state.collapsed]);renderSidebar();return;}
 const menu=target.closest('[data-page-menu]');if(menu){pageMenu(menu.dataset.pageMenu);return;}
 const moreTags=target.closest('[data-more-tags]');
 if(moreTags){
  const expanded=moreTags.closest('[data-article-tags]').classList.toggle('show-all-tags');
  moreTags.setAttribute('aria-expanded',String(expanded));
  moreTags.setAttribute('aria-label',expanded?'收起标签':`显示其余 ${moreTags.dataset.moreTags} 个标签`);
  moreTags.textContent=expanded?'收起':'+'+moreTags.dataset.moreTags;return;
 }
 if(target.closest('[data-browse-tags]')){
  const origin=captureResourceSession(session);
  browsePageTags(project(),state.route==='search'?state:{tag:'',untagged:false},(tag,untagged)=>{
   if(matchesResourceSession(session,origin))selectSearchTag(tag,untagged);
  });return;
 }
 const tag=target.closest('[data-filter-tag]');if(tag){selectSearchTag(tag.dataset.filterTag);return;}
 const scroll=target.closest('[data-scroll-heading]');if(scroll){event.preventDefault();document.getElementById(scroll.dataset.scrollHeading)?.scrollIntoView({behavior:'smooth',block:'start'});return;}
 const unstore=target.closest('[data-unstore-page]');
 if(unstore){
  const pageId=unstore.dataset.unstorePage;
  if(manages(pageId)&&commit([{kind:'page:unstore',pageId}]))navigatePage(pageId);
  return;
 }
 const restore=target.closest('[data-restore-page]');if(restore){commit([{kind:'page:archive',pageId:restore.dataset.restorePage,archived:false}]);return;}
 const purge=target.closest('[data-purge-page]');if(purge){openTrashDeletion(purge.dataset.purgePage);return;}
 if(target.closest('[data-empty-trash]')){openTrashDeletion();return;}
 const join=target.closest('[data-join-id]');if(join){joinProjectModal(join.dataset.joinId);return;}
 const recovery=target.closest('[data-export-recovery]');if(recovery){const r=readStore(session.storageKey('linkweave:recoveries'),{})[recovery.dataset.exportRecovery];if(r)downloadFile(`${fileName(r.project.name)}_未确认修改.json`,JSON.stringify({format:'linkweave-project',project:r.project},null,2),'application/json');return;}
 const blockButton=target.closest('[data-block-action],[data-selected-block-action]');if(blockButton){blockAction(blockButton.dataset.blockAction||blockButton.dataset.selectedBlockAction,blockButton.closest('[data-block]')?.dataset.block||state.selectedBlockId);return;}
 const span=target.closest('[data-block-span]');if(span&&currentPage()){commit([{kind:'block:update',pageId:state.pageId,id:state.selectedBlockId,patch:{span:Number(span.dataset.blockSpan)}}]);return;}
 const newSource=target.closest('[data-create-block-source]');if(newSource){void createBlockSource(newSource.closest('[data-block-source]')).catch(error=>toast(error.message,'error'));return;}
 const rich=target.closest('[data-edit-rich-block]');if(rich){openRichBlockEditor(rich.dataset.editRichBlock);return;}
 const media=target.closest('[data-media-block]');if(media){mediaModal(state.pageId,media.dataset.mediaBlock);return;}
 const diagram=target.closest('[data-diagram-block]');if(diagram){selectBlock(diagram.dataset.diagramBlock);document.querySelector('[data-block-source] select')?.focus();return;}
 const expand=target.closest('[data-expand-diagram]');if(expand){expandDiagram(expand.dataset.expandDiagram);return;}
 const graphLink=target.closest('[data-graph-link]');if(graphLink){event.preventDefault();void openPageGraph(graphLink.dataset.graphLink).catch(error=>toast(error.message,'error'));return;}
 const image=target.closest('[data-lightbox]');
 if(image&&(state.route==='resource'||state.mode!=='edit')){
  const source=state.route==='resource'?currentResource()?.block:currentPage()?.blocks.find(b=>b.id===image.dataset.lightbox);
  if(source?.type==='image'&&source.id===image.dataset.lightbox)showBlockImage(source);
  return;
 }
 const block=target.closest('.wiki-block');if(block&&state.route==='page'&&state.mode==='edit'&&!target.closest('input,textarea,select,video,button,a,[data-component-interactive]')){
  if(!block.hasAttribute('data-inline-text'))selectBlock(block.dataset.block);
  else if(event.detail===1&&!event.defaultPrevented&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.shiftKey&&
   target.closest('.block-content :is(.markdown-body,.block-heading,.code-card pre,.outline-empty)')&&
   !editorTargetIsControl(target)&&pageEditorReady())beginInlineBlockEdit(block.dataset.block,event);
  return;
 }
 if(isEditorCanvasBlankTarget(target,$('#main-content')))clearBlockSelection();
});
function editArticleCaption(event){
 if(!event.target.matches?.('.article-layout.editing [data-inline-caption]')||!pageEditorReady())return false;
 return editInlineCaption(event,(field,caption)=>{
  const id=caption.closest('.wiki-block').dataset.block;
  selectBlock(id);
  field.dataset.blockField='caption';
  field.dataset.blockId=id;
  captureRenderedFields(caption);
 });
}
document.addEventListener('dblclick',event=>{
 if(editArticleCaption(event))return;
 const header=event.target.closest?.('[data-inline-page-field]');
 if(header&&!event.defaultPrevented){event.preventDefault();editHeaderField(header);return;}
 const block=event.target.closest?.('.article-layout.editing .wiki-block[data-block]');
 if(!block||event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey||editorTargetIsControl(event.target))return;
 event.preventDefault();void Promise.resolve(editPageComponent(block.dataset.block,event)).catch(error=>toast(error.message,'error'));
});
const composingFields=new Map();
function editorFieldKey(el){const target=el.wikiField?.target;return target?draftKey(target.pageId,target.blockId,target.field):null;}
function updateEditorField(el){
 if(!el.wikiField)return;
 editField(el.wikiField,el.dataset.pageField==='icon'?readPageIconInput(el):el.value);
 if(el.dataset.blockField==='caption'&&el.classList.contains('wiki-inline-caption')){
  const mirror=document.querySelector('[data-editor-panel] [data-block-field="caption"]');
  if(mirror?.dataset.blockId===el.dataset.blockId)mirror.value=el.value;
 }
 if(Object.hasOwn(el.dataset,'inlinePageEdit'))for(const mirror of document.querySelectorAll('[data-page-field]')){
  if(mirror!==el&&mirror.dataset.pageField===el.dataset.pageField)mirror.value=el.value;
 }
 const key=editorFieldKey(el);if(el.wikiComposing){clearTimeout(timers.get(key));timers.delete(key);}
 wikiAuthors.refresh();
 const section=el.dataset.blockField&&el.closest('.wiki-block');
 if(section&&deferHiddenPreview(section,el.value.length))return;
 const preview=refreshArticlePreview($('#main-content'),currentPage(),project(),state.drafts,el.wikiField.target,section);
 if(preview)hydrateMermaids(preview);
 resizeTextareas(el);
}
document.addEventListener('compositionstart',event=>{
 const el=event.target;if(!el.matches('[data-block-field],[data-page-field]'))return;
 const key=editorFieldKey(el);el.compositionBase=el.value;el.wikiComposing=true;composingFields.set(key,el);clearTimeout(timers.get(key));timers.delete(key);
});
document.addEventListener('compositionend',event=>{
 const el=event.target;if(!el.matches('[data-block-field],[data-page-field]'))return;
 el.wikiComposing=false;composingFields.delete(editorFieldKey(el));
 if(session.isShared&&el.compositionBase!==undefined&&el.wikiField){
  const base=fieldValue(project(),el.wikiField.target);
  const latest=state.drafts[editorFieldKey(el)]?.value??base;
  if(typeof latest==='string')updateTextControl(el,mergeText(el.compositionBase,latest,el.value));
  el.wikiField.base=state.drafts[editorFieldKey(el)]?.base??base;
 }
 delete el.compositionBase;updateEditorField(el);
});
document.addEventListener('input',event=>{
 const el=event.target;if(!el.matches('[data-block-field],[data-page-field]'))return;
 if(event.isComposing){el.wikiComposing=true;composingFields.set(editorFieldKey(el),el);}
 if(el.wikiComposing&&session.isShared)return;
 updateEditorField(el);
});
document.addEventListener('change',event=>{
 const el=event.target;if(el.matches('[data-block-prop]')&&currentPage()&&editable()){const field=el.dataset.blockProp,block=currentPage().blocks.find(b=>b.id===state.selectedBlockId);if(!block)return;const value=field==='level'?Number(el.value):el.value;commit([{kind:'block:update',pageId:state.pageId,id:block.id,patch:{[field]:value}}]);}
});
document.addEventListener('pointerdown',()=>{state.pointerActive=true;editorInteraction++;},true);
document.addEventListener('keydown',()=>{editorInteraction++;},true);
document.addEventListener('compositionstart',()=>{editorInteraction++;},true);
const endPointer=()=>setTimeout(()=>{state.pointerActive=false;if(state.needsRender&&!state.placementDragging&&!state.placementPending&&!state.resizing&&!state.resizePending&&!textFocus()&&!$('#wiki-modal').open)render({force:true});},0);
window.addEventListener('pointerup',endPointer,true);window.addEventListener('pointercancel',endPointer,true);
document.addEventListener('focusout',event=>{
 const el=event.target;
 if(el.matches('[data-block-field],[data-page-field],#home-root [contenteditable=true],#home-root [contenteditable=plaintext-only],[data-inline-tools] *')){const t=el.wikiField?.target;setTimeout(()=>{if(t)submitDraft(draftKey(t.pageId,t.blockId,t.field));if(state.needsRender&&!state.pointerActive&&!state.placementDragging&&!state.placementPending&&!state.resizing&&!state.resizePending&&!textFocus()&&!$('#wiki-modal').open)render({force:true});},0);}});
document.addEventListener('keydown',event=>{
 if(event.isComposing||event.target.wikiComposing||event.target.closest?.('.author-toggle,.author-panel'))return;
 if(document.querySelector('dialog[open]'))return;
 if(!event.defaultPrevented&&['Enter',' '].includes(event.key)&&event.target.matches?.('img[role=button]:is([data-lightbox],[data-home-lightbox])')){
  event.preventDefault();event.target.click();return;
 }
 if(event.defaultPrevented||editArticleCaption(event))return;
 const surface=selectionSurface();
 const owner=event.target.closest?.('input,textarea,select,[contenteditable],[role="textbox"],[role="grid"],iframe,[data-keyboard-owner],.formula-plot__canvas');
 if(surface&&!owner&&!state.marqueeActive){
  if(event.key==='Delete'&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&state[surface.key].length){event.preventDefault();removeSelectedComponents();return;}
  if(event.key.toLowerCase()==='a'&&(event.ctrlKey||event.metaKey)&&!event.altKey){
   event.preventDefault();setComponentSelection(surface,[...surface.grid.children].map(item=>item.dataset[surface.id]).filter(Boolean));return;
  }
  if(event.key==='Escape'&&surface.id==='homeModule'&&state.selectedHomeModuleIds.length){event.preventDefault();setComponentSelection(surface,[]);return;}
 }
 if(pageEditorReady()){
  const key=event.key.toLowerCase(),command=event.ctrlKey||event.metaKey;
  const section=event.target.closest('.wiki-block');
  const id=section?.dataset.block||state.selectedBlockId;
  const heading=event.target.closest('[data-inline-page-field]');
  if(command&&!event.altKey&&key==='s'){
   event.preventDefault();flushDrafts();return;
  }
  if(command&&!event.altKey&&key==='enter'&&(!nativeTextUndo(event.target)||section?.contains(event.target))){
   event.preventDefault();insertPageBlock('markdown',id||null);return;
  }
  if(!command&&!event.altKey&&!event.shiftKey&&key==='enter'&&heading){
   event.preventDefault();editHeaderField(heading);return;
  }
  if(section&&!command&&!event.altKey&&!event.shiftKey&&['arrowup','arrowdown','enter'].includes(key)){
   moveBetweenTextBlocks(event,id,key);
   if(event.defaultPrevented)return;
  }
  if(!nativeTextUndo(event.target)&&!event.target.matches('select')){
   if(!command&&!event.altKey&&!event.shiftKey&&key==='f2'){
    event.preventDefault();editHeaderField($('.article-title[data-inline-page-field]'));return;
   }
   if(section===event.target&&!command&&!event.altKey&&key==='enter'){
    event.preventDefault();void Promise.resolve(editPageComponent(id)).catch(error=>toast(error.message,'error'));return;
   }
   if(id&&event.altKey&&!command&&!event.shiftKey&&['arrowup','arrowdown'].includes(key)){
    event.preventDefault();blockAction(key==='arrowup'?'up':'down',id);
    $(`.wiki-block[data-block="${id}"]`)?.focus({preventScroll:true});return;
   }
  }
 }
 const shortcut=undoShortcut(event);
 if(shortcut&&!nativeTextUndo(event.target)&&editable()&&!richEditorOpen&&!typedPageController?.isDirty()&&!typedPageController?.isBusy()&&!state.pointerActive&&!state.placementDragging&&!state.placementPending&&!state.resizing&&!state.resizePending&&!projectManager.busy&&!pendingPageUploads){
  event.preventDefault();
  void travelEditHistory(shortcut==='redo').then(result=>{if(result.status==='saved'||result.status==='draft')toast(shortcut==='redo'?'已重做':'已撤销');}).catch(error=>toast(error.message,'error'));
  return;
 }
 if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();searchModal();return;}
 if(event.key==='/'&&event.target.matches('.block-textarea')&&event.target.value.trim()===''){event.preventDefault();addBlockModal(state.selectedBlockId);return;}
 if(event.key==='Escape'){document.body.classList.remove('sidebar-open');if(state.route==='page'&&state.mode==='edit'&&!$('#wiki-modal').open){flushDrafts();state.selectedBlockId='';event.target.blur?.();render({force:true});}}
});
mountPageTreeDrag({
 sidebar:$('#sidebar'),getProject:project,canEdit:managesPages,onDrag:id=>{state.dragPage=id;},
 onMove:op=>{
  if(!commit([op]))return;
  if(op.parentId&&state.collapsed.delete(op.parentId))writeStore(session.storageKey('linkweave:wiki-collapsed'),[...state.collapsed]);
  renderSidebar();renderTopbar();
 }
});
mountGraphDragNavigation({getSession:()=>session,getPageId:()=>state.route==='page'&&state.mode==='edit'?state.pageId:'',onEmbed:async(ops,pageId)=>{flushDrafts();await commitAutomation({session,ops,commit});if(currentPage()?.id===pageId){state.selectedBlockId=ops[0].block.id;render({force:true});}toast('图表已嵌入页面');},onError:error=>toast(error.message,'error')});
mountDiagramNavigation({root:$('#main-content'),onOpen:hit=>openPageGraph(hit.docId),onError:error=>toast(error.message,'error')});
// Handle operating-system file drops separately from the library's drag registry.
for(const type of ['dragover','drop'])document.addEventListener(type,event=>{
 if(!event.dataTransfer?.types.includes('Files')||event.target.closest('input,.upload-zone'))return;
 const textEditor=event.target.closest('textarea,[contenteditable=true]');
 if(textEditor&&!textEditor.closest('.wiki-block[data-inline-text]'))return;
 if(textEditor&&type==='drop'&&![...event.dataTransfer.files].every(file=>/\.(md|markdown)$/i.test(file.name)))return;
 const library=event.target.closest('#resource-library-dialog');
 const page=state.route==='page'&&currentPage();
 if(!library&&(!page||page.kind&&page.kind!=='document'||!event.target.closest('#main-content')||document.querySelector('dialog[open]')))return;
 event.preventDefault();
 if(type!=='drop')return;
 const files=[...event.dataTransfer.files];
 if(!files.length||!files.every(file=>/\.(md|markdown)$/i.test(file.name)))return;
 event.stopPropagation();
 if(!editable())return toast('导入 Markdown 资料需要编辑权限。','error');
 if(library)resourceAccess.close();
 flushDrafts();
 void importFiles(files,{asResource:true,...(!library?{targetPageId:page.id,afterId:event.target.closest('[data-block]')?.dataset.block}:{})});
},true);
for(const input of [$('#import-file'),$('#markdown-file')])input.onchange=e=>{const files=[...e.target.files];e.target.value='';void importFiles(files,{asResource:input.id==='import-file'});};$('#media-file').onchange=e=>{uploadMedia(e.target.files[0]);e.target.value='';};
$('#main-content').addEventListener('scroll',()=>{const el=$('#main-content');$('#read-progress').style.width=(state.route==='page'?Math.min(100,el.scrollTop/Math.max(1,el.scrollHeight-el.clientHeight)*100):0)+'%';});
window.addEventListener('hashchange',routeFromHash);
window.addEventListener('storage',event=>{
 if(event.key&&!event.key.includes(':linkweave:editor-draft:'))return;
 renderStatus();
 // Keep recovery lists current if another tab finishes saving while this
 // dialog is open. Never replace a conflict form with unsaved user input.
 const dialog=$('#wiki-modal');
 if(dialog.open&&dialog.querySelector('[data-restore-editor-draft]')&&!dialog.querySelector('textarea,input'))draftRecovery();
});
window.addEventListener('beforeunload',event=>{if(graphLeaving&&matchesResourceSession(session,graphLeaving.origin)&&graphLeaving.hash===(location.hash||'#/home')&&graphLeaving.signature===JSON.stringify([state.drafts,state.homeDraft])&&!session.pending.length&&!session.inflight&&!['local-saving','local-unsaved'].includes(session.status))return;flushDrafts();const hasDraft=Object.values(state.drafts).some(d=>!d.conflict);if(projectManager.busy||(richEditorOpen&&!activeSmartHost)||activeSmartHost?.isDirty()||activeSmartHost?.isBusy()||typedPageController?.isDirty()||typedPageController?.isBusy()||session.status==='local-saving'||session.pending.length||hasDraft||homeDraftDirty(state.homeDraft)||homeUploads?.hasPendingUploads()||pendingPageUploads>0||['uploading','checking','committing','uncertain'].includes(projectImporter.snapshot().phase)){event.preventDefault();event.returnValue='';}});
window.addEventListener('pagehide',()=>{persistActivePageContext();contextMenus?.close();resizeCleanup?.();resizeCleanup=null;resourceAccess?.close();paletteCleanup?.();paletteCleanup=null;clearInteractiveBlocks();closeDiagramPreview();pageHideStored={drafts:persistDrafts(),home:persistHomeDraft()};clearHomeUploads();session.disconnect();});
window.addEventListener('pageshow',event=>{
 if(!event.persisted)return;
 graphLeaving=null;graphOpening=null;const id=history.state?.wenshuPageContext||'';pendingPageContextId='';
 reloadPageDraftsAfterCache();
 void Promise.resolve(session.resume()).then(async resumed=>{
  if(resumed&&session.isDirectoryProject){
   await activateLocalMedia(session.localRepository,session.activeLocalProjectId,{lazy:true});
   if(typedPageController&&!typedPageController.isDirty()&&!typedPageController.isBusy()){typedPageController.destroy();typedPageController=null;}
  }
  pendingPageContextId=id;routeFromHash();
 }).catch(error=>toast(error.message,'error'));
});
function consumeInitialAction(){
 const intent=pendingInitialAction;pendingInitialAction=null;
 if(intent){const url=new URL(location.href);if(url.searchParams.get('action')===intent.action){url.searchParams.delete('action');history.replaceState(null,'',url);}}
 return intent;
}
function scheduleInitialAction(){
 if(!initialActionArmed||!pendingInitialAction||initialActionQueued)return;
 initialActionQueued=true;queueMicrotask(()=>{initialActionQueued=false;resumeInitialAction();});
}
function resumeInitialAction(){
 if(!initialActionArmed||!pendingInitialAction||projectManager.busy||richEditorOpen||document.querySelector('dialog[open]'))return;
 const readiness=initialActionReadiness(pendingInitialAction,session);
 if(readiness==='authenticate'){
  if(initialAuthOffered)return;initialAuthOffered=true;invitationOpened=true;
  joinProjectModal(pendingInitialAction.projectId,'editor',{resourceActionAfterJoin:true,onCancelled:consumeInitialAction});return;
 }
 if(readiness!=='ready')return;
 const {action}=consumeInitialAction();
 if(action==='import')modal('导入资料','选择电子表格、脑图、Markdown、项目或资料 JSON、渲染源码、ZIP 文件。','<div class="modal-actions"><button class="button quiet" data-modal-close>取消</button><button class="button primary" data-action="import">选择文件</button></div>');
 else actions[action]?.();
}
$('#wiki-modal').addEventListener('close',scheduleInitialAction);
contextMenus=mountContextMenu({root:document,refreshPage:projectManager.refreshPage,allowGraphCanvas:true,resolveContext:resolveWikiContextMenu,onError:error=>toast(error.message,'error')});
resourceAccess=mountResourceAccess({session,getProject:()=>hasProjectSnapshot(session)?project():null,getContext:resourceContext,getPlacementPage:currentPlacementPage,onOpen:openResourceSource,onInsert:insertResource,onCreate:requestResourceCreate,onImport:requestResourceImport,onRemove:deleteLibraryResource,onDragToPage:beginResourceDrag,onError:error=>toast(error.message,'error')});
try{
await session.initializeWorkspace();await requireNickname(session,renderSidebarFooter);
state.collapsed=new Set(readStore(session.storageKey('linkweave:wiki-collapsed'),[]));
const started=await projectManager.start(createDemoProject);
missingLocalProject=Boolean(started.missingLocalProjectId);
const restored=started.restored;routeFromHash();
initialActionArmed=true;
if(pendingInitialAction)scheduleInitialAction();
else if(params.get('project')&&(!restored||session.room?.projectId!==params.get('project'))&&!invitationOpened){invitationOpened=true;joinProjectModal(params.get('project'),'reader');}

let storedImport;try{storedImport=JSON.parse(sessionStorage.getItem(importTicketKey()));}catch{}
if(storedImport)projectImporter.resume(storedImport);
else if(params.get('openWorkspace')==='1'&&!params.has('project')&&!params.has('local')){
 const url=new URL(location.href);url.searchParams.delete('openWorkspace');history.replaceState(history.state,'',url);
 await workspaceModal();
}
if(params.get('import')==='zip'){const url=new URL(location.href);url.searchParams.delete('import');history.replaceState(null,'',url);projectManager.import();}

}catch(error){$('#main-content').innerHTML=`<div class="search-wrap"><h1>无法读取当前工作空间</h1><p>${esc(error.message)}</p><button class="button primary" data-action="retry-workspace">重新连接</button></div>`;toast(error.message,'error');}

