import {checkBrowserAiWrite} from './project-ai-write.js';
import {mountAuthorPanel} from './author-panel.js';
import {authorRows} from './core/document-authors.js';
import {visibleCanvasWidth} from './canvas-author-view.js';
import {mountMemberAvatars} from './member-avatars.js';
import { showWpsAccount } from './wps-login.js';
import {mermaidTask} from './mermaid-theme.js';
import {rebaseShared} from './collaboration.js';
import {liveLabel,graphPresence} from './graph-collaboration.js';
import { requireNickname, editNickname } from './profile.js';
import { APP_VERSION } from './core/app-version.js';
import {renderWikiSidebar} from './wiki-frame.js';
import {readPageEditContext,pageEditState,waitForGraphNavigationWrites} from './page-edit-context.js';
import {findStagedHomeDocument} from './wiki-home-drafts.js';
import {editorDraftStore,editorDraftWriter,rememberEditorDraftWriter} from './editor-draft-store.js';
import {writeClipboardText} from './clipboard.js';
import {accessSummary,readProjectAccess} from './project-access-ui.js';
import {activityRoster} from './peer-activity.js';
import {peerSource,sourceKey} from './resource-presence.js';
import {mountResourceAccess} from './resource-access.js';
import {mountContextMenu} from './context-menu.js';
import {esc} from './core/escape-html.js';
import {createGraphResourceOpener} from './graph-resource-access.js';
import {captureResourceSession,matchesResourceSession,resourceDeletionOperations} from './resource-actions.js';
import {withProjectAutomation} from './project-automation.js';
import {createProjectManager} from './project-manager.js';
import {projectURL,projectShareURL,pageTreeRows,mountPageTreeDrag,mountGraphDragNavigation} from './project-navigation.js';
import {makeId,emptyGraph,createNode,nodeEditPatch,serializeMermaid,parseMermaid,extractMermaidBlocks,preserveManualLayout,autoLayout,analyzeGraph,createTemplate,PALETTE,resolveNameRouter} from './core/graph.js';
import {applyOperations,validateProject} from './core/operations.js';
import {groupFrame,groupUpdatesForPositions,graphPaint,nodeAppearance} from './core/graph-appearance.js';
import {collectionBranchIds,collectionCardDropOperations,collectionDropOperations,collectionMoveOperations,collectionPlacement,createCollectionProjection,
 collectionOperations,routerPairOperations} from './core/graph-navigation.js';
import {GraphCanvas} from './canvas.js';
import {ProjectSession} from './session.js';
import {createDemoProject,createLocalProject} from './wiki-demo.js';
import {prepareProjectImport} from './wiki-import.js';
import {resourceToMarkdown,projectToMarkdown} from './wiki-render.js';
import {planMarkdownResources} from './core/markdown-resource.js';
import {readMarkdownFiles,prepareMarkdownFiles,importSummary,markdownImportList,isMarkdownSnapshot} from './markdown-files.js';
import {settleSourceDrafts} from './drafts.js';
import {icon,hydrateIcons} from './icons.js';
import {createGraphAutomation} from './graph-automation.js';
import {commitAutomation} from './automation-session.js';
import {parseMindmapFile,parseMindmapClipboard,MINDMAP_LIMITS} from './core/mindmap-import.js';
import {prepareMindmapImport} from './mindmap-operations.js';

const $=s=>document.querySelector(s);

const copy=value=>structuredClone(value);
let activeDocId='',selection=[],selectedEdge=null,view='canvas',inspectorTab='properties',history=[],redo=[],clipboard=null,previewSerial=0,currentTool='select',initialFit=true;
let currentProjectId='',lastGraph='',lastDocList='',lastPageList='',codeDrafts={},lastPresence=null,navigationCollapsed=new Set();
let resourceAccess=null,contextMenus=null;
const routerTrail=[],collectionStates=new Map();
let collectionSelection=[],collectionProjection=null;
const navigationParams=new URLSearchParams(location.search),homeDraftGraphId=navigationParams.get('homeDraftGraph');
const draftWriter=editorDraftWriter(window.history);
rememberEditorDraftWriter(window.history,draftWriter);
let homeDraftDocument=null;
function graphProject(project=session.project){
 if(!homeDraftDocument||homeDraftDocument.projectId!==project?.id||project.documents.some(item=>item.id===homeDraftGraphId))return project;
 return {...project,documents:[...project.documents,homeDraftDocument.document]};
}
function readHomeGraphDraft(project){
 const context=homeDraftGraphId&&graphReturnContext();
 if(context?.route!=='home'||!context.homeEditing||session.role==='reader'||session.blocked||!project||project.id!==context.projectId)return null;
 const draft=homeDrafts.read(project.id,context.draftWriter||'legacy')?.value;
 return draft?.projectId===project.id?draft:null;
}
function syncHomeDraftDocument(project){
 if(!homeDraftGraphId)return;
 try{
  const document=findStagedHomeDocument(readHomeGraphDraft(project),homeDraftGraphId);
  homeDraftDocument=document?{projectId:project.id,document}:null;
 }catch{homeDraftDocument=null;}
}
function writeHomeGraphDraft(before,document){
 if(!session.writable)throw new Error('当前会话无法编辑首页草稿。');
 const draft=readHomeGraphDraft(session.project),current=findStagedHomeDocument(draft,homeDraftGraphId);
 if(!draft||draft.pending||draft.conflict||JSON.stringify(current)!==JSON.stringify(before))throw new Error('首页草稿已改变，请回首页重新打开关系图。');
 if(!document)throw new Error('如需移除尚未保存的关系图，请返回首页移除其引用。');
 const resourceOperations=draft.resourceOperations.map(operation=>operation.kind==='doc:add'&&operation.document.id===document.id?{...operation,document}:operation);
 const writer=graphReturnContext()?.draftWriter||'legacy';
 if(!homeDrafts.write(session.project.id,writer,{...draft,resourceOperations}))throw new Error('图表未能写入首页草稿。');
}
const isHomeDraftGraph=id=>!!id&&homeDraftDocument?.document.id===id&&!session.project?.documents.some(item=>item.id===id);
const doc=()=>graphProject()?.documents.find(d=>d.id===activeDocId)||session.project?.documents[0];
const graph=()=>doc()?.graph||emptyGraph();
const fingerprint=d=>JSON.stringify({mode:d.mode,source:d.mode==='text'?d.source:'',graph:d.graph});
const savedLocal=createLocalProject;

function toast(message,type='info'){const el=document.createElement('div');el.className=`toast ${type}`;el.innerHTML=icon(type==='error'?'help':'check',16)+`<span>${esc(message)}</span>`;$('#toast-region').append(el);setTimeout(()=>el.remove(),type==='error'?7500:4000);}
function handleOutcome(outcome){
 const context=outcome.context,projectId=outcome.project?.id;
 if(context?.kind!=='source-draft'||!projectId)return;
 const writer=context.draftWriter||draftWriter,active=projectId===currentProjectId&&writer===draftWriter;
 const drafts=active?codeDrafts:sourceDrafts.read(projectId,writer)?.value||{};
 const document=outcome.project.documents.find(item=>item.id===context.docId);
 const settled=settleSourceDrafts(drafts,outcome,document?fingerprint(document):undefined);
 if(active)codeDrafts=settled;
 persistDrafts(settled,projectId,writer);
}
let titleEdit=null;
const session=new ProjectSession({onChange:renderProject,onStatus:renderStatus,onPeers:renderPeers,onNotice:toast,onOutcome:handleOutcome,
 onRejoin:room=>{if(!projectManager.busy&&!document.querySelector('dialog[open]'))projectManager.join(room.projectId,{role:room.role});}
});
const homeDrafts=editorDraftStore(session,'home');
const sourceDrafts=editorDraftStore(session,'source');
const projectManager=createProjectManager({session,onExportMarkdown:()=>exportFile('project-md'),onImportMarkdown:()=>{closeModal();$('#import-file').click();},show:openModal,close:closeModal,getDialog:()=>$('#modal'),toast,
 canRefresh:()=>!canvas.gesture&&!canvas.editing&&!Object.keys(codeDrafts).length&&!isHomeDraftGraph(activeDocId)&&
  !document.activeElement?.matches('input,textarea,select,[contenteditable="true"]'),
 beforeSwitch:async({localRecovery=false,refresh=false}={})=>{
  if(refresh&&(canvas.gesture||isHomeDraftGraph(activeDocId)))throw new Error('请先完成画布操作或保存首页草稿。');
  finishTitle(true);canvas.finishEditing(true);if(currentProjectId)persistDrafts();if(!localRecovery)await session.flushLocalWrites?.();if(session.pending.length||session.inflight)throw new Error('请等待工程同步完成');if(Object.keys(codeDrafts).length)throw new Error('请先应用或导出尚未应用的源码草稿');},
 getRecovery:()=>({sourceDrafts:codeDrafts}),
 onOpen:()=>{projectManager.syncURL();renderProject(session.project);},onEmpty:()=>{location.href='/#/home';}
});
$('#local-project-recoveries')?.addEventListener('click',()=>projectManager.localRecoveries());
const canvas=new GraphCanvas($('#canvas-stage'),{
 minimap:$('#minimap'),
 readOnly:()=>!session.writable,
 onSelect:(ids,edge)=>{readCanvasSelection(ids,edge);renderProperties();sendPresence();},
 onAdd:pos=>addNode(pos),
 onAddConnected:addConnectedNode,
 onNodeResize:(id,width,height)=>updateNode(id,{width,height,autoSize:false}),
 onConnect:(source,target,ports)=>addEdge(source,target,ports),
 onReconnect:(id,patch)=>updateEdge(id,patch),
 onRoute:(id,patch)=>updateEdge(id,patch),
 onMove:moveCanvasNodes,
 onGroupMove:(id,delta,{frameOnly})=>{
  if(requireGraph())commit(collectionMoveOperations(doc(),collectionProjection,id,delta,{frameOnly}));
 },
 onGroupMembers:id=>collectionBranchIds(collectionProjection,id),
 onFollowRouter:followNameRouter,
 onToggleCollection:toggleCollection,
 onGroupResize:(id,frame)=>{
  if(!requireGraph())return;
  const group=collectionProjection.hierarchy.byId.get(id);
  const offset=collectionProjection.groupOffsets.get(id);
  const expected={frame:group.frame??null,nodeIds:group.nodeIds,parentId:group.parentId??null};
  commit([{kind:'group:update',docId:activeDocId,id,patch:{frame:{...frame,x:frame.x-offset.x,y:frame.y-offset.y}},expected}]);
 },
 onLabelEditor:attachLiveLabel,
 onRename:(id,label)=>updateNode(id,{label}),
 getGroup:id=>graph().groups.find(group=>group.id===id),
 onRenameLabel:(kind,id,label,original)=>{
  if(requireGraph())commit([{kind:kind+':update',docId:activeDocId,id,patch:{label},expected:{label:original}}]);
 },
 onView:v=>{$('#zoom-level').textContent=`${Math.round(v.zoom*100)}%`;},
 onCursor:pos=>{lastPresence=pos;queueMicrotask(()=>sendPresence(pos));}
});

const graphAuthors=mountAuthorPanel($('#graph-authors'),{
 rows:()=>{
  if(session.blocked)return [];
  const saved=(session.authoritative??session.project)?.documents.find(item=>item.id===activeDocId);
  return saved?authorRows(saved,'document'):[];
 },
 savedOnly:()=>!!(session.pending.length||codeDrafts[activeDocId]),
 select:locateGraphAuthor,
});

function renderStatus(status,count=0){
 if(!session.writable)finishTitle(false);
 $('#doc-title').title=session.writable?'双击修改图表名称':'';
 canvas.refreshAccess();syncRouterTrail();contextMenus?.refresh();$('#code-editor').readOnly=!session.writable;
 const labels={'snapshot-error':'工程载入失败 · 同步已暂停',deleted:'工程已被删除 · 请导出恢复副本',empty:'尚未选择工程','local-saving':'正在保存至本地工程','workspace-changed':'服务目录已切换 · 请保留草稿后重新加载',local:'已保存到本机','local-unsaved':'本机未保存 · 请导出资料',synced:'已保存到服务器',saving:`正在保存到服务器 · ${count} 项修改`,connecting:'正在连接项目',reconnecting:`离线待同步 · ${count} 项修改`,expired:'会话失效 · 请重新加入'};
 const el=$('#save-state');el.dataset.status=status;el.querySelector('span').textContent=isHomeDraftGraph(activeDocId)?'已写入首页草稿 · 返回首页后保存':labels[status]||status;
 const recoveries=$('#local-project-recoveries');if(recoveries)recoveries.hidden=!session.hasLocalRecoveries();
 const drafts=$('#source-draft-recoveries');if(drafts)drafts.hidden=!sourceDrafts.hasOther(currentProjectId,draftWriter);
 if($('#workspace-desc'))$('#workspace-desc').textContent=session.isShared?'服务器工程':'本地工程';
}
const showActivity=activityRoster(session,p=>peerSource(p)===sourceKey({docId:activeDocId}));
let lastMembers;
function renderPeers(peers=[],change){
 if(!change?.cursorOnly)showActivity();
 const self=session.room?.clientId;
 canvas.setPeers(peers,self,activeDocId);
 if(change?.cursorOnly)return;
 const naming=canvas.peers.filter(p=>p.editing&&p.range?.field==='title');
 let badge=$('#graph-title-peer');
 if(!naming.length)badge?.remove();
 else{
  if(!badge){badge=document.createElement('span');badge.id='graph-title-peer';$('#doc-title').after(badge);}
  badge.style.color=naming[0].color;
  badge.textContent=naming.map(p=>p.nickname).join('、')+' 正在编辑标题';
 }
 if(change?.stableMembers)return;
 const members=JSON.stringify(peers.map(p=>[p.clientId,p.nickname,p.color,p.role,p.avatarUrl]));
 if(members===lastMembers)return;
 lastMembers=members;
 $('#avatars').innerHTML=session.isShared?peers.slice(0,4).map(p=>`<span class="avatar" title="${esc(p.nickname)}${p.clientId===self?'（你）':''}" style="background:${/^#[a-f\d]{3,8}$/i.test(p.color)?p.color:'#6a9474'}">${esc((p.nickname||'?').slice(0,1))}</span>`).join(''):'';
 mountMemberAvatars($('#avatars'),peers,session.room);
 renderNavigationFooter();
}
function renderProject(project,meta={}){
 if(!project){graphAuthors.close();location.href='/#/home';return;}
 syncHomeDraftDocument(project);project=graphProject(project);
 if(meta.origin==='enter'&&session.isShared)projectManager.syncURL();
 const switched=currentProjectId!==project.id;
 if(switched){
  graphAuthors.close();
  routerTrail.length=0;collectionStates.clear();contextMenus?.close();
  currentProjectId=project.id;activeDocId=new URLSearchParams(location.search).get('doc')||'';
  history=[];redo=[];initialFit=true;
  codeDrafts=sourceDrafts.read(project.id,draftWriter)?.value||{};
  // A browser may close while a local write is queued. An orphaned pending
  // flag must not prevent recovery. Live shared writes retain their own flag.
  const pendingSourceIds=new Set(session.pending.filter(item=>item.context?.kind==='source-draft'
    &&(item.context.draftWriter||draftWriter)===draftWriter).map(item=>item.context.docId));
  let interrupted=false;
  for(const [id,draft] of Object.entries(codeDrafts))if(draft.pending&&!pendingSourceIds.has(id)){
   draft.pending=false;interrupted=true;
  }
  if(interrupted)persistDrafts();
 }
 if(!project.documents.some(d=>d.id===activeDocId)){graphAuthors.close();contextMenus?.close();activeDocId=project.documents[0].id;selection=[];selectedEdge=null;initialFit=true;}
 if(meta.origin==='remote'){
  history=history.filter(item=>item.sharedGraph);redo=redo.filter(item=>item.sharedGraph);
 }else if(['rejected','snapshot','local-recovery'].includes(meta.origin)){history=[];redo=[];}
 document.body.classList.toggle('graph-readonly',session.role==='reader');
 const d=doc();
 syncRouterTrail();
 $('#breadcrumb-project').textContent=project.name;$('#breadcrumb-doc').textContent=d.name;if(titleEdit&&(switched||titleEdit.docId!==activeDocId||!session.writable))finishTitle(false);
 if(titleEdit)titleEdit.input.sharedGraph?.sync();
 else $('#doc-title').textContent=d.name;
 $('#doc-subtitle').hidden=d.mode!=='text';$('#doc-subtitle').textContent=d.mode==='text'?'Mermaid 源码模式':'';
 renderProjectNavigation();
 const serialized=JSON.stringify(d.graph);
 if(serialized!==lastGraph||initialFit){
  if(canvas.gesture?.collection)canvas.cancel();
  lastGraph=serialized;refreshCanvas();
 }
 if(d.mode==='text'&&view==='canvas')setView('preview');
 if(switched&&d.mode==='text'&&session.writable&&navigationParams.get('editSource')==='1'&&navigationParams.get('doc')===d.id)showGraphSource(true);
 const analysis=analyzeGraph(d.graph);
 $('#graph-stats').innerHTML=d.mode==='text'?'源码图表 · 完整保留':`${analysis.nodeCount} 个节点 <i>·</i> ${analysis.edgeCount} 条关系`;
 $('#graph-kind').textContent=d.mode==='text'?'Mermaid 源码':analysis.isComplete?'完全关系图':analysis.isDAG?'有向无环图':analysis.hasCycle?'包含循环':'自由关系图';
 $('#undo-btn').disabled=!history.length;$('#redo-btn').disabled=!redo.length;
 $('#status-hint').textContent=session.isShared?'修改自动同步 · Ctrl + 滚轮缩放':'拖拽节点 · 空格平移 · Ctrl + 滚轮缩放';
 const focus=document.activeElement?.sharedGraph;
 if(focus&&$('#properties-panel').contains(document.activeElement)&&focus.docId===activeDocId&&(focus.id===selectedEdge||selection.includes(focus.id))&&
   (focus.kind==='node:update'?graph().nodes:graph().edges).some(n=>n.id===focus.id))focus.sync();
 else renderProperties();
 if(['snapshot','enter'].includes(meta.origin))sendPresence();
 renderCode();renderStatus(session.status,session.pending.length);renderPeers(session.peers);
 // Fit before the document becomes interactive, so the first click cannot race a deferred viewport shift.
 if(initialFit){initialFit=false;canvas.fit();}
 if(view==='preview')renderPreview();
 graphAuthors.refresh();
 resourceAccess?.refresh();
}
// A document can have several real page entries. Keep the explicitly opened one.
function graphPageForDocument(project,documentId,requestedPageId=''){
 const matches=(project?.pages||[]).filter(page=>!page.archived&&page.kind==='graph'&&page.docId===documentId);
 return matches.find(page=>page.id===requestedPageId)||matches[0];
}
function graphReturnPageId(project,page,returnHash=''){
 if(returnHash==='#/home')return '';
 const find=id=>(project?.pages||[]).find(item=>item.id===id&&!item.archived);
 let saved='';try{if(returnHash.startsWith('#/page/'))saved=decodeURIComponent(returnHash.slice(7));}catch{}
 const source=find(saved);
 if(source&&(!page||source.kind!=='graph'||source.docId!==page.docId))return source.id;
 // Returning to a typed page that opens this same document would immediately
 // route back here. Walk its parents, protecting malformed/cyclic local data.
 const seen=new Set([page?.id]);let parent=find(page?.parentId);
 while(parent&&!seen.has(parent.id)){
  if(parent.kind!=='graph'||parent.docId!==page?.docId)return parent.id;
  seen.add(parent.id);parent=find(parent.parentId);
 }
 return '';
}
function graphReturnContext(){
 const id=new URL(location.href,location.origin).searchParams.get('returnContext');if(!id)return null;
 const context=readPageEditContext(sessionStorage,session,id);
 return pageEditState(context,session.project,{writable:session.writable})?context:null;
}
function activeGraphPage(){return graphPageForDocument(session.project,activeDocId,new URLSearchParams(location.search).get('page')||'');}
function renderProjectNavigation(){
 const project=session.project;if(!project)return;
 const activePage=activeGraphPage();
 let bookmarkCount=0;try{bookmarkCount=JSON.parse(localStorage.getItem(session.storageKey('linkweave:bookmarks:'+project.id))||'[]').length;}catch{}
 const sidebar=$('#workspace-sidebar'),html=renderWikiSidebar(project,{route:'graph',surface:'graph',pageId:activePage?.id||'',documentId:activeDocId,collapsed:navigationCollapsed,editable:session.writable,shared:session.isShared,bookmarkCount});
 if(sidebar.dataset.navigation!==html){sidebar.innerHTML=html;sidebar.dataset.navigation=html;}
 renderNavigationFooter();
 const context=graphReturnContext();let returnHash='';try{returnHash=sessionStorage.getItem(session.storageKey('linkweave:wiki-return:'+project.id))||'';}catch{}
 const returnPage=context?(context.pageId||''):graphReturnPageId(project,activePage,returnHash);
 const link=$('#wiki-return');link.href=projectURL(session,{pageId:returnPage});
 if(context){const url=new URL(link.href,location.origin);url.hash=context.hash;url.searchParams.set('resumeContext',context.id);link.href=url.href;}
 link.innerHTML=icon('book',16)+(returnPage?' 返回上级页面':context?.route==='home'?' 返回项目首页':context?' 返回来源页面':' 项目首页')+icon('arrow',14);
 document.querySelector('.brand').href=projectURL(session);
}
function renderNavigationFooter(){
 const target=$('#sidebar-bottom');if(!target)return;
 const peers=session.peers||[],dots=peers.slice(0,4).map(p=>`<span class="member-dot" title="${esc(p.nickname)}" style="background:${/^#[a-f\d]{3,8}$/i.test(p.color)?p.color:'#6a9474'}">${esc((p.nickname||'?').slice(0,1))}</span>`).join('');
 target.innerHTML=`<div class="workspace-members">${session.isShared?`<div class="small-members">${dots}</div><span>${peers.length} 人在线</span><button class="text-link" data-action="share">分享项目</button>`:`<button class="button outline" data-action="create-project">${icon('plus',14)} 创建项目</button><button class="text-link" data-action="join-project">加入项目</button>`}</div><button class="button quiet small project-import-entry" data-action="import-project">${icon('upload',15)} 导入项目 ZIP</button><div class="sidebar-foot"><a href="/api-docs.html" target="_blank" rel="noopener">API 接口</a><button data-action="help">${icon('help',13)} 使用指南</button><button data-action="profile" title="${session.room?.authProvider==='wps'?'当前 WPS 账号':'修改昵称'}">${icon('users',13)} ${esc(session.nickname||'本机用户')}</button></div>`;
 mountMemberAvatars(target,peers,session.room);
 const recoveries=document.createElement('button');recoveries.id='source-draft-recoveries';
 recoveries.className='button quiet small project-import-entry';recoveries.textContent='查看源码草稿';
 recoveries.hidden=!sourceDrafts.hasOther(currentProjectId,draftWriter);recoveries.onclick=sourceDraftRecovery;
 target.append(recoveries);
}
function toggleNavigation(key){if(navigationCollapsed.has(key))navigationCollapsed.delete(key);else navigationCollapsed.add(key);localStorage.setItem(session.storageKey('linkweave:wiki-collapsed'),JSON.stringify([...navigationCollapsed]));renderProjectNavigation();}
function persistDrafts(drafts=codeDrafts,projectId=currentProjectId,writer=draftWriter){
 if(projectId&&sourceDrafts.write(projectId,writer,drafts))return true;
 toast('源码草稿未能写入浏览器存储，请复制备份。','error');return false;
}
function sourceDraftRecovery(){
 const projectId=currentProjectId,origin=captureResourceSession(session),records=sourceDrafts.list(projectId,draftWriter);
 openModal('查看源码草稿','恢复副本会把选中的草稿载入当前标签。',records.map((record,index)=>{
  const titles=Object.keys(record.value).map(id=>graphProject().documents.find(item=>item.id===id)?.name||id).join('，');
  return `<section class="connection-card"><span>${esc(titles)}</span><button class="button outline small" data-export-source-draft="${index}">导出</button><button class="button primary small" data-restore-source-draft="${index}" ${session.writable?'':'disabled'}>恢复副本</button></section>`;
 }).join('')||'<p>当前没有待恢复的源码草稿。</p>');
 for(const button of document.querySelectorAll('[data-export-source-draft]'))button.onclick=()=>{
  const record=records[Number(button.dataset.exportSourceDraft)];
  download(JSON.stringify(record.value,null,2),'图表源码草稿.json','application/json');
 };
 for(const button of document.querySelectorAll('[data-restore-source-draft]'))button.onclick=()=>{
  if(!matchesResourceSession(session,origin)||!session.writable)return;
  const record=records[Number(button.dataset.restoreSourceDraft)];
  if(sourceDrafts.read(projectId,record.writer)?.raw!==record.raw){toast('草稿已更新，请重新选择。','error');sourceDraftRecovery();return;}
  if(Object.keys(record.value).some(id=>Object.hasOwn(codeDrafts,id))){toast('当前标签已有该图表的草稿，请先应用或导出。','error');return;}
  const available=Object.entries(record.value).filter(([id])=>graphProject().documents.some(item=>item.id===id));
  if(!available.length){toast('原图表不在当前工程，可导出源码草稿。','error');return;}
  const restored={...codeDrafts,...Object.fromEntries(available.map(([id,draft])=>[id,{...draft,pending:false}]))};
  if(!persistDrafts(restored))return;
  if(record.writer==='legacy'&&available.length===Object.keys(record.value).length)sourceDrafts.discard(projectId,record);
  codeDrafts=restored;closeModal();switchDoc(available[0][0]);setInspector('code');renderCode();
 };
}
function switchDoc(id){
 if(!graphProject().documents.some(d=>d.id===id))return;
 if(id!==activeDocId)graphAuthors.close();
 contextMenus?.close();finishTitle(true);canvas.finishEditing(true);document.body.classList.remove('sidebar-open');activeDocId=id;
 const nextURL=new URL(location.href),page=graphPageForDocument(session.project,id,nextURL.searchParams.get('page')||'');
 nextURL.searchParams.set('doc',id);if(page)nextURL.searchParams.set('page',page.id);else nextURL.searchParams.delete('page');
 window.history.replaceState(window.history.state,'',nextURL);selection=[];selectedEdge=null;canvas.clear();history=[];redo=[];initialFit=true;lastGraph='';renderProject(session.project,{origin:'switch'});sendPresence();
}
function syncRouterTrail(){
 $('#router-back').hidden=!routerTrail.length;
 $('#router-insert').hidden=!session.writable||doc()?.mode!=='graph'||view!=='canvas';
}
function activeCollectionState(){
 if(!collectionStates.has(activeDocId))collectionStates.set(activeDocId,{open:new Set(),offsets:new Map()});
 return collectionStates.get(activeDocId);
}
const activeCollections=()=>activeCollectionState().open;
function readCanvasSelection(ids,edge){
 collectionSelection=ids.map(id=>canvas.nodesById.get(id)?.collectionId).filter(Boolean);
 selection=ids.filter(id=>!canvas.nodesById.get(id)?.collectionId);
 selectedEdge=edge;
}
function refreshCanvas(){
 const state=activeCollectionState();
 collectionProjection=createCollectionProjection(graph(),state.open,state.offsets);
 state.offsets=collectionProjection.localOffsets;
 canvas.setGraph(collectionProjection.graph,`${session.project.id}:${activeDocId}`);
 readCanvasSelection([...canvas.selection],canvas.selectedEdge);
}
function setCollectionExpanded(id,expanded){
 const state=activeCollectionState(),{open}=state;
 const hierarchy=collectionProjection.hierarchy;
 if(!hierarchy.byId.get(id)?.collection)return false;
 const targets=expanded?hierarchy.ancestors(id,true).filter(group=>group.collection):
   hierarchy.descendants(id).filter(group=>group.collection);
 if(targets.every(group=>open.has(group.id)===expanded))return true;
 canvas.finishEditing(true);canvas.clear();
 for(const group of targets){
  if(expanded)open.add(group.id);
  else {open.delete(group.id);state.offsets.delete(group.id);}
 }
 refreshCanvas();
 if(expanded){
  const group=canvas.graph.groups.find(group=>group.id===id);
  if(group?.frame)canvas.revealFrame(group.frame);
 }
 renderProperties();canvas.svg.focus({preventScroll:true});return true;
}
function toggleCollection(id){return setCollectionExpanded(id,!activeCollections().has(id));}
function focusGraphNode(id,minZoom=0){
 const owner=collectionProjection.owners.get(id);
 revealCollection(owner);
 canvas.focusNode(id,minZoom);
}
function revealCollection(owner){
 const group=collectionProjection.hierarchy.ancestors(owner,true).find(item=>item.collection);
 if(group)setCollectionExpanded(group.id,true);
}
function locateGraphAuthor({key,start,end}){
 if(!doc()||canvas.gesture)return;
 if(key==='name'){
  const title=$('#doc-title');
  title.tabIndex=-1;title.focus({preventScroll:true});
  return;
 }
 if(key==='source'){
  if(doc().mode!=='text')return;
  const draft=codeDrafts[activeDocId];
  if(draft&&draft.text!==doc().source){
   toast('当前有未应用的源码草稿，请先处理草稿再定位。','warning');return;
  }
  graphAuthors.close();
  showGraphSource(session.writable);
  const editor=$('#code-editor');
  const offset=pos=>doc().source.slice(0,pos).replace(/\r\n?/g,'\n').length;
  editor.setSelectionRange(offset(start),offset(end));
  const line=editor.value.slice(0,editor.selectionStart).split('\n').length-1;
  editor.scrollTop=line*parseFloat(getComputedStyle(editor).lineHeight)-editor.clientHeight/2;
  return;
 }
 if(doc().mode!=='graph')return;
 const [kind,id]=key.split(':');
 setView('canvas');
 $('#editor-grid').classList.remove('show-mobile-inspector');
 const width=visibleCanvasWidth(canvas.container,graphAuthors);
 if(kind==='node'){
  focusGraphNode(id,.85);
  canvas.view.x-=(canvas.container.clientWidth-width)/2;
 }else{
  let point;
  if(kind==='edge'){
   const edge=graph().edges.find(item=>item.id===id);
   if(!edge)return;
   for(const node of [edge.source,edge.target])revealCollection(collectionProjection.owners.get(node));
   point=canvas.edgeElements.get(id)?.geometry.label;
   if(point)canvas.select([],id);
  }else if(kind==='group'){
   revealCollection(id);
   const group=canvas.graph.groups.find(item=>item.id===id);
   const frame=group&&groupFrame(group,canvas.nodesById);
   if(frame){
    point={x:frame.x+Math.min(100,frame.width/2),y:frame.y+24};
    canvas.select(group.nodeIds);
   }
  }
  if(!point)return;
  const zoom=Math.max(.85,canvas.view.zoom);
  canvas.view={zoom,x:width/2-point.x*zoom,y:canvas.container.clientHeight/2-point.y*zoom};
 }
 canvas.transform();
}
function moveCanvasNodes(positions){
 const cards=new Map(collectionProjection.graph.nodes.filter(node=>node.collectionId).map(node=>[node.id,node]));
 const cardMoves=[],nodeMoves=[];
 for(const position of positions){
  const card=cards.get(position.id);
  if(card)cardMoves.push(...collectionCardDropOperations(doc(),collectionProjection,card,position));
  else nodeMoves.push(position);
 }
 const ops=[...cardMoves,...(nodeMoves.length?collectionDropOperations(doc(),collectionProjection,nodeMoves):[])];
 return commit(ops,true,session.isShared&&ops.length===1&&ops[0].kind==='nodes:move'?{sharedGraph:true}:null);
}
function packCollection(){
 if(!requireGraph())return;
 if(selection.length+collectionSelection.length<2){toast('请先多选至少两个节点或 Collection。','warning');return;}
 const nodeIds=[...selection],collectionIds=[...collectionSelection],valid=captureGraphEdit();
 askText('打包为 Collection','双击卡片展开，双击分组标题收起。','新的 Collection',label=>{
  if(!valid()){toast('图表或编辑权限已改变。','warning');return;}
  try{if(commit(collectionOperations(doc(),{label,nodeIds,collectionIds}).ops))canvas.clear();}
  catch(error){toast(error.message,'error');}
 });
}
function followNameRouter(id){
 if(!session.project||projectManager.busy)return false;
 const from=graph().nodes.find(node=>node.id===id);
 if(!from?.nameRouter)return false;
 const documents=graphProject().documents,last=routerTrail.at(-1);
 const target=resolveNameRouter(documents,activeDocId,from.nameRouter,id);
 if(last?.targetDocId===activeDocId&&last.targetNodeId===id){
  const previous=documents.find(item=>item.id===last.docId&&item.mode==='graph');
  const origin=previous?.graph.nodes.find(node=>node.id===last.nodeId);
  const back=origin&&resolveNameRouter(documents,last.docId,origin.nameRouter,origin.id);
  if(target?.document.id===last.docId&&target.node.id===last.nodeId||
      from.nameRouter.kind==='anchor'&&back?.document.id===activeDocId&&back.node.id===id){
   returnFromNameRouter();return true;
  }
 }
 if(!target){toast('跳转另一端已删除或无法打开。','warning');return false;}
 routerTrail.push({docId:activeDocId,view:{...canvas.view},nodeId:id,targetDocId:target.document.id,targetNodeId:target.node.id});
 if(routerTrail.length>40)routerTrail.shift();
 if(activeDocId!==target.document.id)switchDoc(target.document.id);
 setView('canvas');focusGraphNode(target.node.id,.8);syncRouterTrail();return true;
}
function returnFromNameRouter(){
 if(projectManager.busy)return;
 while(routerTrail.length){
  const previous=routerTrail.pop();
  if(!graphProject().documents.some(item=>item.id===previous.docId&&item.mode==='graph'))continue;
  if(activeDocId!==previous.docId)switchDoc(previous.docId);
  setView('canvas');focusGraphNode(previous.nodeId);canvas.view=previous.view;canvas.transform();
  canvas.select(graph().nodes.some(node=>node.id===previous.nodeId)?[previous.nodeId]:[]);
  break;
 }
 syncRouterTrail();
}
function captureGraphEdit(){
 const origin=captureResourceSession(session),documentId=activeDocId;
 return ()=>matchesResourceSession(session,origin)&&activeDocId===documentId&&session.writable&&doc()?.mode==='graph'&&!projectManager.busy;
}

function openNameRouterPair(point=null){
 if(!requireGraph())return;
 const current=captureGraphEdit(),sourceId=activeDocId;
 const graphOptions=graphProject().documents.filter(item=>item.mode==='graph'&&(!isHomeDraftGraph(activeDocId)&&!isHomeDraftGraph(item.id)||item.id===activeDocId)).map(item=>
  `<option value="${esc(item.id)}"${item.id===sourceId?' selected':''}>${esc(item.name)}${item.id===sourceId?'（当前图表）':''}</option>`).join('');
 openModal('新建 NameRouter 跳转对','在当前图表放置入口，在所选图表放置出口。',`<form id="name-router-form"><label class="field"><span>跳转名称</span><input data-router-name required maxlength="120"></label><label class="field"><span>出口所在图表</span><select data-router-target required>${graphOptions}</select></label><p class="form-error" role="alert"></p><div class="modal-actions"><button type="button" class="button quiet" data-action="close-modal">取消</button><button class="button primary" type="submit">创建一对节点</button></div></form>`);
 const form=$('#name-router-form');
 form.onsubmit=event=>{
  event.preventDefault();
  const error=form.querySelector('.form-error');
  const name=form.querySelector('[data-router-name]').value.trim();
  if(!name){error.textContent='请输入跳转名称。';return;}
  const destination=graphProject()?.documents.find(item=>item.id===form.querySelector('[data-router-target]').value&&item.mode==='graph');
  if(!current()||!destination){error.textContent='图表或编辑权限已改变，请重新打开创建窗口。';return;}
  const stage=$('#canvas-stage');
  const center=point||{x:(stage.clientWidth/2-canvas.view.x)/canvas.view.zoom,y:(stage.clientHeight/2-canvas.view.y)/canvas.view.zoom};
  const sourceDocument=doc();
  const local=destination.id===sourceId;
  const displayedSource={...sourceDocument,graph:collectionProjection.graph};
  const {entry,exit,ops}=routerPairOperations(displayedSource,local?displayedSource:destination,{name,entryPosition:center});
  const placed=placementForNewNodes(local?[entry,exit]:[entry]);
  for(const node of placed.nodes)Object.assign(ops.find(op=>op.node?.id===node.id).node,node);
  ops.push(...placed.groupOps);
  if(!local)for(const update of groupUpdatesForPositions(destination.graph,[exit]))ops.push({kind:'group:update',docId:destination.id,...update});
  if(commit(ops)){closeModal();setTool('select');canvas.select([entry.id]);}
 };
}
function relinkNameRouter(aliasId){
 if(!requireGraph())return;
 const options=graphProject().documents.filter(item=>item.mode==='graph'&&(isHomeDraftGraph(activeDocId)||!isHomeDraftGraph(item.id))).flatMap(document=>document.graph.nodes
  .filter(node=>node.nameRouter?.kind==='anchor').map(node=>({docId:document.id,nodeId:node.id,name:node.nameRouter.name,label:`${node.nameRouter.name} · ${document.name}`})));
 if(!options.length){toast('没有可用的跳转出口。','warning');return;}
 const current=captureGraphEdit();
 openModal('更换跳转目标','',`<form id="name-router-form"><label class="field"><span>查找跳转目标</span><input type="search" data-router-search></label><label class="field"><span>跳转目标</span><select data-router-target required></select></label><p class="form-error" role="alert"></p><div class="modal-actions"><button type="button" class="button quiet" data-action="close-modal">取消</button><button class="button primary" type="submit">更换</button></div></form>`);
 const form=$('#name-router-form'),search=form.querySelector('[data-router-search]'),list=form.querySelector('[data-router-target]');
 const fill=()=>{
  const query=search.value.trim().toLowerCase();
  list.replaceChildren(...options.flatMap((entry,i)=>entry.label.toLowerCase().includes(query)?[new Option(entry.label,String(i))]:[]));
  form.querySelector('[type=submit]').disabled=!list.options.length;
 };
 search.oninput=fill;fill();
 form.onsubmit=event=>{
  event.preventDefault();
  const selected=list.value===''?null:options[Number(list.value)];
  const target=selected&&resolveNameRouter(graphProject().documents,activeDocId,{kind:'alias',docId:selected.docId,nodeId:selected.nodeId});
  const alias=graph().nodes.find(node=>node.id===aliasId&&node.nameRouter?.kind==='alias');
  if(!current()||!target||!alias){form.querySelector('.form-error').textContent='当前图表、跳转目标或权限已改变，请重新选择。';return;}
  const nameRouter={kind:'alias',nodeId:target.node.id,...(target.document.id!==activeDocId?{docId:target.document.id}:{})};
  if(commit([{kind:'node:update',docId:activeDocId,id:alias.id,patch:{nameRouter}}]))closeModal();
 };
}
function setInspector(tab){inspectorTab=tab;for(const b of document.querySelectorAll('[data-inspector]')){b.classList.toggle('active',b.dataset.inspector===tab);b.setAttribute('aria-selected',b.dataset.inspector===tab);}
 $('#properties-panel').hidden=tab!=='properties';$('#code-panel').hidden=tab!=='code';if(tab==='code')renderCode();else renderProperties();}
function sourceFor(d=doc(),metadata=false){return d.mode==='text'?d.source:serializeMermaid(d.graph,{metadata});}
function renderCode(){const d=doc();if(!d)return;const draft=codeDrafts[d.id];const editor=$('#code-editor');editor.readOnly=!session.writable;const value=draft?.text??sourceFor(d,false);if(editor.value!==value)editor.value=value;renderCodeState();}
function renderCodeState(){const editor=$('#code-editor'),draft=codeDrafts[activeDocId];$('#code-lines').textContent=Array.from({length:editor.value.split('\n').length},(_,i)=>i+1).join('\n');$('#code-state').classList.toggle('dirty',!!draft);$('#code-state').textContent=draft?(draft.pending?'源码正在等待保存确认 · 草稿仍保留':draft.base!==fingerprint(doc())?'有新的图表修改 · 应用时将保护当前版本':'有未应用的源码草稿'):'与画布同步 · 编辑后点击应用';}
function setSourceDraft(text){
 const old=codeDrafts[activeDocId];
 codeDrafts[activeDocId]={id:makeId('source'),text,base:old?.base??fingerprint(doc()),pending:old?.pending||false};
 persistDrafts();
}
function sourceSubmission(documentId,draft){
 const submitted={...draft,id:draft.id||makeId('source')};
 return {kind:'source-draft',docId:documentId,draftWriter,draft:submitted};
}
function submitSource(ops, context){
 codeDrafts[context.docId]={...context.draft,pending:context.draft.id};
 persistDrafts();
 if(commit(ops,true,context))return true;
 if(codeDrafts[context.docId]?.pending===context.draft.id)codeDrafts[context.docId].pending=false;
 persistDrafts();renderCode();return false;
}
function restoreOps(before,after){const ops=[];if(before.name!==after.name)ops.push({kind:'project:rename',name:before.name});for(const d of before.documents){const next=after.documents.find(n=>n.id===d.id);if(!next){ops.push({kind:'doc:add',document:d});continue;}if(JSON.stringify(d)!==JSON.stringify(next)){ops.push({kind:'doc:update',docId:d.id,patch:{mode:'graph'}});ops.push({kind:'graph:replace',docId:d.id,graph:d.graph});ops.push({kind:'doc:update',docId:d.id,patch:{name:d.name,mode:d.mode,source:d.source}});}}for(const d of after.documents)if(!before.documents.some(n=>n.id===d.id))ops.push({kind:'doc:remove',docId:d.id});return ops;}
function commit(ops,record=true,context=null){
 let pushed=false;const priorRedo=redo;
 try{
  const touchesDraft=ops.some(operation=>isHomeDraftGraph(operation.docId));
  if(touchesDraft&&!ops.every(operation=>operation.docId===homeDraftGraphId))throw new Error('请先保存首页，再让这个关系图与其他资料一起修改。');
  const before=copy(touchesDraft?graphProject():session.project),after=applyOperations(before,ops);
  if(JSON.stringify(before)!==JSON.stringify(after)){
   if(record){
    const sharedGraph=context?.sharedGraph&&ops.length===1&&ops[0].expected;
    history.push(sharedGraph?{sharedGraph:true,undo:reverseGraphEdit(ops),redo:copy(ops)}
     :{undo:restoreOps(before,after),redo:copy(ops)});
    pushed=true;redo=[];
   }
   if(touchesDraft){
    writeHomeGraphDraft(before.documents.find(item=>item.id===homeDraftGraphId),after.documents.find(item=>item.id===homeDraftGraphId));
    renderProject(session.project,{origin:'home-draft'});
   }else session.commit(ops,context);
   if(history.length>30)history.shift();
   if(!touchesDraft)return true;
  }
  if(context)session.callbacks.onOutcome?.({context,status:'ack',project:touchesDraft?graphProject():session.project});
  return true;
 }catch(error){
  if(pushed){history.pop();redo=priorRedo;}
  toast(error.message,'error');refreshCanvas();return false;
 }
}
function reverseGraphEdit([op]){
 return [op.kind==='nodes:move'?{...op,positions:op.expected,expected:op.positions}:{...op,patch:op.expected,expected:op.patch}];
}
function travelGraph(from,to,direction,context){
 const item=from.pop();if(!item)return false;
 const options=item.sharedGraph?{...context,sharedGraph:true}:context;
 const ops=item.sharedGraph?rebaseShared(session.project,{ops:item[direction],context:options}).ops:item[direction];
 if(!commit(ops,false,options)){from.push(item);return false;}
 if(item.sharedGraph)item[direction==='undo'?'redo':'undo']=reverseGraphEdit(ops);
 to.push(item);renderProject(session.project);return true;
}
function undoAction(context=null){return travelGraph(history,redo,'undo',context);}
function redoAction(context=null){return travelGraph(redo,history,'redo',context);}
function sendPresence(cursor=lastPresence){
 if(!session.isShared||!session.ready||!activeDocId||isHomeDraftGraph(activeDocId))return;
 session.sendPresence({docId:activeDocId,...graphPresence(canvas,cursor)});
}
$('#canvas-stage').addEventListener('pointerleave',()=>{lastPresence=null;sendPresence();});
function attachLiveLabel(input,item,kind){
 if(!session.isShared||isHomeDraftGraph(activeDocId))return;
 const docId=activeDocId,pid=currentProjectId,room=session.room,isTitle=kind==='doc:update';
 let lastChange;
 return liveLabel(input,{
  id:item.id,docId,kind,value:isTitle?item.name:item.label,
  read:()=>{
   if(pid!==currentProjectId||room!==session.room||docId!==activeDocId||!session.writable||doc()?.id!==docId)return;
   if(isTitle)return doc().name;
   if(doc().mode==='graph')return (kind==='node:update'?graph().nodes:kind==='group:update'?graph().groups:graph().edges).find(el=>el.id===item.id)?.label;
  },
  write:(op,undoValue)=>{
   const previous=history.at(-1);
   if(!commit([op],true,{sharedGraph:true}))return false;
   // Network flushes are not user undo boundaries. The live editor rebases
   // its opening value when peers type, so undo keeps their inserted text.
   const current=history.at(-1),key=isTitle?'name':'label';
   if(!current?.sharedGraph||current===previous)return true;
   if(lastChange && previous===lastChange && history.at(-2)===previous){
    history.splice(-2,1);
    current.undo[0].patch[key]=undoValue;
    current.redo[0].expected[key]=undoValue;
    if(op.patch[key]===undoValue)history.pop();
   }
   lastChange=current;
   $('#undo-btn').disabled=!history.length;
   return true;
  },publish:()=>sendPresence()
 });
}
function finishTitle(save,cancel=false){
 const edit=titleEdit;if(!edit)return;
 titleEdit=null;
 const {input,docId,pid,original}=edit;
 const valid=docId===activeDocId&&pid===currentProjectId&&session.writable;
 const name=input.value.trim();
 if(input.sharedGraph)input.sharedGraph.finish(valid&&save,valid&&cancel);
 else if(valid&&save&&name&&name!==original)commit([{kind:'doc:update',docId,patch:{name},expected:{name:original}}]);
 if(valid&&save&&!name)toast('图表名称不能为空，已保留上次的名称。','warning');
 $('#doc-title').textContent=doc()?.name??'';
}
function editTitle(){
 if(!session.writable||!doc())return;
 if(titleEdit){titleEdit.input.focus();return;}
 canvas.finishEditing(true);
 const input=document.createElement('input');
 input.type='text';input.className='graph-name-editor';input.value=doc().name;input.maxLength=120;
 input.setAttribute('aria-label','重命名图表');
 titleEdit={input,docId:activeDocId,pid:currentProjectId,original:doc().name};
 attachLiveLabel(input,doc(),'doc:update');
 let composing=false;
 input.addEventListener('compositionstart',()=>{composing=true;});
 input.addEventListener('compositionend',()=>{composing=false;});
 input.addEventListener('keydown',event=>{
  event.stopPropagation();
  if(composing||event.isComposing||event.keyCode===229||!['Enter','Escape'].includes(event.key))return;
  event.preventDefault();finishTitle(event.key==='Enter',event.key==='Escape');
 });
 input.addEventListener('blur',()=>{if(titleEdit?.input===input)finishTitle(true);});
 $('#doc-title').replaceChildren(input);input.focus({preventScroll:true});input.select();
}
function requireGraph(){if(!session.writable){toast('当前为只读访问或连接尚未恢复，暂时不能编辑。','warning');return false;}if(doc().mode==='text'){toast('此图使用源码模式，请在 Markdown 面板编辑。','warning');setInspector('code');return false;}return true;}
function placementForNewNodes(nodes){
 return collectionPlacement(doc(),collectionProjection,nodes);
}
const nodeCoordinate=value=>Math.max(-100000,Math.min(100000,Math.round(value)));
const canvasMiddle=()=>({x:($('#canvas-stage').clientWidth/2-canvas.view.x)/canvas.view.zoom,y:($('#canvas-stage').clientHeight/2-canvas.view.y)/canvas.view.zoom});
const edgeBetween=(source,target,sourcePort='auto',targetPort='auto')=>({id:makeId('e'),source,target,sourcePort,targetPort,label:'',direction:'forward',style:'solid'});
function addNode(pos,{label='新节点',note}={}){
 if(!requireGraph())return;
 const p=pos||canvasMiddle(),n=createNode(label,0,0,{shape:'rounded',autoSize:true,...(note?{note,color:'amber'}:{})});
 Object.assign(n,{x:nodeCoordinate(p.x-n.width/2),y:nodeCoordinate(p.y-n.height/2)});
 saveNewNodes([n]);
}
function saveNewNodes(nodes,edges=[]){
 const placement=placementForNewNodes(nodes);
 if(!commit([...placement.nodes.map(node=>({kind:'node:add',docId:activeDocId,node})),...placement.groupOps,...edges.map(edge=>({kind:'edge:add',docId:activeDocId,edge}))]))return false;
 canvas.select(nodes.map(node=>node.id));setTool('select');setInspector('properties');return true;
}
function addConnectedNode(id,side){
 if(!requireGraph())return;
 const source=canvas.nodesById.get(id),opposite={top:'bottom',right:'left',bottom:'top',left:'right'}[side];
 if(!source||source.collectionId||source.note||!opposite||canvas.occupiedPorts.get(id)?.has(side))return;
 const n=createNode('新节点',0,0,{shape:'rounded',color:source.color,autoSize:true});
 const horizontal=side==='left'||side==='right';
 const area=canvas.graph.nodes;
 const spacing=56,step=(horizontal?n.width:n.height)+spacing;
 const baseX=horizontal?(side==='left'?source.x-n.width-spacing:source.x+source.width+spacing):source.x+(source.width-n.width)/2;
 const baseY=horizontal?source.y+(source.height-n.height)/2:side==='top'?source.y-n.height-spacing:source.y+source.height+spacing;
 const sign=side==='left'||side==='top'?-1:1;
 for(let i=0;i<=area.length;i++){
  n.x=nodeCoordinate(baseX+(horizontal?sign*i*step:0));n.y=nodeCoordinate(baseY+(horizontal?0:sign*i*step));
  if(!area.some(other=>n.x<other.x+other.width+12&&n.x+n.width+12>other.x&&n.y<other.y+other.height+12&&n.y+n.height+12>other.y))break;
 }
 saveNewNodes([n],[edgeBetween(id,n.id,side,opposite)]);
}
function addEdge(source,target,{sourcePort='auto',targetPort='auto'}={}){if(!requireGraph())return;const e=edgeBetween(source,target,sourcePort,targetPort);if(commit([{kind:'edge:add',docId:activeDocId,edge:e}])){canvas.select([],e.id);setInspector('properties');toast('关系已连接，可拖动两端调整连接点。');}}
function removeSelection(){if(!requireGraph())return;const ops=selection.map(id=>({kind:'node:remove',docId:activeDocId,id}));if(selectedEdge)ops.push({kind:'edge:remove',docId:activeDocId,id:selectedEdge});if(ops.length){commit(ops);canvas.clear();}}
function setTool(tool){currentTool=tool;canvas.setTool(tool);for(const b of document.querySelectorAll('[data-tool]'))b.classList.toggle('active',b.dataset.tool===tool);$('#status-hint').textContent=tool==='connect'?'拖动或依次点击两个连接点 · Esc 取消':tool==='node'?'点击画布放置节点 · Esc 返回选择':'双击节点编辑 · 拖拽移动 · 空格平移';}
function updateNode(id,patch){if(requireGraph())commit([{kind:'node:update',docId:activeDocId,id,patch:nodeEditPatch(graph().nodes.find(node=>node.id===id),patch)}]);}
function updateSelectedNodes(build){
 if(!requireGraph()||!selection.length)return;
 const selected=new Set(selection);
 commit(graph().nodes.filter(node=>selected.has(node.id)).map(node=>({kind:'node:update',docId:activeDocId,id:node.id,patch:nodeEditPatch(node,build(node))})));
 renderProperties();
}
function updateEdge(id,patch){if(requireGraph())commit([{kind:'edge:update',docId:activeDocId,id,patch}]);}
const lineTypeControl=$('#edge-line-type'),resetEdgeBend=$('#reset-edge-bend');
lineTypeControl.addEventListener('change',()=>{if(selectedEdge)updateEdge(selectedEdge,{lineType:lineTypeControl.value});});
resetEdgeBend.addEventListener('click',()=>{if(selectedEdge)updateEdge(selectedEdge,{bend:null,waypoints:[],curveControls:null});});
function renderEdgeToolbar(){
 const edge=view==='canvas'&&doc()?.mode==='graph'?graph().edges.find(item=>item.id===selectedEdge):null;
 lineTypeControl.parentElement.hidden=view!=='canvas'||doc()?.mode!=='graph';
 lineTypeControl.disabled=!edge||!session.writable;
 resetEdgeBend.hidden=!(edge?.bend||edge?.waypoints?.length||edge?.curveControls)||!session.writable;
 lineTypeControl.value=edge?.lineType||'auto';
}
function copySelection(){if(!selection.length)return false;const ids=new Set(selection);clipboard={docId:activeDocId,nodes:graph().nodes.filter(n=>ids.has(n.id)).map(copy),edges:graph().edges.filter(e=>ids.has(e.source)&&ids.has(e.target)).map(copy)};toast(`已复制 ${selection.length} 个节点`);return true;}
function clipboardNodes(nodes,docId,ids=new Map(),groups=new Set()){
 const included=new Set(nodes.map(node=>node.id));
 return nodes.map(node=>{
  const result=copy(node),route=result.nameRouter;
  if(result.note?.anchor){
   const anchor=result.note.anchor;
   const keep=anchor.kind==='node'?included.has(anchor.id):groups.has(anchor.id);
   result.note={style:result.note.style,...(keep?{anchor:{...anchor,id:ids.get(anchor.id)||anchor.id}}:{})};
  }
  if(!route||route.docId&&route.docId!==docId)return result;
  if(route.kind==='anchor'){
   result.nameRouter={kind:'anchor',name:route.name,...(included.has(route.nodeId)?{nodeId:ids.get(route.nodeId)||route.nodeId}:{})};
   return result;
  }
  const mapped=ids.get(route.nodeId);
  result.nameRouter={kind:'alias',nodeId:mapped||route.nodeId,
   ...(!included.has(route.nodeId)&&docId?{docId}:{}),
  };
  return result;
 });
}
function pasteSelection(point,{link=selection[0]}={}){
 if(!clipboard?.nodes.length||!requireGraph())return;
 const ids=new Map(clipboard.nodes.map(node=>[node.id,makeId('n')]));
 const source=clipboard.nodes.length===1&&!clipboard.nodes[0].note&&canvas.nodesById.get(link);
 const dx=point?point.x-Math.min(...clipboard.nodes.map(node=>node.x)):source?source.x+source.width+48-clipboard.nodes[0].x:35;
 const dy=point?point.y-Math.min(...clipboard.nodes.map(node=>node.y)):35;
 const nodes=clipboardNodes(clipboard.nodes,clipboard.docId,ids)
  .map(node=>({...node,id:ids.get(node.id),x:nodeCoordinate(node.x+dx),y:nodeCoordinate(node.y+dy)}));
 const edges=clipboard.edges.map(edge=>({...copy(edge),id:makeId('e'),source:ids.get(edge.source),target:ids.get(edge.target)}));
 if(source&&!source.note)edges.push(edgeBetween(source.id,nodes[0].id));
 saveNewNodes(nodes,edges);
}

const GRAPH_CLIPBOARD_TYPE='application/x-wenshu-graph+json';
const canvasClipboardTarget=event=>view==='canvas'&&!$('#modal').open&&!canvas.editing&&!canvas.gesture&&!event.target.closest?.('input,textarea,select,[contenteditable="true"],[contenteditable=""],.author-panel,.author-toggle');
function selectedClipboardGraph(){
 const selected=new Set(clipboard.nodes.map(node=>node.id));
 const groups=graph().groups.filter(group=>group.nodeIds.length&&group.nodeIds.every(id=>selected.has(id))).map(copy);
 const groupIds=new Set(groups.map(group=>group.id));
 for(const group of groups){
  const parent=collectionProjection.hierarchy.ancestors(group.id).find(ancestor=>groupIds.has(ancestor.id));
  if(parent)group.parentId=parent.id;else delete group.parentId;
 }
 return {...emptyGraph(),direction:graph().direction,nodes:clipboardNodes(clipboard.nodes,clipboard.docId,new Map(),groupIds),edges:clipboard.edges,groups};
}
document.addEventListener('copy',event=>{
 if(!canvasClipboardTarget(event)||!selection.length||!event.clipboardData)return;
 if(!copySelection())return;
 const value=selectedClipboardGraph();
 clipboard.text=serializeMermaid(value,{metadata:true});
 event.clipboardData.setData('text/plain',clipboard.text);
 try{event.clipboardData.setData(GRAPH_CLIPBOARD_TYPE,JSON.stringify({version:1,graph:value}));}catch{/* Standard Mermaid text remains available when a browser rejects custom MIME. */}
 event.preventDefault();
});
document.addEventListener('paste',event=>{
 if(!canvasClipboardTarget(event)||!event.clipboardData)return;
 const data=event.clipboardData;
 if(!session.writable){toast('当前会话不允许修改图表。','error');return;}
 if(data.files?.length){event.preventDefault();void importGraphFiles([...data.files]);return;}
 try{
  const types=[...data.types];if(types.length>64)throw new Error('剪贴板数据类型过多，请使用文件导入');
  const custom=Object.fromEntries(types.filter(type=>!['text/plain','text/html',GRAPH_CLIPBOARD_TYPE].includes(type)).map(type=>[type,data.getData(type)]));
  const text=data.getData('text/plain'),html=data.getData('text/html'),internal=data.getData(GRAPH_CLIPBOARD_TYPE);
  if(!text&&!html&&!internal&&!Object.values(custom).some(Boolean)){toast('剪贴板没有提供可读取的节点关系，可导入 .xmind 文件。','error');return;}
  if(new TextEncoder().encode(text+html+internal+Object.values(custom).join('')).byteLength>MINDMAP_LIMITS.inputBytes)throw new Error('剪贴板内容不能超过 8 MiB');
  let parsed,ownCopy=false;
  if(internal){const value=JSON.parse(internal);if(value.version!==1||!value.graph)throw new Error('复制的图形数据格式不受支持');parsed={documents:[{id:'clipboard',name:'粘贴的节点',mode:'graph',source:'',graph:value.graph}],warnings:[]};ownCopy=true;}
  else{const blocks=extractMermaidBlocks(text),source=blocks.length===1?blocks[0].source:text;if(/^\s*(?:%%[^\n]*\n\s*)*(flowchart|graph)\s/.test(source)){const converted=parseMermaid(source);if(!converted.graph)throw new Error('此 Mermaid 文本不能转换成节点关系');parsed={documents:[{id:'clipboard',name:'粘贴的节点',mode:'graph',source:'',graph:converted.graph}],warnings:[]};ownCopy=clipboard?.text===text;}else parsed=parseMindmapClipboard({text,html,types,custom});}
  if(!parsed){
   const extracted=text||new DOMParser().parseFromString(html,'text/html').body.textContent;
   if(!extracted.trim())return;
   event.preventDefault();addNode(null,{label:extracted.slice(0,2048)});
   if(extracted.length>2048)toast('仅粘贴前 2048 个字符。','warning');
   return;
  }
  event.preventDefault();if(!requireGraph())return;
  const stage=$('#canvas-stage');let position={x:(stage.clientWidth/2-canvas.view.x)/canvas.view.zoom,y:(stage.clientHeight/2-canvas.view.y)/canvas.view.zoom};
  if(ownCopy&&parsed.documents[0]?.graph.nodes.length){const nodes=parsed.documents[0].graph.nodes;position={x:(Math.min(...nodes.map(n=>n.x))+Math.max(...nodes.map(n=>n.x+n.width)))/2+35,y:(Math.min(...nodes.map(n=>n.y))+Math.max(...nodes.map(n=>n.y+n.height)))/2+35};}
  const plan=prepareMindmapImport(graphProject(),parsed,{targetDocumentId:activeDocId,position});
  const source=ownCopy&&selection.length===1&&plan.result.nodeIds.length===1&&graph().nodes.find(node=>node.id===selection[0]&&!node.note);
  const copied=plan.documents[0]?.graph.nodes[0];
  if(source&&!copied?.note)plan.ops.push({kind:'edge:add',docId:activeDocId,edge:edgeBetween(source.id,plan.result.nodeIds[0])});
  if(commit(plan.ops)){canvas.select(plan.result.nodeIds);setTool('select');setInspector('properties');const warnings=mindmapWarnings(parsed);toast(`已粘贴 ${plan.result.nodeIds.length} 个节点${warnings.length?'；'+warnings.slice(0,3).join(' ')+(warnings.length>3?`（共 ${warnings.length} 项转换提示）`:''):''}`);}
 }catch(error){event.preventDefault();toast(`粘贴未完成：${error.message}`,'error');}
});

const nodeShapes={rounded:'圆角',rect:'矩形',diamond:'菱形',circle:'圆形',stadium:'胶囊',cylinder:'数据库',hexagon:'六边形',parallelogram:'平行四边形',subroutine:'子流程'};
const noteStyles={sticky:'便利贴',bubble:'气泡',card:'卡片'};
const colorFields={fill:'填充色',stroke:'边框色',text:'文字色',marker:'标记色'};
const cachedNodeColorsKey='linkweave:graph-node-colors';
function recentNodeColors(){
 try{return JSON.parse(localStorage.getItem(cachedNodeColorsKey)||'[]').filter(value=>/^#[0-9a-f]{6}$/i.test(value)).slice(0,10);}catch{return [];}
}
function cacheNodeColor(color){
 try{localStorage.setItem(cachedNodeColorsKey,JSON.stringify([color,...recentNodeColors().filter(value=>value!==color)].slice(0,10)));}catch{}
}
function nodeStyleOptions(choices,value,blank=''){
 return (blank?`<option value="">${esc(blank)}</option>`:'')+Object.entries(choices).map(([key,label])=>`<option value="${esc(key)}"${String(value)===key?' selected':''}>${esc(label)}</option>`).join('');
}
function nodeStyleControls(nodes){
 const first=nodes[0],common=read=>nodes.every(node=>read(node)===read(first))?read(first):undefined;
 const appearance=node=>nodeAppearance(node)||{};
 const value=(key,fallback)=>common(node=>appearance(node)[key]??fallback);
 const styleChoices=(key,title,choices,fallback)=>`<label class="field"><span>${title}</span>
  <select data-node-style="${key}">${nodeStyleOptions(choices,value(key,fallback),'混合样式')}</select></label>`;
 const number=(key,title,min,max,fallback)=>`<label class="field"><span>${title}</span><input type="number" min="${min}" max="${max}" data-node-style="${key}" value="${value(key,fallback)??''}"></label>`;
 const colors=Object.entries(PALETTE).map(([key,p])=>`<button class="swatch ${common(node=>node.color)===key?'active':''}" title="${p.label}" aria-label="${p.label}" data-color="${key}" style="background:${p.fill}"></button>`).join('');
 const cache=recentNodeColors().map(color=>`<button aria-label="使用最近使用的颜色 ${color}" data-custom-node-color="${color}" style="background:${color}"></button>`).join('');
 const field=(key,label)=>`<label class="field"><span>${label}</span><input type="color" data-node-paint="${key}" value="${/^#[0-9a-f]{6}$/i.test(appearance(first)[key]??'')?appearance(first)[key]:PALETTE[first.color][key]||'#258374'}"></label>`;
 return `<div class="field-label">节点形状</div><div class="shape-grid">${Object.entries(nodeShapes).map(([shape,label])=>
  `<button class="shape-button ${common(node=>node.shape)===shape?'active':''}" data-shape="${shape}">${icon(shape==='diamond'?'diamond':'rect',13)}${label}</button>`).join('')}</div>
 <div class="graph-node-colors"><span class="field-label">颜色主题</span><div class="swatches">${colors}</div>
  <div class="field-grid">${field('fill',colorFields.fill)}${field('stroke',colorFields.stroke)}${field('text',colorFields.text)}${field('marker',colorFields.marker)}</div>
  ${cache?`<label class="field"><span>最近使用的颜色应用到</span><select id="recent-node-color-field">${nodeStyleOptions(colorFields,'fill')}</select></label><div class="swatches">${cache}</div>`:''}
 </div>
 <details class="graph-node-appearance" data-node-section="type"><summary>字体与文字</summary>
 <div class="field-grid">${styleChoices('fontFamily','字体',{sans:'无衬线',serif:'衬线',mono:'等宽'},'sans')}
 ${number('fontSize','字号',8,48,15)}${styleChoices('fontWeight','字重',{400:'常规',600:'半粗',700:'粗体'},600)}
 ${styleChoices('fontStyle','字形',{normal:'常规',italic:'斜体'},'normal')}
 ${styleChoices('textDecoration','文字样式',{none:'无',underline:'下划线','line-through':'删除线'},'none')}
 ${styleChoices('textAlign','对齐方式',{start:'靠左',middle:'居中',end:'靠右'},first.note?'start':'middle')}</div></details>
 <details class="graph-node-appearance" data-node-section="outline"><summary>边框与标记</summary>
 <div class="field-grid">${number('strokeWidth','边框粗细',0,8,1)}${number('radius','圆角',0,64,12)}
 ${styleChoices('strokeStyle','边框线型',{solid:'实线',dashed:'虚线',dotted:'点线'},'solid')}
 ${styleChoices('kind','边框外观',{box:'框',underline:'底线'},'box')}
 ${styleChoices('markerSide','标记位置',{left:'左侧',right:'右侧',top:'上侧',bottom:'下侧'},'left')}
 ${styleChoices('markerShape','标记样式',{dot:'圆点',diamond:'菱形',flag:'旗帜',bar:'色条'},'dot')}</div>
 <button class="button quiet" data-clear-node-style="marker">清除标记</button></details>`;
}
function setNodeAppearance(key,value){
 updateSelectedNodes(node=>{
  const palette=PALETTE[node.color];
  const appearance=node.appearance||{kind:'box',fill:palette.fill,stroke:palette.stroke,text:palette.text,fontSize:15,fontWeight:600,paddingX:14,paddingY:8};
  const next={...appearance,[key]:value};
  if(key==='fill'&&value!=='none'){
   const ratio=(first,second)=>{
    const luminance=color=>{
     const rgb=color.match(/[a-f0-9]{2}/gi).map(hex=>parseInt(hex,16)/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
     return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
    };
    const a=luminance(first),b=luminance(second);
    return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
   };
   if((!node.appearance?.text||node.appearance.text===palette.text)&&ratio(value,palette.text)<4.5){
    next.text=ratio(value,'#ffffff')>=ratio(value,'#17211e')?'#ffffff':'#17211e';
   }
  }
  return {appearance:next};
 });
}
function noteControls(graph,node){
 const anchor=node.note.anchor;
 const options={'none':'独立备注',
  ...Object.fromEntries(graph.nodes.filter(other=>!other.note).map(other=>['node:'+other.id,'节点 · '+other.label])),
  ...Object.fromEntries(graph.groups.map(group=>['group:'+group.id,'分组 · '+group.label]))};
 return `<div class="field-grid"><label class="field"><span>备注样式</span><select id="note-style">${nodeStyleOptions(noteStyles,node.note.style)}</select></label>
  <label class="field"><span>与谁一起移动</span><select id="note-anchor">${nodeStyleOptions(options,anchor?anchor.kind+':'+anchor.id:'none')}</select></label></div>`;
}
function bindNodeStyleControls(panel){
 for(const field of panel.querySelectorAll('[data-node-style],[data-node-paint]'))field.addEventListener('change',event=>{
  const input=event.currentTarget,key=input.dataset.nodeStyle||input.dataset.nodePaint;
  if(!input.value||!input.validity.valid)return;
  const value=input.type==='number'||key==='fontWeight'?Number(input.value):input.value;
  if(input.dataset.nodePaint)cacheNodeColor(graphPaint(value));
  setNodeAppearance(key,value);
 });
}
function renderProperties(){
 renderEdgeToolbar();
 const panel=$('#properties-panel'),selectionKey=JSON.stringify([selection,collectionSelection,selectedEdge]),active=document.activeElement;
 if(panel.dataset.selection===selectionKey&&panel.contains(active)&&active.matches('input,textarea,select'))return;
 const openSections=new Set([...panel.querySelectorAll('details[data-node-section][open]')].map(item=>item.dataset.nodeSection));
 const restoreNodeSections=()=>{for(const item of panel.querySelectorAll('details[data-node-section]'))item.open=openSections.has(item.dataset.nodeSection);};
 panel.dataset.selection=selectionKey;
 const d=doc();if(!d)return;
 if(d.mode==='text'){
  panel.innerHTML=`<h2 class="panel-title">Mermaid 源码</h2><p class="panel-description">这张图包含专用图表语法或复杂样式。请通过源码编辑，标准 Mermaid 引擎会负责渲染。</p><div class="text-mode-info">拖拽编辑适用于节点与关系图。时序图、甘特图等专用语法以源码模式保留，避免转换时丢失信息。</div><button class="button primary" data-action="show-code">编辑 Mermaid 源码</button>`;return;
 }
 const n=d.graph.nodes.find(n=>selection.length===1&&n.id===selection[0]);const e=d.graph.edges.find(e=>e.id===selectedEdge);
 if(collectionSelection.length){
  const count=collectionSelection.length+selection.length;
  const pack=count>1&&session.writable?`<button class="button primary" data-action="collection-pack">${icon('group',17)} 打包为 Collection</button>`:'';
  const nodes=d.graph.nodes.filter(node=>selection.includes(node.id));
  panel.innerHTML=`<h2 class="panel-title">${count>1?'已选中 '+count+' 项':esc(collectionProjection.hierarchy.byId.get(collectionSelection[0]).label)}</h2>
   ${nodes.length?nodeStyleControls(nodes):''}${pack}`;
  if(nodes.length){restoreNodeSections();bindNodeStyleControls(panel);}
  return;
 }
 if(n){
 const group=d.graph.groups.find(g=>g.nodeIds.includes(n.id));
 const relations=n.note?'':`<div class="panel-divider"></div><div class="field-label">连接到这个节点</div><div class="relation-list">${d.graph.edges.filter(e=>e.source===n.id||e.target===n.id).map(e=>{const other=d.graph.nodes.find(k=>k.id===(e.source===n.id?e.target:e.source));return `<button class="relation-row" data-select-edge="${e.id}">${icon('edge',13)}<span>${esc(other?.label||'')} ${e.label?'· '+esc(e.label):''}</span></button>`;}).join('')||'<p class="panel-description">拖动节点边缘的圆点，开始连接。</p>'}</div>`;
 panel.innerHTML=`<h2 class="panel-title">${n.note?'备注属性':'节点属性'}</h2><label class="field"><span>${n.note?'备注文字':'节点文字'}</span><textarea id="node-label" maxlength="2048">${esc(n.label)}</textarea></label>
 ${n.note?noteControls(d.graph,n):''}<label class="graph-node-auto"><input id="node-auto-size" type="checkbox" ${n.autoSize?'checked':''}>根据文字自适应大小</label>
 <div class="field-grid"><label class="field"><span>宽度</span><input id="node-width" type="number" min="16" max="4096" value="${n.width}"></label><label class="field"><span>高度</span><input id="node-height" type="number" min="16" max="4096" value="${n.height}"></label></div>
 ${nodeStyleControls([n])}${relations}${group?`<div class="panel-divider"></div><div class="field-label">分组：${esc(group.label)}</div><button class="button quiet" data-action="ungroup">解散分组</button>`:''}
 <button class="delete-button" data-action="delete">${icon('trash',14)} ${n.note?'删除备注':'删除节点与关联连线'}</button>`;
 restoreNodeSections();bindNodeStyleControls(panel);
 if(!attachLiveLabel($('#node-label'),n,'node:update'))$('#node-label').addEventListener('change',event=>updateNode(n.id,{label:event.target.value}));
 $('#node-auto-size').onchange=event=>{
  updateNode(n.id,{autoSize:event.target.checked});event.target.blur();renderProperties();
 };
 for(const key of ['width','height'])$(`#node-${key}`).addEventListener('change',event=>{
  const input=event.currentTarget;
  if(input.validity.valid&&input.value)updateNode(n.id,{[key]:input.valueAsNumber,autoSize:false});
  $('#node-auto-size').checked=false;
 });
 if(n.note){
  const saveNote=()=>{
   const [kind,id]=$('#note-anchor').value.split(':'),note={style:$('#note-style').value,...(id?{anchor:{kind,id}}:{})};
   if(JSON.stringify(note.anchor)===JSON.stringify(n.note.anchor)){updateNode(n.id,{note});return;}
   // Preserve the visible position when changing attachment to a projected group.
   const before=canvas.nodesById.get(n.id)||n,owner=kind==='node'?collectionProjection.owners.get(id):id||d.graph.groups.find(group=>group.nodeIds.includes(n.id))?.id;
   const offset=collectionProjection.groupOffsets.get(owner)||{x:0,y:0};
   updateNode(n.id,{note,x:nodeCoordinate(before.x-offset.x),y:nodeCoordinate(before.y-offset.y)});
  };
  $('#note-style').onchange=saveNote;$('#note-anchor').onchange=saveNote;
 }
 if(!session.writable)for(const element of panel.querySelectorAll('textarea,input,select,[data-shape],[data-color],[data-clear-node-style],[data-custom-node-color]'))element.disabled=true;
 return;
 }
 if(e){
 const connectableNodes=d.graph.nodes.filter(node=>!node.note);
 const portOptions=side=>Object.entries({auto:'自动（随相对位置）',top:'上方',right:'右侧',bottom:'下方',left:'左侧'}).map(([value,label])=>`<option value="${value}" ${(e[`${side}Port`]||'auto')===value?'selected':''}>${label}</option>`).join('');
 panel.innerHTML=`<h2 class="panel-title">关系属性</h2><div class="property-id">${esc(e.id)}</div><label class="field"><span>关系说明（可留空）</span><input id="edge-label" maxlength="2048" value="${esc(e.label)}" placeholder="例如：依赖、触发、反馈"></label><label class="field"><span>起点节点</span><select id="edge-source">${connectableNodes.map(n=>`<option value="${n.id}" ${e.source===n.id?'selected':''}>${esc(n.label||n.id)}</option>`).join('')}</select></label><label class="field"><span>起点连接位置</span><select id="edge-source-port">${portOptions('source')}</select></label><label class="field"><span>终点节点</span><select id="edge-target">${connectableNodes.map(n=>`<option value="${n.id}" ${e.target===n.id?'selected':''}>${esc(n.label||n.id)}</option>`).join('')}</select></label><label class="field"><span>终点连接位置</span><select id="edge-target-port">${portOptions('target')}</select></label><p class="panel-description">拖动连线两端的圆点，也能更换节点或连接位置。</p><label class="field"><span>箭头方向</span><select id="edge-direction"><option value="forward" ${e.direction==='forward'?'selected':''}>单向 →</option><option value="both" ${e.direction==='both'?'selected':''}>双向 ↔</option><option value="none" ${e.direction==='none'?'selected':''}>无箭头 —</option></select></label><label class="field"><span>线条样式</span><select id="edge-style"><option value="solid" ${e.style==='solid'?'selected':''}>实线</option><option value="dashed" ${e.style==='dashed'?'selected':''}>虚线</option><option value="thick" ${e.style==='thick'?'selected':''}>粗线</option></select></label><div class="panel-divider"></div><button class="button quiet" data-action="reverse-edge">${icon('undo',14)} 交换起点与终点</button><button class="delete-button" data-action="delete">${icon('trash',14)} 删除这条关系</button>`;
 if(!attachLiveLabel($('#edge-label'),e,'edge:update'))$('#edge-label').addEventListener('change',event=>updateEdge(e.id,{label:event.target.value}));
 for(const field of ['source','target','direction','style'])$(`#edge-${field}`).addEventListener('change',event=>updateEdge(e.id,{[field]:event.target.value}));
 for(const side of ['source','target'])$(`#edge-${side}-port`).addEventListener('change',event=>updateEdge(e.id,{[`${side}Port`]:event.target.value}));return;
 }

 if(selection.length>1){
  const nodes=d.graph.nodes.filter(node=>selection.includes(node.id));
  panel.innerHTML=`<h2 class="panel-title">已选中 ${selection.length} 个节点</h2>
    ${nodeStyleControls(nodes)}<div class="panel-divider"></div>
    <div class="export-list"><button class="export-option" data-action="group">${icon('group',19)}<span><strong>创建分组</strong><small>将所选节点组成一组</small></span></button><button class="export-option" data-action="collection-pack">${icon('group',19)}<span><strong>打包为 Collection</strong><small>折叠所选节点与内部连线</small></span></button><button class="export-option" data-action="complete">${icon('nodes',19)}<span><strong>全部互连</strong><small>为可连接的节点补上无向关系</small></span></button><button class="export-option" data-action="duplicate">${icon('copy',19)}<span><strong>复制一组节点</strong><small>保留它们之间的连接</small></span></button></div><button class="delete-button" data-action="delete">${icon('trash',14)} 删除所选节点</button>`;
  restoreNodeSections();bindNodeStyleControls(panel);
  if(!session.writable)for(const element of panel.querySelectorAll('input,select,[data-shape],[data-color],[data-clear-node-style],[data-custom-node-color]'))element.disabled=true;
  return;
 }
 const a=analyzeGraph(d.graph);
 panel.innerHTML=`<h2 class="panel-title">画布操作</h2><p class="panel-description">选中节点或连线以编辑属性。</p><button class="guide-step" data-action="add-node"><span class="step-icon">${icon('plus',17)}</span><span><strong>添加节点</strong><small>双击空白处，或使用下方 ＋</small></span></button><button class="guide-step" data-action="add-note"><span class="step-icon">${icon('file',17)}</span><span><strong>添加备注</strong><small>可独立放置或依附于节点</small></span></button><button class="guide-step" data-action="connect-tool"><span class="step-icon">${icon('edge',17)}</span><span><strong>连接节点</strong><small>拖动或依次点击节点边缘的连接点</small></span></button><button class="guide-step" data-action="show-code"><span class="step-icon">${icon('code',17)}</span><span><strong>编辑源码</strong><small>查看或修改 Mermaid 图表源码</small></span></button><div class="graph-detail-stat"><span>${a.nodeCount}<small>节点</small></span><span>${a.edgeCount}<small>关系</small></span><span>${a.components}<small>连通分量</small></span></div>`;
}

document.addEventListener('wenshu:themechange',()=>{if(view==='preview'&&doc())renderPreview();});
async function renderPreview(){
 const serial=++previewSerial,source=sourceFor(doc(),false),target=$('#preview-content');target.innerHTML='<div class="preview-message">正在渲染图表<div class="preview-progress"></div></div>';
 try{if(!source.trim())throw new Error('源码为空，请添加节点或输入 Mermaid 文本。');const result=await mermaidTask(source,{workbench:true});if(serial!==previewSerial)return;target.innerHTML=result.svg;}
 catch(error){if(serial!==previewSerial)return;target.innerHTML=`<div class="preview-error"><strong>暂时无法渲染这段 Mermaid 源码</strong>\n\n${esc(String(error.message).slice(0,1800))}\n\n原始文本已保留，可在右侧 Markdown 面板修正。</div>`;}
}
function setView(next){contextMenus?.close();if(next!=='canvas'){canvas.finishEditing(true);canvas.cancel();}view=next;renderEdgeToolbar();syncRouterTrail();for(const b of document.querySelectorAll('[data-action="view-canvas"],[data-action="view-preview"]')){const on=b.dataset.action===`view-${next}`;b.classList.toggle('active',on);b.setAttribute('aria-selected',on);}
 $('#canvas-stage').hidden=next!=='canvas';$('#mermaid-preview').hidden=next!=='preview';if(next==='preview')renderPreview();else if(doc()?.mode==='text'){toast('这张图保留为源码模式，可在预览中查看。','warning');setView('preview');setInspector('code');}else requestAnimationFrame(()=>canvas.transform());}

function openModal(title,subtitle,content){contextMenus?.close();$('#modal-body').innerHTML=`<header class="modal-header"><div><h2>${esc(title)}</h2>${subtitle?`<p>${esc(subtitle)}</p>`:''}</div><button class="icon-button" data-action="close-modal" aria-label="关闭">${icon('close',19)}</button></header><div class="modal-content">${content}</div>`;if(!$('#modal').open)$('#modal').showModal();setTimeout(()=>$('#modal-body').querySelector('input:not([type="checkbox"]),textarea')?.focus(),20);}
function closeModal(){$('#modal').close();}
function askText(title,subtitle,initial,callback,{multiline=false,placeholder=''}={}){openModal(title,subtitle,`<form id="text-form"><label class="field"><span>${esc(title)}</span>${multiline?`<textarea id="text-value" rows="4" maxlength="2048">${esc(initial)}</textarea>`:`<input id="text-value" value="${esc(initial)}" maxlength="120" placeholder="${esc(placeholder)}" required>`}</label><div class="form-error" id="form-error"></div><div class="modal-actions"><button type="button" class="button quiet" data-action="close-modal">取消</button><button class="button primary" type="submit">确认</button></div></form>`);$('#text-form').onsubmit=e=>{e.preventDefault();const val=$('#text-value').value.trim();if(!val)return;callback(val);closeModal();};$('#text-value').select();}
function confirmDialog(title,message,callback,label='确认'){openModal(title,message,`<div class="modal-actions"><button class="button quiet" data-action="close-modal">取消</button><button class="button primary" id="confirm-action">${esc(label)}</button></div>`);$('#confirm-action').onclick=()=>{closeModal();callback();};}
function openMenu(anchor,items){contextMenus?.close();const menu=$('#menu');menu.innerHTML=items.map(item=>item==='divider'?'<div class="menu-divider"></div>':`<button data-menu="${esc(item.id)}" class="${item.danger?'danger':''}">${icon(item.icon||'nodes',16)}<span>${esc(item.label)}</span>${item.shortcut?`<small>${esc(item.shortcut)}</small>`:''}</button>`).join('');const r=anchor.getBoundingClientRect();menu.hidden=false;menu.style.left=`${Math.min(window.innerWidth-menu.offsetWidth-12,Math.max(12,r.right-menu.offsetWidth))}px`;menu.style.top=`${Math.min(window.innerHeight-menu.offsetHeight-12,r.bottom+7)}px`;menu.onclick=e=>{const b=e.target.closest('[data-menu]');if(!b)return;menu.hidden=true;items.find(i=>i.id===b.dataset.menu)?.run?.();};}
function newDocument(kind='blank',name){const names={blank:'未命名图表',welcome:'示例工作流',dag:'任务依赖关系',complete:'团队关系网络'};const d={id:makeId('doc'),name:name||names[kind],graph:createTemplate(kind),mode:'graph',source:''};if(commit([{kind:'doc:add',document:d}])){switchDoc(d.id);setView('canvas');toast('新图表已创建');}return d;}
function templates(){openModal('图表模板','选择后将创建新图表。',`<div class="template-grid">${[['blank','plus','空白画布','不预填节点与连线'],['welcome','edge','示例工作流','流程分支与循环反馈'],['dag','layout','任务依赖','带方向的依赖关系'],['complete','nodes','完全互连','五个节点，每对节点都有连线']].map(([id,i,title,subtitle])=>`<button class="template-card" data-template="${id}"><div class="template-art">${icon(i,42)}</div><strong>${title}</strong><small>${subtitle}</small></button>`).join('')}</div>`);}
function createProjectModal(){return projectManager.create();}
function joinProjectModal(projectId=''){return projectManager.join(projectId);}
function shareModal(){
 if(!session.isShared){createProjectModal();return;}const id=session.project.id,link=projectShareURL(session).href;
 const hint=session.workspace?.publicUrl?'阅读链接使用管理员配置的 HTTPS 地址。':'使用内置 HTTPS 时，接收方需要信任本服务的证书；分享给其他设备时请从局域网地址打开。';
 openModal('分享项目',session.project.name,`<div class="project-code">${esc(id)}</div><p class="modal-note" id="share-access-info">正在读取工程访问设置…</p><div class="share-link">${esc(link)}</div><div class="modal-actions">${session.writable&&(session.room?.access?.mode!=='wps'||session.room.access.canManageAccess===true)?'<button class="button outline" id="share-access-settings">访问设置</button>':''}<button class="button quiet" id="copy-id">${icon('copy',15)} 复制编号</button><button class="button primary" id="copy-invite">${icon('link',15)} 复制阅读链接</button></div><p class="modal-note">${hint}</p>`);
 $('#copy-id').onclick=()=>copyText(id,'项目编号已复制');$('#copy-invite').onclick=()=>copyText(link,'阅读链接已复制');
 $('#share-access-settings')?.addEventListener('click',()=>{if(session.project?.id===id)projectManager.access();});
 const info=$('#share-access-info'),current=()=>info.isConnected&&$('#modal').open&&session.isShared&&session.project?.id===id;
 readProjectAccess(id).then(access=>{if(current())info.textContent=accessSummary(access);}).catch(()=>{if(current())info.textContent='暂时无法读取访问设置，可稍后重新打开分享窗口。';});
}
async function projectsModal(){return projectManager.list();}
async function switchLocalWorkspace(kind){if(kind==='demo')return projectManager.openDemo();return projectManager.openFirstLocal();}

function groupSelection(){
 if(!requireGraph())return;
 if(selection.length<2){toast('请先按住 Shift 选择至少两个节点，或拖框多选。','warning');return;}
 const ids=[...selection],valid=captureGraphEdit();
 askText('为这组关系命名','拖动框内空白或标题移动分组。按住 Alt 只移动框，拖动边缘可调整尺寸。','新的分组',label=>{
  if(!valid())return;
  const ops=[];
  for(const g of graph().groups){
   const rest=g.nodeIds.filter(id=>!ids.includes(id));
   if(rest.length===g.nodeIds.length)continue;
   const retain=rest.length||g.collection||g.parentId||collectionProjection.hierarchy.children.get(g.id)?.length;
   ops.push(retain?{kind:'group:update',docId:activeDocId,id:g.id,patch:{nodeIds:rest}}:
     {kind:'group:remove',docId:activeDocId,id:g.id});
  }
  const group={id:makeId('g'),label,nodeIds:ids,color:'slate'};
  group.frame=groupFrame(group,new Map(graph().nodes.map(node=>[node.id,node])));
  ops.push({kind:'group:add',docId:activeDocId,group});
  commit(ops);
 });
}
function completeSelection(){if(!requireGraph())return;const ids=graph().nodes.filter(node=>!node.note&&(!selection.length||selection.includes(node.id))).map(node=>node.id);if(ids.length<2){toast('请选择至少两个节点。','warning');return;}if(ids.length>35){toast('一次最多互连 35 个节点，避免连线密度过高。','warning');return;}const existing=new Set(graph().edges.map(e=>[e.source,e.target].sort().join(':')));const ops=[];for(let i=0;i<ids.length;i++)for(let j=i+1;j<ids.length;j++)if(!existing.has([ids[i],ids[j]].sort().join(':')))ops.push({kind:'edge:add',docId:activeDocId,edge:{id:makeId('e'),source:ids[i],target:ids[j],label:'',direction:'none',style:'solid'}});if(!ops.length){toast('这些节点已经全部互连。');return;}confirmDialog('连接每一对节点',`将为 ${ids.length} 个节点补充 ${ops.length} 条无向关系，已有连线会保留。`,()=>{commit(ops);toast(`已添加 ${ops.length} 条关系`);},'建立全部连接');}
function applyLayout(mode){if(!requireGraph())return;const next=autoLayout(graph(),mode);const positions=next.nodes.map(n=>({id:n.id,x:n.x,y:n.y}));if(commit([{kind:'nodes:move',docId:activeDocId,positions}])){canvas.fit();toast('节点已重新排布');}}
async function copyText(text,message='已复制'){
 const sourceDialog=$('#modal'),sourceOpen=sourceDialog?.open,sourceContent=$('#modal-body'),sourceHead=sourceContent?.firstElementChild;
 try{await writeClipboardText(text);toast(message);return true;}catch{
  if($('#modal')!==sourceDialog||sourceDialog?.open!==sourceOpen||$('#modal-body')!==sourceContent||sourceContent?.firstElementChild!==sourceHead){toast('自动复制失败，请重新复制。','error');return false;}
  openModal('复制文本','当前浏览器限制了剪贴板，请选中文字后手动复制。',`<div class="export-source"><textarea readonly aria-label="待复制文本">${esc(text)}</textarea></div>`);const input=$('#modal-body').querySelector('textarea');input?.focus({preventScroll:true});input?.select();return false;
 }
}
let downloadUrl=null;
function download(content,name,type){if(downloadUrl)URL.revokeObjectURL(downloadUrl);const blob=new Blob([content],{type});downloadUrl=URL.createObjectURL(blob);openModal('文件已准备好',name,`<p class="modal-note">文件已在当前浏览器中生成。点击下方按钮保存到电脑。</p><div class="modal-actions"><button class="button quiet" id="copy-export">${icon('copy',15)} 复制文件文本</button><a class="button primary" id="save-download">${icon('download',16)} 保存文件</a></div><details class="export-source"><summary>查看文件内容</summary><textarea id="export-source" readonly aria-label="导出文件内容" spellcheck="false"></textarea></details>`);const a=$('#save-download');a.href=downloadUrl;a.download=name;$('#export-source').value=content;$('#copy-export').onclick=()=>copyText(String(content),'文件文本已复制，可粘贴到文本编辑器中保存。');}
const safeFilename=name=>(name||'diagram').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,100);
function exportModal(){openModal('导出图表或项目','Markdown 保留图的结构；SVG 保留你当前的画布布局。',`<div class="export-list">${[['md','code','Markdown 图表',$('#include-layout').checked?'包含 Mermaid 源码、手动布局和图表设置':'只导出 Mermaid 源码，未勾选保留手动布局'],['project-md','file','工程 Markdown','含归档页面、完整表格、源码和图表，附件仅保留引用'],['mmd','file','Mermaid 源码','.mmd 文件，可供 Mermaid 工具使用'],['svg','eye','SVG 矢量图','保留当前视图的完整清晰图形'],['json','save','项目数据 JSON','.json 文件，包含页面与图表源数据']].map(([id,i,title,subtitle])=>`<button class="export-option" data-export="${id}"><span>${icon(i,20)}</span><span><strong>${title}</strong><small>${subtitle}</small></span>${icon('arrow',16)}</button>`).join('')}</div><p class="modal-note">工程 Markdown 注释可含隐藏字段和未显示的行，分享前请检查。JSON 数据导出不包含媒体文件、密码和会话。需要包含媒体的 ZIP 备份，请返回项目资料并选择「下载项目」。其他 Markdown 工具需支持 Mermaid；手动坐标与连接点位置由络简读取。</p>`);}
async function exportFile(type){if(session.room?.access?.canDownload===false)return toast('导出需要可下载权限。','error');try{const d=doc(),meta=$('#include-layout').checked,source=sourceFor(d,meta),name=safeFilename(d.name);if(type==='project-md')download(projectToMarkdown(session.project),safeFilename(session.project.name)+'.md','text/markdown;charset=utf-8');if(type==='md')download(meta?resourceToMarkdown(d,session.project):`# ${d.name.replace(/[\r\n]/g,' ')}\n\n\`\`\`mermaid\n${source}\n\`\`\`\n`,`${name}.md`,'text/markdown;charset=utf-8');if(type==='mmd')download(source,`${name}.mmd`,'text/plain;charset=utf-8');if(type==='json')download(JSON.stringify({format:'linkweave',version:1,project:session.project},null,2),`${safeFilename(session.project.name)}.linkweave.json`,'application/json');if(type==='svg'){let svg;if(view==='canvas'&&d.mode==='graph')svg=canvas.exportSVG();else{svg=(await mermaidTask(source,{workbench:true,exporting:true})).svg;}download(svg,`${name}.svg`,'image/svg+xml');}}catch(error){toast(error.message,'error');}}
async function parseDocumentSource(text,name,layoutInfo={}){const result=parseMermaid(text);layoutInfo.hasLayout=result.hasLayout;if(result.graph)return{id:makeId('doc'),name,graph:result.graph,mode:'graph',source:''};try{await mermaidTask(text,{workbench:true,parse:true});}catch(error){throw new Error(`Mermaid 语法无法解析：${String(error.message).slice(0,350)}`);}return{id:makeId('doc'),name,graph:emptyGraph(),mode:'text',source:text};}
async function applyCode(){
 const d=doc(),draft=codeDrafts[d.id];if(!draft)return toast('源码已与画布同步。');
 if(draft.pending)return toast('源码正在等待保存确认。');
 const origin=captureResourceSession(session),text=draft.text,layoutInfo={};
 const current=()=>matchesResourceSession(session,origin)&&session.writable&&doc()?.id===d.id&&codeDrafts[d.id]===draft;
 let parsed;
 try{
  const blocks=extractMermaidBlocks(text);
  if(blocks.length>1)throw new Error('当前面板一次编辑一张图。多个 Mermaid 文本块请使用“导入 Markdown”。');
  parsed=await parseDocumentSource(blocks[0]?.source??text,d.name,layoutInfo);
  if(!current())throw new Error('工程或源码草稿已改变，请重新应用。');
 }catch(error){toast(error.message,'error');return;}
 const recovery=sourceSubmission(d.id,draft);
 const finishAsNew=()=>{
  if(!current()){toast('工程或源码草稿已改变，请重新应用。','error');return;}
  parsed.name=`${d.name.slice(0,110)} · 源码副本`;
  if(submitSource([{kind:'doc:add',document:parsed}],recovery)){switchDoc(parsed.id);if(parsed.mode==='text')setView('preview');}
 };
 if(draft.base!==fingerprint(doc())){openModal('保留两个版本','编辑源码期间，图表已经发生变化。将你的源码另存为新图表，可同时保留这些修改。',`<div class="modal-actions"><button class="button quiet" data-action="close-modal">继续编辑草稿</button><button class="button primary" id="save-source-copy">另存为新图表</button></div>`);$('#save-source-copy').onclick=()=>{closeModal();finishAsNew();};return;}
 if(parsed.mode==='graph'&&!layoutInfo.hasLayout)parsed.graph=preserveManualLayout(parsed.graph,d.graph);
 const ops=[{kind:'doc:update',docId:d.id,patch:{mode:'graph'}},{kind:'graph:replace',docId:d.id,graph:parsed.graph},{kind:'doc:update',docId:d.id,patch:{mode:parsed.mode,source:parsed.source}}];
 if(submitSource(ops,recovery)){renderCode();if(parsed.mode==='text')setView('preview');else{setView('canvas');canvas.fit();}}
}
function mindmapWarnings(parsed){return (parsed.warnings||[]).map(w=>w.message||String(w));}
async function submitGraphImport(origin,ops,{record=true,onSaved}){
 if(!matchesResourceSession(session,origin)||!session.writable)throw new Error('工程或编辑权限已改变，请重新导入。');
 const outcome=await commitAutomation({session,ops,commit:(value,context)=>commit(value,record,context)});
 if(!matchesResourceSession(session,origin))return;
 if(outcome.status==='saved')onSaved();
 else toast('导入已提交，正在等待保存确认，请勿重复导入。');
}
function showMindmapImport(parsed){
 const origin=captureResourceSession(session);prepareMindmapImport(session.project,parsed);
 const warnings=mindmapWarnings(parsed),nodes=parsed.documents.reduce((total,d)=>total+d.graph.nodes.length,0),edges=parsed.documents.reduce((total,d)=>total+d.graph.edges.length,0);
 openModal('导入脑图',`${parsed.documents.length} 张图表 · ${nodes} 个节点 · ${edges} 条关系`,`${warnings.length?`<div class="modal-note">${warnings.map(esc).join('<br>')}</div>`:''}<div class="connection-list">${parsed.documents.map(d=>`<div class="connection-card">${icon('nodes',18)}<span>${esc(d.name)}<small>${d.graph.nodes.length} 个节点 · ${d.graph.edges.length} 条关系</small></span></div>`).join('')}</div><div class="modal-actions"><button class="button quiet" data-action="close-modal">取消</button><button class="button primary" id="confirm-mindmap-import">添加为新图表</button></div>`);
 const confirm=$('#confirm-mindmap-import');
 confirm.onclick=async()=>{
  if(confirm.disabled)return;confirm.disabled=true;
  try{
   const plan=prepareMindmapImport(session.project,parsed);
   await submitGraphImport(origin,plan.ops,{onSaved:()=>{
    if(confirm.isConnected&&$('#modal').open){closeModal();switchDoc(plan.result.documentIds[0]);setView('canvas');canvas.fit();}
    toast(`已添加 ${parsed.documents.length} 张脑图`);
   }});
  }catch(error){confirm.disabled=false;toast(error.message,'error');}
 };
}
function offerMarkdownDocument(files,entries,origin,selected){
 const snapshot=session.project;
 const single=entries.length===1;
 const canCreate=()=>session.room?.access?.mode!=='wps'||session.room.access.permission==='manager';
 let plan,problem='';
 try{
  plan=planMarkdownResources(entries,snapshot);
  if(plan.pages.length&&!canCreate())problem='新增 Markdown 资料需要项目管理权限。';
 }catch(error){problem=error.message;}
 const graph=plan?.firstDocumentId,withText=graph&&!plan.references[0].graph;
 const action=plan?.conflicts.length?'另建并打开':graph?(plan.ops.length?'导入并打开图表':'打开已有图表'):plan?.pages.length?'导入并打开':'打开已有文档';
 const offerMindmap=single&&plan&&!graph;
 openModal(graph?'导入图表':'导入 Markdown 文档',graph?(withText?'图表可单独编辑，正文和图表引用保留在项目资料中。':'保存到项目资料，导入后打开图表。'):'保存到项目资料，可在标准页面中编辑和引用。',
  `<section class="graph-markdown-import" data-resource-library-disabled>
    ${plan?markdownImportList(plan):''}
    ${(plan?.warnings??[]).map(text=>'<p class="modal-note">'+esc(text)+'</p>').join('')}
    <p class="form-error" role="alert" ${problem?'':'hidden'}>${esc(problem)}</p>
    <div class="modal-actions">
     ${offerMindmap?'<button type="button" class="button quiet" data-import-as-graph>转为脑图…</button>':''}
     <button type="button" class="button quiet" data-action="close-modal">取消</button>
     <button type="button" class="button primary" id="confirm-markdown-document" ${problem?'disabled':''}>${action}</button>
    </div>
  </section>`);
 const button=$('#confirm-markdown-document'),choice=$('[data-import-as-graph]');
 const current=()=>button.isConnected&&$('#modal').open&&matchesResourceSession(session,origin)&&selected===activeDocId;
 const ready=()=>{
  if(!current()||!session.writable||session.project.revision!==snapshot.revision){
   toast('工程、图表或编辑权限已改变，请重新导入。','error');return false;
  }
  return true;
 };
 if(choice)choice.onclick=()=>{
  if(!ready())return;
  closeModal();void importFile(files[0],{asMindmap:true});
 };
 button.onclick=async()=>{
  if(button.disabled||!ready())return;
  if(plan.pages.length&&!canCreate()){toast('新增 Markdown 资料需要项目管理权限。','error');return;}
  button.disabled=true;if(choice)choice.disabled=true;
  const pageId=plan.references[0].id;
  const openPage=()=>{
   if(!current())return;
   closeModal();
   if(graph){
    const doc=session.project.documents.find(d=>d.id===graph);
    if(!doc){toast('图表已移除或无权访问。','error');return;}
    switchDoc(doc.id);setView(doc.mode==='text'?'preview':'canvas');
    if(doc.mode==='graph')canvas.fit();
    return;
   }
   void leaveGraph({pageId},{},()=>matchesResourceSession(session,origin)&&selected===activeDocId&&
    session.project.pages.some(p=>p.id===pageId&&!p.archived)).catch(error=>toast(error.message,'error'));
  };
  try{
   if(!plan.ops.length)return openPage();
   await submitGraphImport(origin,plan.ops,{record:false,onSaved:openPage});
   if(current())closeModal();
  }catch(error){
   if(current()){
    button.disabled=false;if(choice)choice.disabled=false;
    const errorBox=button.closest('section').querySelector('[role=alert]');
    errorBox.textContent=error.message;errorBox.hidden=false;
   }
  }
 };
}
async function importGraphFiles(files){
 if(!files.length)return;
 if(files.length===1&&!/\.(md|markdown)$/i.test(files[0].name))return importFile(files[0]);
 const origin=captureResourceSession(session),selected=activeDocId;
 try{
  if(!session.writable)throw Error('当前会话没有编辑权限。');
  const entries=await readMarkdownFiles(files);
  if(!matchesResourceSession(session,origin)||!session.writable||selected!==activeDocId)throw Error('工程、图表或编辑权限已改变，请重新导入。');
  if(!entries.some(isMarkdownSnapshot))return offerMarkdownDocument(files,entries,origin,selected);
  const plan=prepareMarkdownFiles(entries,session.project);
  openModal('导入 Markdown',`将新增 ${importSummary(plan)}。`,
   `${plan.warnings.map(text=>`<p class="modal-note">${esc(text)}</p>`).join('')}
   ${plan.hasHome?'<p class="modal-note">此处保留当前首页。需要同时导入首页布局时，请从项目资料窗口导入。</p>':''}
   <div class="modal-actions"><button class="button quiet" data-action="close-modal">取消</button><button id="confirm-graph-markdown" class="button primary">导入到项目</button></div>`);
  const button=$('#confirm-graph-markdown');
  button.onclick=async()=>{
   if(button.disabled||!button.isConnected||selected!==activeDocId)return;
   button.disabled=true;
   try{
    await submitGraphImport(origin,plan.ops,{record:false,onSaved:()=>{
     if(!button.isConnected||!$('#modal').open||selected!==activeDocId)return;
     closeModal();
     if(plan.documents.length){
      const first=plan.documents[0];switchDoc(first.id);setView(first.mode==='text'?'preview':'canvas');
      if(first.mode==='graph')canvas.fit();
     }
     toast(`已导入 ${importSummary(plan)}。`);
    }});
    if(button.isConnected&&$('#modal').open)closeModal();
   }catch(error){if(button.isConnected){button.disabled=false;toast(error.message,'error');}}
  };
 }catch(error){toast('导入失败：'+error.message,'error');}
}
async function importFile(file,{asMindmap=false}={}){
 const origin=captureResourceSession(session);
 if(file&&(asMindmap||/\.(xmind|mm|opml|txt)$/i.test(file.name))){
  try{
   if(!session.writable)throw new Error('当前会话不允许导入图表');
   if(file.size>MINDMAP_LIMITS.archiveBytes)throw new Error('脑图文件不能超过 16 MiB');
   const parsed=await parseMindmapFile(await file.arrayBuffer(),{filename:file.name});
   if(!matchesResourceSession(session,origin)||!session.writable)throw new Error('工程或编辑权限已改变，请重新导入。');
   showMindmapImport(parsed);
  }catch(error){toast(`导入失败：${error.message}`,'error');}return;
 }
 if(!file)return;if(file.size>8*1024*1024){toast('单个导入文件最大 8 MB。','error');return;}
 try{const text=await file.text();if(!matchesResourceSession(session,origin)||!session.writable)throw new Error('工程或编辑权限已改变，请重新导入。');const baseName=file.name.replace(/\.(md|markdown|mmd|mermaid|json)$/i,'');let documents=[];
 if(/\.json$/i.test(file.name)&&/"rootTopic"\s*:/.test(text)){
  const parsed=await parseMindmapFile(new TextEncoder().encode(text),{filename:file.name});
  if(!matchesResourceSession(session,origin)||!session.writable)throw Error('工程或编辑权限已改变，请重新导入。');
  showMindmapImport(parsed);return;
 }
 if(file.name.toLowerCase().endsWith('.json')){
  const value=JSON.parse(text);
  if(value.project||value.documents||value.pages){
   const imported=prepareProjectImport(value,session.project);
   confirmDialog('导入完整项目资料',`将添加 ${imported.pages.length} 个页面和 ${imported.documents.length} 张图表。${imported.warnings.length?' '+imported.warnings.join(' '):''}`,()=>{
    submitGraphImport(origin,imported.ops,{record:false,onSaved:()=>{
     history=[];redo=[];if(imported.documents[0]){switchDoc(imported.documents[0].id);setView(imported.documents[0].mode==='text'?'preview':'canvas');}
     toast(`已导入 ${imported.pages.length} 个页面和 ${imported.documents.length} 张图表。`);
    }}).catch(error=>toast(error.message,'error'));
   },'导入项目资料');return;
  }
  if(!value.document)throw new Error('JSON 文件需要包含项目或图表数据。');
  const now=new Date().toISOString();
  const project=validateProject({id:'import',name:'Import',revision:0,createdAt:now,updatedAt:now,documents:[value.document]});
  documents=project.documents.map(d=>({...d,id:makeId('doc')}));
 }
 else{const blocks=extractMermaidBlocks(text);if(!blocks.length&&/^\s*#\s/m.test(text)&&!/^\s*(flowchart|graph)\s/m.test(text))throw new Error('没有找到 Mermaid 文本块。请选择含 ```mermaid 代码块的 Markdown 文件，或 .mmd 源码文件。');const sources=blocks.length?blocks.map(b=>b.source):[text];for(let i=0;i<sources.length;i++)documents.push(await parseDocumentSource(sources[i],sources.length===1?baseName:`${baseName} · ${i+1}`));}
 const install=()=>submitGraphImport(origin,documents.map(document=>({kind:'doc:add',document})),{onSaved:()=>{
  switchDoc(documents[0].id);setView(documents[0].mode==='text'?'preview':'canvas');
  toast(`已导入 ${documents.length} 张图表${documents.some(d=>d.mode==='text')?'，专用语法已保留为源码':''}`);
 }}).catch(error=>toast(error.message,'error'));
 if(extractMermaidBlocks(text).length){confirmDialog('导入 Markdown 中的图表',`发现 ${documents.length} 个 Mermaid 文本块，将分别创建图表。Markdown 正文不进入画布，请保留原文件。`,install,'导入图表');}else install();
 }catch(error){toast(`导入失败：${error.message}`,'error');}
}
function searchModal(){openModal('查找当前图表中的节点','输入节点名称，快速定位复杂图中的关系。',`<label class="field"><input id="search-input" type="search" placeholder="搜索节点文字或 ID" autocomplete="off"></label><div class="search-results" id="search-results"></div>`);const render=()=>{const q=$('#search-input').value.toLowerCase();$('#search-results').innerHTML=graph().nodes.filter(n=>`${n.label} ${n.id}`.toLowerCase().includes(q)).slice(0,100).map(n=>`<button class="search-result" data-focus="${n.id}">${icon('nodes',16)}<span>${esc(n.label||'空节点')}</span><small>${PALETTE[n.color].label}</small></button>`).join('')||'<p class="modal-note">没有找到匹配节点。</p>';};$('#search-input').oninput=render;render();}
function helpModal(){openModal('图表使用指南',`络简 ${APP_VERSION}`,`<div class="key-table">${[['添加节点','双击空白 / N'],['选择 / 平移 / 连线','V / H / C'],['多选节点','Shift 点击 / 空白拖框'],['平移画布','空格 + 拖动 / 滚轮'],['缩放 / 适应画布','Ctrl + 滚轮 / F'],['就地编辑节点文字','双击节点 / Enter'],['保存 / 换行 / 取消','Enter / Shift+Enter / Esc'],['复制 / 粘贴 / 复制一份','Ctrl + C / V / D'],['撤销 / 重做','Ctrl + Z / Shift + Z'],['查找 / 删除','Ctrl + K / Delete']].map(([name,key])=>`<div><span>${name}</span><kbd>${key}</kbd></div>`).join('')}</div><div class="help-section"><h3>节点与连线</h3><p>节点、箭头和连线可以构成流程图、依赖关系、有向环、无向图或完全图。拖动或依次点击两个连接点建立关系。选中连线可拖动两端或在属性面板选择上、右、下、左的位置，也可改为双向或无向；多选节点后可“全部互连”。</p></div><div class="help-section"><h3>源码与画布</h3><p>右侧 Markdown 面板显示标准 Mermaid 源码，修改后点击“应用到画布”。时序图、甘特图等专用语法以源码模式编辑与预览。完整 .md 文件中的多个 Mermaid 图会分别导入。</p></div><div class="help-section"><h3>脑图导入与粘贴</h3><p>“导入图表”支持 XMind、FreeMind/Freeplane、OPML、Markdown 和缩进文本；多画布分别添加。复制节点后可在画布按 Ctrl/⌘ + V，普通文本会创建一个独立节点。大纲和可识别的脑图格式保留其层级。</p></div><div class="help-section"><h3>项目协作</h3><p>在一台电脑启动服务，让伙伴访问这台电脑的局域网 IP，按工程的访问设置输入项目编号和所需密码。项目自动存盘，光标实时同步。收到伙伴更新后会清空本地撤销历史，避免撤销覆盖他人修改。</p></div><div class="help-section"><h3>导出与布局</h3><p>Mermaid 文本描述结构，其他工具会自行排版。络简把自由坐标与固定连接点保存在注释中；需要其他工具显示同样布局时，使用 SVG 导出。JSON 导出保留页面与图表数据，「下载项目」生成的 ZIP 还包含项目媒体。</p></div><div class="modal-actions"><button class="button primary" data-action="close-modal">关闭</button></div>`);}

const actions={
 'collection-pack':packCollection,'router-insert':()=>openNameRouterPair(),'router-back':returnFromNameRouter,
 'add-node':()=>addNode(),'add-note':()=>addNode(null,{label:'新备注',note:{style:'sticky'}}),'connect-tool':()=>setTool('connect'),'show-code':()=>setInspector('code'),
 'new-doc':()=>askText('新建图表','输入图表名称。','未命名图表',name=>newDocument('blank',name)),
 templates,import:()=>$('#import-file').click(),search:searchModal,help:helpModal,
 'create-project':createProjectModal,'join-project':()=>session.status==='expired'&&session.room?projectManager.join(session.room.projectId,{role:session.role}):joinProjectModal(),share:shareModal,projects:projectsModal,
 'local-workspace':()=>switchLocalWorkspace('local'),'demo-workspace':()=>switchLocalWorkspace('demo'),'retry-workspace':()=>location.reload(),
 'close-modal':closeModal,export:exportModal,
 'view-canvas':()=>setView('canvas'),'view-preview':()=>setView('preview'),
 'toggle-inspector':()=>{if(innerWidth<=900){$('#editor-grid').classList.toggle('show-mobile-inspector');$('#editor-grid').classList.remove('hide-inspector');}else $('#editor-grid').classList.toggle('hide-inspector');},
 undo:undoAction,redo:redoAction,delete:removeSelection,
 'zoom-in':()=>canvas.zoom(1.2),'zoom-out':()=>canvas.zoom(1/1.2),'reset-zoom':()=>canvas.zoom(1/canvas.view.zoom),fit:()=>canvas.fit(),
 group:groupSelection,complete:completeSelection,duplicate:()=>{if(copySelection())pasteSelection();},
 ungroup:()=>{const groups=graph().groups.filter(g=>g.nodeIds.some(id=>selection.includes(id)));commit(groups.map(g=>({kind:'group:remove',docId:activeDocId,id:g.id})));renderProperties();},
 'reverse-edge':()=>{const e=graph().edges.find(e=>e.id===selectedEdge);if(e)updateEdge(e.id,{source:e.target,target:e.source,sourcePort:e.targetPort??'auto',targetPort:e.sourcePort??'auto',...(e.waypoints?.length?{waypoints:e.waypoints.slice().reverse()}:{}),...(e.curveControls?{curveControls:e.curveControls.slice().reverse()}:{})});},
 'copy-code':()=>copyText(`\`\`\`mermaid\n${sourceFor(doc(),$('#include-layout').checked)}\n\`\`\``,'Markdown 图表代码块已复制'),
 'apply-code':applyCode,'reset-code':()=>{if(!codeDrafts[activeDocId])return;confirmDialog('重置源码草稿','画布当前已保存的内容将重新填入编辑框。',()=>{delete codeDrafts[activeDocId];persistDrafts();renderCode();},'重置草稿');},
 layout:button=>openMenu(button,[{id:'layered',icon:'layout',label:'按关系分层',run:()=>applyLayout('layered')},{id:'circle',icon:'circle',label:'环形排列',run:()=>applyLayout('circle')},{id:'grid',icon:'grid',label:'整齐网格',run:()=>applyLayout('grid')},'divider',...Object.entries({LR:'从左到右',TB:'从上到下',RL:'从右到左',BT:'从下到上'}).map(([direction,label])=>({id:direction,label:`${graph().direction===direction?'✓ ':''}${label}`,icon:'arrow',run:()=>{if(commit([{kind:'graph:direction',docId:activeDocId,direction}]))applyLayout('layered');}})),'divider',{id:'complete',icon:'nodes',label:'所选节点全部互连',run:completeSelection}]),
 'doc-menu':button=>openMenu(button,[{id:'rename',icon:'file',label:'重命名图表',run:editTitle},{id:'duplicate',icon:'copy',label:'复制图表',run:()=>{const d={...copy(doc()),markdownFile:undefined,id:makeId('doc'),name:`${doc().name} · 副本`};commit([{kind:'doc:add',document:d}]);switchDoc(d.id);}},...(session.writable?[{id:'import',icon:'upload',label:'导入 Markdown…',run:()=>$('#import-file').click()}]:[]),{id:'export',icon:'download',label:'导出图表',run:exportModal},'divider',{id:'delete',icon:'trash',label:'删除当前图表',danger:true,run:()=>{if(session.project.documents.length<=1)return toast('项目至少保留一张图表。','warning');confirmDialog('删除这张图表？',`“${doc().name}”将从项目中删除。建议先导出备份。`,()=>commit([{kind:'doc:remove',docId:activeDocId}]),'删除图表');}}].filter(item=>session.writable||item.id==='export'))
};

function graphContextLink(source){
 if(source.kind==='page')return projectShareURL(session,{pageId:source.targetPageId}).href;
 const url=projectShareURL(session,{graph:true,docId:source.docId});
 if(source.pageId)url.searchParams.set('page',source.pageId);
 return url.href;
}
function graphMenuCurrent(source,origin){
 if(!matchesResourceSession(session,origin)||projectManager.busy||document.querySelector('dialog[open]')||canvas.editing||canvas.gesture)return false;
 const current=graphProject()?.documents.find(item=>item.id===source.docId);
 if(!current||activeDocId!==source.docId||current.mode!==source.documentMode||view!==source.view||(activeGraphPage()?.id||'')!==source.pageId)return false;
 if(source.targetPageId){
  const page=session.project.pages.find(item=>item.id===source.targetPageId&&!item.archived);
  if(!page||(page.kind||'')!==source.targetPageKind||(page.docId||'')!==source.targetDocId||(page.resourceId||'')!==source.targetResourceId)return false;
 }
 if(source.returnPageId){
  const parent=session.project.pages.find(item=>item.id===source.returnPageId&&!item.archived);
  if(!parent||(parent.kind==='graph'&&parent.docId===source.docId))return false;
 }
 return true;
}
function showGraphSource(canEdit){
 setInspector('code');const grid=$('#editor-grid');grid.classList.remove('hide-inspector');
 if(window.innerWidth<=900)grid.classList.add('show-mobile-inspector');
 const editor=$('#code-editor');editor.readOnly=!canEdit;editor.focus({preventScroll:true});
}
function showCanvasEdge(id,edit=false){
 if(edit)return canvas.editEdge(id);
 canvas.select([],id);setInspector('properties');
 const grid=$('#editor-grid');grid.classList.remove('hide-inspector');
 if(window.innerWidth<=900)grid.classList.add('show-mobile-inspector');
}
function resolveCanvasContext(target,event){
 if(!session.project||view!=='canvas'||doc()?.mode!=='graph'||canvas.editing||canvas.gesture||projectManager.busy||document.querySelector('dialog[open]'))return null;
 const picked=target.closest('[data-node],[data-edge],[data-group]');
 const groupId=picked?.dataset.collection||picked?.dataset.group;
 const nodeId=picked?.dataset.collection?undefined:picked?.dataset.node,edgeId=picked?.dataset.edge;
 const node=graph().nodes.find(item=>item.id===nodeId);
 const edge=graph().edges.find(item=>item.id===edgeId);
 const group=graph().groups.find(item=>item.id===groupId);
 const bounds=picked?.getBoundingClientRect()||target.closest('.graph-svg').getBoundingClientRect();
 const mouse=event.button===2||event.type==='contextmenu'&&(event.clientX||event.clientY);
 const point=canvas.getPoint(mouse?event:{clientX:bounds.left+bounds.width/2,clientY:bounds.top+bounds.height/2});
 const origin=captureResourceSession(session),source={docId:activeDocId,nodeId,edgeId,groupId};
 const valid=value=>matchesResourceSession(session,origin)&&value.docId===activeDocId&&view==='canvas'&&doc()?.mode==='graph'&&!projectManager.busy&&
  (!value.nodeId||graph().nodes.some(item=>item.id===value.nodeId))&&(!value.edgeId||graph().edges.some(item=>item.id===value.edgeId))&&
  (!value.groupId||graph().groups.some(item=>item.id===value.groupId));
 const item=(id,label,run,{mutable=false,danger=false,shortcut}={})=>({id,label,danger,shortcut,
  enabled:value=>valid(value)&&(!mutable||session.writable),run,
 });
 const write=(id,label,run,other)=>item(id,label,run,{mutable:true,...other});
 const items=[];
 if(node){
  if(node.nameRouter)items.push(item('router-follow','跳转到目标',({nodeId})=>followNameRouter(nodeId),{shortcut:'Enter'}));
  items.push(item('node-center','居中定位',({nodeId})=>canvas.focusNode(nodeId)));
  if(session.writable){
   items.push('divider',write('node-edit','编辑节点文字',({nodeId})=>canvas.editNode(nodeId)));
   if(node.nameRouter?.kind==='alias')items.push(write('router-relink','更换跳转目标',({nodeId})=>relinkNameRouter(nodeId)));
   if(node.nameRouter)items.push(write('router-clear',node.nameRouter.kind==='alias'?'取消别名':'取消跳转目标',({nodeId})=>updateNode(nodeId,{nameRouter:null})));
   items.push(item('node-copy','复制节点',({nodeId})=>{if(!selection.includes(nodeId))canvas.select([nodeId]);if(copySelection()){clipboard.text=serializeMermaid(selectedClipboardGraph(),{metadata:true});return copyText(clipboard.text,'节点已复制');}},{shortcut:'Ctrl+C'}),
    write('node-duplicate','复制并粘贴节点',({nodeId})=>{if(!selection.includes(nodeId))canvas.select([nodeId]);if(copySelection())pasteSelection();},{shortcut:'Ctrl+D'}));
   if(selection.length>1&&selection.includes(nodeId)&&!collectionSelection.length)items.push(write('selection-group','将选中节点分组',groupSelection));
   if(selection.length+collectionSelection.length>1&&selection.includes(nodeId))items.push(write('collection-pack','打包为 Collection',packCollection));
   items.push('divider',write('node-delete','删除节点',({nodeId})=>commit([{kind:'node:remove',docId:activeDocId,id:nodeId}]),{danger:true}));
  }
 }else if(edge){
  items.push(item('edge-select','查看连线属性',({edgeId})=>showCanvasEdge(edgeId)));
  if(session.writable){
   items.push(write('edge-label','编辑连线说明',({edgeId})=>showCanvasEdge(edgeId,true)),
    write('edge-reverse','交换起点和终点',({edgeId})=>{canvas.select([],edgeId);actions['reverse-edge']();}));
   if(edge.bend||edge.waypoints?.length||edge.curveControls)items.push(write('edge-reset','重置线形',({edgeId})=>updateEdge(edgeId,{bend:null,waypoints:[],curveControls:null})));
   items.push('divider',write('edge-delete','删除连线',({edgeId})=>commit([{kind:'edge:remove',docId:activeDocId,id:edgeId}]),{danger:true}));
  }
 }else if(group){
  if(group.collection)items.push(item('collection-toggle',activeCollections().has(group.id)?'收起 Collection':'展开 Collection',({groupId})=>toggleCollection(groupId)));
  if(!group.collection||activeCollections().has(group.id))items.push(item('group-select','选中组内节点',({groupId})=>{
   const branch=collectionBranchIds(collectionProjection,groupId);
   canvas.select(canvas.graph.nodes.filter(node=>branch.nodes.includes(node.id)||branch.groups.includes(node.collectionId)).map(node=>node.id));
  }));
  if(collectionSelection.includes(group.id)&&selection.length+collectionSelection.length>1)
   items.push(write('collection-pack','打包选中项为 Collection',packCollection));
  if(session.writable)items.push(write('group-rename',group.collection?'重命名 Collection':'重命名分组',({groupId})=>canvas.editGroup(groupId)),write('group-remove',group.collection?'解除 Collection 打包':'解散分组（保留节点）',({groupId})=>commit([{kind:'group:remove',docId:activeDocId,id:groupId}]),{danger:true}));
 }else{
  if(session.writable){
   items.push(write('add-node','在这里添加节点',()=>addNode(point)),write('add-note','在这里添加备注',()=>addNode(point,{label:'新备注',note:{style:'sticky'}})),write('router-insert','在这里创建 NameRouter 跳转对',()=>openNameRouterPair(point)),write('group-create','添加空分组框',()=>{
    const frame={x:Math.round(point.x-155),y:Math.round(point.y-25),width:310,height:180};
    commit([{kind:'group:add',docId:activeDocId,group:{id:makeId('g'),label:'新的分组',color:'slate',nodeIds:[],frame}}]);
   }));
   if(clipboard?.nodes.length)items.push(write('node-paste','在这里粘贴节点',()=>pasteSelection(point)));
   items.push('divider');
  }
  items.push(item('fit','适应画布',()=>canvas.fit(),{shortcut:'F'}),item('zoom-in','放大',()=>canvas.zoom(1.2)),item('zoom-out','缩小',()=>canvas.zoom(1/1.2)));
 }
 $('#menu').hidden=true;
 return {label:node?'节点操作':edge?'连线操作':group?(group.collection?'Collection 操作':'分组操作'):'画布操作',source,isCurrent:valid,items};
}
function resolveGraphContextMenu(target,event){
 if(target?.closest?.('.graph-svg'))return resolveCanvasContext(target,event);

 if(!session.project||!target?.closest||target.closest('.graph-svg,#minimap,dialog,#menu'))return null;
 const sidebar=target.closest('#workspace-sidebar'),shell=target.closest('.main-shell');if(!sidebar&&!shell)return null;
 const current=graphProject().documents.find(item=>item.id===activeDocId);if(!current)return null;
 const row=sidebar?target.closest('[data-tree-page]'):null;
 const page=row?session.project.pages.find(item=>item.id===row.dataset.treePage&&!item.archived):null;if(row&&!page)return null;
 const activePage=activeGraphPage(),returnContext=graphReturnContext();let returnHash='';try{returnHash=sessionStorage.getItem(session.storageKey('linkweave:wiki-return:'+session.project.id))||'';}catch{}
 // Capture the session object in a closure; only plain identifiers enter the
 // menu's immutable source snapshot, never a mutable project/session object.
 const origin=captureResourceSession(session),source={kind:page?'page':sidebar?'sidebar':'graph',docId:current.id,documentMode:current.mode,pageId:activePage?.id||'',view,
  targetPageId:page?.id||'',targetPageKind:page?.kind||'',targetDocId:page?.docId||'',targetResourceId:page?.resourceId||'',returnPageId:returnContext?(returnContext.pageId||''):graphReturnPageId(session.project,activePage,returnHash),returnRoute:returnContext?returnContext.hash.slice(2):'home'};
 const valid=source=>graphMenuCurrent(source,origin);
 if(!valid(source))return null;
 const item=(id,label,run,{mutable=false,shortcut}={})=>{
  const enabled=source=>valid(source)&&(!mutable||session.writable);
  return {id,label,...(shortcut?{shortcut}:{}),enabled,run:source=>{
   if(!enabled(source))throw new Error('图表、页面或编辑权限已改变，请重新打开操作菜单。');
   return run(source,()=>enabled(source));
  }};
 };
 const resources=item('resources','项目资料',()=>resourceAccess?.open());
 let items;
 if(page)items=[
  item('open-page','打开页面',(source,guard)=>leaveGraph({pageId:source.targetPageId},{},guard)),
  item('copy-link','复制页面链接',source=>copyText(graphContextLink(source),'页面链接已复制')),resources,
 ];
 else if(sidebar)items=[
  item('home','项目首页',(source,guard)=>leaveGraph({},{},guard)),resources,
  ...(session.writable?[item('new-page','新建页面',(source,guard)=>leaveGraph({},{action:'new-page'},guard),{mutable:true})]:[]),
 ];
 else{
  const canEdit=session.writable;
  items=[
   item('return',source.returnPageId?'返回上级页面':'项目首页',(source,guard)=>leaveGraph({pageId:source.returnPageId,route:source.returnRoute},{},guard)),
   ...(!isHomeDraftGraph(current.id)?[item('copy-link','复制图表链接',source=>copyText(graphContextLink(source),'图表链接已复制'))]:[]),resources,'divider',
   item('source',canEdit?'编辑源码':'查看源码',()=>showGraphSource(canEdit),{mutable:canEdit}),
   item('copy-source','复制 Mermaid 源码',source=>copyText(sourceFor(graphProject().documents.find(item=>item.id===source.docId),false),'Mermaid 源码已复制')),
  ];
  if(current.mode==='graph')items.push('divider',item('fit','适应画布',()=>{setView('canvas');canvas.fit();},{shortcut:'F'}));
  if(current.mode==='graph'&&view==='canvas'){
   items.push(item('zoom-in','放大',()=>canvas.zoom(1.2)),item('zoom-out','缩小',()=>canvas.zoom(1/1.2)));
   if(canEdit)items.push('divider',item('add-node','添加节点',()=>addNode(),{mutable:true}));
  }
 }
 $('#menu').hidden=true;
 return {label:page?'页面操作':sidebar?'导航操作':'图表操作',source,isCurrent:valid,items};
}
async function leaveGraph(options={},query={},isCurrent=null){
 const validate=()=>{if(isCurrent&&isCurrent()!==true)throw new Error('图表、页面或编辑权限已改变，请重新选择目标。');};validate();
 if(projectManager.busy)throw new Error('请先完成当前工程操作。');
 const origin=captureResourceSession(session);canvas.finishEditing(true);
 if(persistDrafts()===false)throw new Error('源码草稿尚未保存，请复制备份后再离开。');
 await waitForGraphNavigationWrites(session,()=>{
  if(!matchesResourceSession(session,origin))throw new Error('工程或工作空间已改变，请重新选择返回页面。');
  validate();if(projectManager.busy)throw new Error('请先完成当前工程操作。');
 });
 if(!matchesResourceSession(session,origin))throw new Error('工程或工作空间已改变，请重新选择返回页面。');
 validate();
 if(projectManager.busy||session.pending.length||session.inflight||session.blocked||['local-saving','local-unsaved'].includes(session.status))throw new Error('请等待图表保存完成后再离开。');
 if(persistDrafts()===false)throw new Error('源码草稿尚未保存，请复制备份后再离开。');
 validate();const target=new URL(projectURL(session,options),location.origin);for(const [name,value] of Object.entries(query))target.searchParams.set(name,value);
 const context=graphReturnContext();if(context&&target.hash===context.hash)target.searchParams.set('resumeContext',context.id);
 location.href=target.href;
}
async function handoffResourceAction(action,{newTab=false}={}){
 if(!session.writable)throw new Error('当前会话没有编辑权限。');
 if(!['new-graph','new-spreadsheet','new-smartTable','new-plot','new-webgl','new-extension','new-visualBoard','import'].includes(action))throw new Error('不支持此资料操作。');
 if(newTab){const url=new URL(projectURL(session),location.origin);url.searchParams.set('action',action);window.open(url.href,'_blank','noopener');return true;}
 if(projectManager.busy)throw new Error('请先完成当前工程操作。');
 const origin=captureResourceSession(session);resourceAccess?.close();canvas.finishEditing(true);
 if(persistDrafts()===false)throw new Error('源码草稿尚未保存，请复制备份后继续。');
 await session.flushLocalWrites?.();
 if(!matchesResourceSession(session,origin))throw new Error('工程或工作空间已改变，请重新打开资料。');
 if(projectManager.busy||session.pending.length||session.inflight||session.blocked||['local-saving','local-unsaved'].includes(session.status))throw new Error('请等待图表保存完成后继续。');
 if(persistDrafts()===false)throw new Error('源码草稿尚未保存，请复制备份后继续。');
 const url=new URL(projectURL(session),location.origin);url.searchParams.set('action',action);location.href=url.href;return true;
}
document.addEventListener('click',event=>{
 const target=event.target.closest('#workspace-sidebar');if(!target)return;
 const item=event.target.closest('button,a');if(!item)return;
 if(item.matches('.theme-entry'))return; // The shared theme runtime keeps this workspace mounted.
 event.preventDefault();event.stopImmediatePropagation();
 const run=async()=>{
  if(item.dataset.treeSection!==undefined)return toggleNavigation('section:'+item.dataset.treeSection);
  if(item.dataset.togglePage!==undefined)return toggleNavigation(item.dataset.togglePage);
  if(item.dataset.graphLink!==undefined)return switchDoc(item.dataset.graphLink);
  if(item.dataset.openPage!==undefined)return leaveGraph({pageId:item.dataset.openPage});
  if(item.dataset.pageMenu!==undefined)return leaveGraph({pageId:item.dataset.pageMenu});
  const action=item.dataset.action;
  const pageMenu=item.closest('.page-create-types');if(pageMenu)pageMenu.open=false;
  if(action==='workspace')return projectManager.list();
  if(action==='new-graph')return actions['new-doc']?.(item);
  if(action==='import-project')return leaveGraph({},{import:'zip'});
  if(['home','search-page','search','bookmarks','recent','archives','trash','plots','webgl'].includes(action))return leaveGraph({route:action==='search-page'?'search':action});
  if(action==='profile'&&session.isShared&&session.room.authProvider==='wps')return showWpsAccount(session,openModal,projectManager,(id,role)=>projectManager.join(id,{role}));
  if(action==='profile')return editNickname(session,openModal,closeModal,renderNavigationFooter);
  if(['new-page','new-spreadsheet-page','new-smart-table-page','new-board-page','new-smartTable','new-plot','new-webgl','import'].includes(action))return leaveGraph({},{action});
  if(item.classList.contains('brand'))return leaveGraph();
  if(action)return actions[action]?.(item);
  if(item.href)window.open(item.href,'_blank','noopener');
 };
 void run().catch(error=>toast(error.message,'error'));
},true);
document.addEventListener('click',event=>{
 const action=event.target.closest('[data-action]');if(action?.dataset.action==='toggle-sidebar'){document.body.classList.toggle('sidebar-open');return;}if(action){if(!session.project&&!['close-modal','retry-workspace','help','projects','create-project','join-project'].includes(action.dataset.action)){toast('当前工作空间尚未载入，请重新连接服务。','error');return;}actions[action.dataset.action]?.(action);return;}
 const section=event.target.closest('[data-tree-section]');if(section){toggleNavigation('section:'+section.dataset.treeSection);return;}
 const pageToggle=event.target.closest('[data-toggle-page]');if(pageToggle){toggleNavigation(pageToggle.dataset.togglePage);return;}
 const projectPage=event.target.closest('[data-project-page],#wiki-return,.brand');if(projectPage){event.preventDefault();const hash=new URL(projectPage.href,location.origin).hash;let pageId='';try{if(hash.startsWith('#/page/'))pageId=decodeURIComponent(hash.slice(7));}catch{}void leaveGraph({pageId,route:pageId?'home':hash.replace(/^#\//,'')||'home'}).catch(error=>toast(error.message,'error'));return;}
 const documentButton=event.target.closest('[data-document]');if(documentButton){switchDoc(documentButton.dataset.document);return;}
 const tool=event.target.closest('button[data-tool]');if(tool){setTool(tool.dataset.tool);return;}
 const tab=event.target.closest('[data-inspector]');if(tab){setInspector(tab.dataset.inspector);return;}
 const shape=event.target.closest('[data-shape]');if(shape&&selection.length){updateSelectedNodes(()=>({shape:shape.dataset.shape}));return;}
 const color=event.target.closest('[data-color]');if(color&&selection.length){updateSelectedNodes(()=>({color:color.dataset.color}));return;}
 const cachedColor=event.target.closest('[data-custom-node-color]');if(cachedColor&&selection.length){setNodeAppearance($('#recent-node-color-field').value,cachedColor.dataset.customNodeColor);return;}
 const clearStyle=event.target.closest('[data-clear-node-style]');if(clearStyle&&selection.length){setNodeAppearance(clearStyle.dataset.clearNodeStyle,'none');return;}
 const edge=event.target.closest('[data-select-edge]');if(edge){canvas.select([],edge.dataset.selectEdge);return;}
 const template=event.target.closest('[data-template]');if(template){closeModal();newDocument(template.dataset.template);return;}
 const recover=event.target.closest('[data-recover]');if(recover){try{const r=JSON.parse(localStorage.getItem(session.storageKey('linkweave:recoveries')))?.[recover.dataset.recover];if(r){download(JSON.stringify({format:'linkweave',version:1,project:r.project},null,2),`${safeFilename(r.project.name)}_恢复备份.json`,'application/json');toast('未同步的项目快照已导出，可重新导入到任意项目。');}}catch(error){toast(error.message,'error');}return;}
 const join=event.target.closest('[data-join]');if(join){joinProjectModal(join.dataset.join);return;}
 const focus=event.target.closest('[data-focus]');if(focus){closeModal();setView('canvas');focusGraphNode(focus.dataset.focus);return;}
 const exp=event.target.closest('[data-export]');if(exp){exportFile(exp.dataset.export);return;}
 if(!event.target.closest('#menu'))$('#menu').hidden=true;
});
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#menu')&&!e.target.closest('[data-action="layout"],[data-action="doc-menu"]'))$('#menu').hidden=true;});
$('#modal').addEventListener('click',e=>{if(e.target===$('#modal')){const r=$('#modal').getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeModal();}});
$('#doc-title').addEventListener('dblclick',editTitle);
$('#code-editor').addEventListener('input',()=>{if(!session.writable||$('#code-editor').readOnly)return;setSourceDraft($('#code-editor').value);renderCodeState();});
$('#code-editor').addEventListener('scroll',()=>{$('#code-lines').scrollTop=$('#code-editor').scrollTop;});
$('#code-editor').addEventListener('keydown',e=>{if(e.key==='Tab'&&session.writable&&!e.target.readOnly){e.preventDefault();const t=e.target,start=t.selectionStart;t.setRangeText('  ',start,t.selectionEnd,'end');t.dispatchEvent(new Event('input'));}});
$('#import-file').addEventListener('change',e=>{const files=[...e.target.files];e.target.value='';void importGraphFiles(files);});
window.addEventListener('keydown',e=>{
 const typing=e.target.matches('input,textarea,select')||e.target.isContentEditable;
 if(e.defaultPrevented||document.querySelector('dialog[open]')||typing||e.target.closest?.('.author-panel,.author-toggle'))return;
 const key=e.key.toLowerCase(),mod=e.ctrlKey||e.metaKey;
 if(key==='escape'){document.body.classList.remove('sidebar-open');canvas.clear();setTool('select');$('#menu').hidden=true;return;}
 if(mod){if(['z','y','d','k','a','s'].includes(key))e.preventDefault();if(key==='z')e.shiftKey?redoAction():undoAction();else if(key==='y')redoAction();else if(key==='d'){if(copySelection())pasteSelection();}else if(key==='k')searchModal();else if(key==='a')canvas.select(canvas.graph.nodes.filter(n=>!n.collectionId).map(n=>n.id));else if(key==='s')exportFile('json');return;}
 if(key==='delete'||key==='backspace'){e.preventDefault();removeSelection();}else if(key==='v')setTool('select');else if(key==='h')setTool('hand');else if(key==='n')setTool('node');else if(key==='c')setTool('connect');else if(key==='f')canvas.fit();else if(key==='enter'&&selectedEdge){e.preventDefault();canvas.editEdge(selectedEdge);}else if(key==='enter'&&selection.length===1){e.preventDefault();if(graph().nodes.find(node=>node.id===selection[0])?.nameRouter)followNameRouter(selection[0]);else canvas.editNode(selection[0]);}
});
window.addEventListener('beforeunload',e=>{if(projectManager.busy||session.status==='local-saving'||session.pending.length){e.preventDefault();e.returnValue='';}});
hydrateIcons();
resourceAccess=mountResourceAccess({session,
 getProject:()=>session.project,
 getContext:()=>({surface:'graph',editable:session.writable,projectId:session.project?.id,shared:session.isShared,docId:activeDocId,workspaceId:session.workspace?.workspaceId,localId:session.activeLocalProjectId,clientId:session.isShared?session.room?.clientId:undefined}),
 onOpen:createGraphResourceOpener({getSession:()=>session,finishEditing:()=>canvas.finishEditing(true),persistDrafts,activateDocument:switchDoc,isBusy:()=>projectManager.busy||!!document.querySelector('dialog[open]:not(#resource-library-dialog)')}),
 onCreate:(kind,options)=>handoffResourceAction('new-'+kind,options),
 onImport:options=>handoffResourceAction('import',options),
 onRemove:record=>{
  if(!session.writable||projectManager.busy)throw new Error('当前工程暂时无法删除资料。');
  if(record.docId&&(record.docId===activeDocId||codeDrafts[record.docId]))throw new Error('请切换到其他图表，并处理该图表的源码草稿后再删除。');
  const ops=resourceDeletionOperations(session.project,record);
  applyOperations(session.project,ops);
  return commitAutomation({session,ops});
 },
 onError:error=>toast(error.message,'error'),
});
contextMenus=mountContextMenu({root:document,refreshPage:projectManager.refreshPage,allowGraphCanvas:true,resolveContext:resolveGraphContextMenu,onError:error=>toast(error.message,'error')});
mountPageTreeDrag({
 sidebar:$('#workspace-sidebar'),getProject:()=>session.project,canEdit:()=>session.writable,
 onMove:op=>{
  if(!commit([op],false))return;
  if(op.parentId&&navigationCollapsed.has(op.parentId))toggleNavigation(op.parentId);
  else renderProjectNavigation();
 }
});
mountGraphDragNavigation({getSession:()=>session,onEmbed:async(ops)=>{await commitAutomation({session,ops,commit:commitGraphAutomation});toast('图表已嵌入页面');},onError:error=>toast(error.message,'error')});
try{await session.initializeWorkspace();await requireNickname(session,renderNavigationFooter);try{navigationCollapsed=new Set(JSON.parse(localStorage.getItem(session.storageKey('linkweave:wiki-collapsed')))||[]);}catch{}const {missingLocalProjectId,folderIssue}=await projectManager.start(createDemoProject);if(missingLocalProjectId)location.href=`/?local=${encodeURIComponent(missingLocalProjectId)}#/home`;else if(!folderIssue&&!session.project&&!session.room&&!navigationParams.has('project')&&!navigationParams.has('local'))location.href='/#/home';else if(session.project)renderProject(session.project);}
catch(error){toast(`无法读取当前工作空间：${error.message}`,'error');openModal('无法读取当前工作空间','',`<p>${esc(error.message)}</p><button class="button primary" data-action="retry-workspace">重新连接</button>`);}

window.addEventListener('pagehide',event=>{session.disconnect();if(!event.persisted){contextMenus?.destroy();resourceAccess?.destroy();}});
window.addEventListener('pageshow',event=>{if(event.persisted){session.resume();resourceAccess?.refresh();}});
window.addEventListener('storage',event=>{if(!event.key||event.key.includes(':linkweave:editor-draft:source:'))renderStatus(session.status,session.pending.length);});
// A protected invitation keeps its requested project in the address until the join flow completes.
const queryProject=navigationParams.get('project');if(session.workspace&&queryProject&&queryProject!==session.room?.projectId){setTimeout(()=>joinProjectModal(queryProject),150);}
window.addEventListener('resize',()=>canvas.transform());

// Graph history can invert graph/project-name operations. Cross-surface edits
// reset it just as the existing full-project import does, instead of recording
// an undo entry that cannot restore pages or homepage blocks.
function commitGraphAutomation(ops,context){
 if(ops.every(op=>op.kind==='project:rename'||/^(doc|node|nodes|edge|group|graph):/.test(op.kind)))return commit(ops,true,context);
 const priorHistory=history,priorRedo=redo;history=[];redo=[];
 const accepted=commit(ops,false,context);
 if(!accepted){history=priorHistory;redo=priorRedo;}
 renderProject(session.project);return accepted;
}
async function applyAutomationHistory(direction){
 const item=(direction==='undo'?history:redo).at(-1);
 if(!item)return {status:'unchanged',revision:session.project.revision};
 await checkBrowserAiWrite(session,applyOperations(session.project,item[direction]),item[direction]);
 return commitAutomation({session,ops:item[direction],enforceAiRules:true,commit:(_ops,context)=>direction==='undo'?undoAction(context):redoAction(context)});
}

async function applyAutomationSource({asNew=false}={}){
 const d=doc(),pid=session.project.id,revision=session.project.revision,draft=copy(codeDrafts[d.id]);
 if(!draft)return {status:'unchanged',documentId:d.id};
 const blocks=extractMermaidBlocks(draft.text);
 if(blocks.length>1)throw Object.assign(new Error('一次只应用一张图，请使用文档导入处理多个 Mermaid 块。'),{code:'MULTIPLE_DIAGRAMS'});
 const layoutInfo={},parsed=await parseDocumentSource(blocks[0]?.source??draft.text,d.name,layoutInfo);
 if(session.project.id!==pid||doc().id!==d.id||session.project.revision!==revision)throw Object.assign(new Error('项目或图表已更新，请重新读取后应用。'),{code:'STALE_REVISION'});
 if(codeDrafts[d.id]?.text!==draft.text||codeDrafts[d.id]?.id!==draft.id||codeDrafts[d.id]?.pending)throw Object.assign(new Error('源码草稿已改变，请重新读取。'),{code:'DRAFT_CHANGED'});
 if(!asNew&&draft.base!==fingerprint(doc()))throw Object.assign(new Error('原图已有修改；可指定 asNew:true 将草稿另存为新图表。'),{code:'CONFLICT'});
 if(parsed.mode==='graph'&&!layoutInfo.hasLayout&&!asNew)parsed.graph=preserveManualLayout(parsed.graph,d.graph);
 const ops=asNew?[{kind:'doc:add',document:{...parsed,name:`${d.name.slice(0,110)} · 源码副本`}}]:[
  {kind:'doc:update',docId:d.id,patch:{mode:'graph'}},{kind:'graph:replace',docId:d.id,graph:parsed.graph},
  {kind:'doc:update',docId:d.id,patch:{mode:parsed.mode,source:parsed.source}}
 ];
 const submission=sourceSubmission(d.id,draft);
 try{
  await checkBrowserAiWrite(session,applyOperations(session.project,ops),ops);
  const outcome=await commitAutomation({session,ops,enforceAiRules:true,commit:(value,context)=>submitSource(value,{...context,...submission})});
  if(outcome.status==='saved'&&asNew)switchDoc(parsed.id);
  renderCode();return {...outcome,documentId:asNew?parsed.id:d.id};
 }catch(error){renderCode();throw error;}
}

window.WenShu=createGraphAutomation({
 session,canvas,getDocument:doc,getDrafts:()=>codeDrafts,
 isBusy:()=>Boolean(projectManager.busy||$('#modal').open||document.activeElement?.matches('#properties-panel input, #properties-panel textarea, #properties-panel select, #code-editor')),
 getUiState:()=>({pageId:activeGraphPage()?.id||'',view,inspectorTab,tool:currentTool,expandedCollections:[...activeCollections()].filter(id=>graph().groups.some(group=>group.id===id&&group.collection)),undoCount:history.length,redoCount:redo.length,workspaceId:session.workspace?.workspaceId,localKind:session.localKind}),
 getWorkspace:()=>structuredClone(session.workspace),refreshWorkspace:()=>session.refreshWorkspace(),switchLocalWorkspace,
 activateDocument:switchDoc,followNameRouter,setCollectionExpanded,focusNode:focusGraphNode,setView,setTool,setInspector,undo:()=>applyAutomationHistory('undo'),redo:()=>applyAutomationHistory('redo'),
 commit:commitGraphAutomation,
 setSourceDraft:text=>{setSourceDraft(text);renderCode();},
 discardSourceDraft:()=>{delete codeDrafts[activeDocId];persistDrafts();renderCode();},
 sourceApply:applyAutomationSource,
 exportSVG:async()=>{if(doc().mode==='graph')return canvas.exportSVG();try{return (await mermaidTask(sourceFor(doc(),false),{workbench:true,exporting:true})).svg;}catch{throw Object.assign(new Error('图表源码无法渲染。'),{code:'RENDER_FAILED'});}}
});

window.WenShu=withProjectAutomation(window.WenShu,{session,manager:projectManager,isBusy:()=>!!($('#modal')?.open||canvas.editing||canvas.gesture||document.activeElement?.matches('input,textarea,select,[contenteditable="true"]')),setSection:(section,collapsed)=>{const key='section:'+section;collapsed?navigationCollapsed.add(key):navigationCollapsed.delete(key);localStorage.setItem(session.storageKey('linkweave:wiki-collapsed'),JSON.stringify([...navigationCollapsed]));renderProjectNavigation();}});

