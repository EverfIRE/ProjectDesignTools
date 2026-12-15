import {mountSpreadsheetViews} from './spreadsheet-view.js';
import {mountSmartDocumentViews} from './smart-document-view.js';
import {resolveProjectSmartRelationSource} from './core/smart-document-relation-sources.js';
import {validateProject} from './core/operations.js';
import {resolveTypedPage} from './core/typed-pages.js';
import {resourceToBlock} from './core/resources.js';
import {renderArticle} from './wiki-editor.js';
import {renderHomePage} from './wiki-home.js';
import {renderBlock,hydrateMermaids} from './wiki-content.js';
import {esc} from './wiki-ui.js';
import {renderWikiSidebar,renderWikiTopbar} from './wiki-frame.js';

function fail(code,message){const error=new Error(message);error.code=code;throw error;}

/** The snapshot is injected as a CDP argument. This module never opens a project
 * session, reads browser storage, writes data, or starts a network connection. */
export function prepareSnapshot(input){
 if(!input||typeof input!=='object'||Array.isArray(input))fail('INVALID_ARGUMENT','需要项目快照与显示目标');
 const target=input.target;
 if(!target||!['home','page','document'].includes(target.kind))fail('INVALID_TARGET','目标必须为 home、page 或 document');
 let project;try{project=validateProject(input.project);}catch(error){fail('INVALID_PROJECT',error.message);}
 const snapshot={project,target:{kind:target.kind},options:input.options??{}};
 if(target.kind==='page'){
  snapshot.page=project.pages.find(page=>page.id===target.id&&!page.archived);
  if(!snapshot.page)fail('TARGET_NOT_FOUND','要显示的页面不存在或已归档');
  snapshot.target.id=snapshot.page.id;
  const source=resolveTypedPage(project,snapshot.page);
  // Reader-only projection: canonical content remains outside the stored page.
  if(source)snapshot.block=source.kind!=='graph'
   ?resourceToBlock(source.resource,{id:`page-${snapshot.page.id}`,span:12})
   :{id:`page-${snapshot.page.id}`,type:'diagram',span:12,docId:source.document.id,content:'',caption:''};
 }else if(target.kind==='document'){
  snapshot.document=project.documents.find(document=>document.id===target.id);
  if(!snapshot.document)fail('TARGET_NOT_FOUND','要显示的图表不存在');
  snapshot.target.id=snapshot.document.id;
  snapshot.block={id:`document-${snapshot.document.id}`,type:'diagram',span:12,docId:snapshot.document.id,content:'',caption:''};
 }
 return snapshot;
}

export function renderSnapshotMarkup(snapshot){
 if(snapshot.target.kind==='home')return renderHomePage(snapshot.project,{withPalette:true});
 if(snapshot.target.kind==='page'){
  const page=snapshot.block?{...snapshot.page,blocks:[snapshot.block]}:snapshot.page;
  return renderArticle(page,snapshot.project).html;
 }
 const diagram=renderBlock(snapshot.block,snapshot.project,{prefix:`document-${snapshot.document.id}`}).html;
 return `<div class="article-layout reading"><article class="article-main" data-doc-id="${esc(snapshot.document.id)}"><header class="article-header"><div class="article-meta">项目资料</div><h1 class="article-title">${esc(snapshot.document.name)}</h1></header><div class="block-grid"><section class="wiki-block" data-block="${esc(snapshot.block.id)}" data-span="12"><div class="block-content">${diagram}</div></section></div></article></div>`;
}

function identifyElements(root,snapshot){
 const page=root.querySelector('.article-main');
 if(page&&snapshot.page)page.dataset.pageId=snapshot.page.id;
 for(const element of root.querySelectorAll('[data-home-module]'))element.dataset.moduleId=element.dataset.homeModule;
 for(const element of root.querySelectorAll('[data-block]')){
  element.dataset.blockId=element.dataset.block;
  const module=element.closest('[data-module-id]');
  const block=snapshot.page?.blocks.find(block=>block.id===element.dataset.blockId)||snapshot.project.home.modules.find(item=>item.id===module?.dataset.moduleId)?.block||snapshot.block;
  if(block?.type==='diagram'&&block.docId)element.dataset.docId=block.docId;
  if(snapshot.page)element.dataset.pageId=snapshot.page.id;
 }
 for(const element of root.querySelectorAll('[data-open-page],[data-wiki-page]'))element.dataset.pageId=element.dataset.openPage||element.dataset.wikiPage;
 for(const element of root.querySelectorAll('[data-graph-link]'))if(element.dataset.graphLink)element.dataset.docId=element.dataset.graphLink;
 for(const [attribute,identifier] of [['node','nodeId'],['edge','edgeId'],['group','groupId']])for(const element of root.querySelectorAll(`[data-${attribute}]`)){
  element.dataset[identifier]=element.dataset[attribute];
  const owner=element.closest('[data-doc-id]');if(owner)element.dataset.docId=owner.dataset.docId;
  const block=element.closest('[data-block-id]');if(block)element.dataset.blockId=block.dataset.blockId;
 }
}

function bounded(promise,ms){
 let timer;
 return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('timeout')),ms);})]).finally(()=>clearTimeout(timer));
}
function mediaReady(element,timeoutMs){
 return new Promise(resolve=>{
  let timer;
  const events=element.tagName==='IMG'?['load','error']:['loadeddata','error'];
  const finish=status=>{clearTimeout(timer);for(const event of events)element.removeEventListener(event,handlers[event]);resolve(status);};
  const handlers={load:()=>finish(element.naturalWidth?'ready':'error'),loadeddata:()=>finish('ready'),error:()=>finish('error')};
  if(element.tagName==='IMG'&&element.complete)return finish(element.naturalWidth?'ready':'error');
  if(element.tagName==='VIDEO'&&element.readyState>=2)return finish('ready');
  if(element.error)return finish('error');
  for(const event of events)element.addEventListener(event,handlers[event],{once:true});
  timer=setTimeout(()=>finish('timeout'),timeoutMs);
 });
}

function rectangle(element){
 const rect=element.getBoundingClientRect();
 const round=value=>Math.round(value*1000)/1000;
 return {x:round(rect.x+window.scrollX),y:round(rect.y+window.scrollY),width:round(rect.width),height:round(rect.height)};
}
function overflow(element){return {horizontal:element.scrollWidth>element.clientWidth+1,vertical:element.scrollHeight>element.clientHeight+1,clientWidth:element.clientWidth,clientHeight:element.clientHeight,scrollWidth:element.scrollWidth,scrollHeight:element.scrollHeight};}

export function installSnapshotRenderer(root){
 let current=null,busy=false,warnings=[],assets=[],fontStatus='unavailable',spreadsheetCleanup=null;
 function measure(){
  if(!current)fail('NOT_RENDERED','尚未注入项目快照');
  const surface=root.closest('.wiki-shell')||root;
  const elements=[...surface.querySelectorAll('[data-page-id],[data-block-id],[data-module-id],[data-doc-id],[data-node-id],[data-edge-id],[data-group-id]')].map(element=>{
   const data=element.dataset;
   const kind=data.nodeId?'node':data.edgeId?'edge':data.groupId?'group':data.blockId?'block':data.moduleId?'module':data.docId?'document':element.matches('article')?'page':'page-link';
   return {kind,id:data.nodeId||data.edgeId||data.groupId||data.blockId||data.moduleId||data.docId||data.pageId,...(data.nodeId?{nodeId:data.nodeId}:{}),...(data.edgeId?{edgeId:data.edgeId}:{}),...(data.groupId?{groupId:data.groupId}:{}),...(data.pageId?{pageId:data.pageId}:{}),...(data.blockId?{blockId:data.blockId}:{}),...(data.moduleId?{moduleId:data.moduleId}:{}),...(data.docId?{docId:data.docId}:{}),rect:rectangle(element),text:(element.textContent??'').trim().slice(0,2000),textTruncated:(element.textContent??'').trim().length>2000,overflow:overflow(element),visible:!!element.getClientRects().length};
  });
  const doc=document.documentElement;
  return {version:'1.0',projectId:current.project.id,revision:current.project.revision,target:{...current.target},coordinateSpace:'document-css-pixels',viewport:{width:window.innerWidth,height:window.innerHeight,deviceScaleFactor:window.devicePixelRatio},document:{width:Math.max(doc.clientWidth,doc.scrollWidth,document.body.scrollWidth),height:Math.max(doc.clientHeight,doc.scrollHeight,document.body.scrollHeight)},content:rectangle(root),frame:Object.fromEntries(['sidebar','topbar','app-status'].map(id=>[id,document.getElementById(id)]).filter(([,element])=>element).map(([id,element])=>[id,rectangle(element)])),elements,assets:assets.map(asset=>({...asset,rect:rectangle(asset.element),element:undefined})),fonts:fontStatus,warnings:[...warnings],ready:!busy};
 }
 async function render(input){
  if(busy)fail('RENDER_BUSY','已有快照正在渲染');
  const next=prepareSnapshot(input);
  busy=true;warnings=[];assets=[];fontStatus='unavailable';current=next;
  try{
   document.title=`${next.page?.title||next.document?.name||next.project.home.title||next.project.name} · 络简`;
   const sidebar=document.getElementById('sidebar'),topbar=document.getElementById('topbar'),status=document.getElementById('app-status');
   const route=next.target.kind==='home'?'home':'page';
   if(sidebar)sidebar.innerHTML=renderWikiSidebar(next.project,{route,pageId:next.page?.id||'',shared:true});
   if(topbar)topbar.innerHTML=renderWikiTopbar(next.project,{route,pageId:next.page?.id||'',shared:true,title:next.document?.name||''});
   if(status)status.innerHTML=`<span>项目资料快照</span><span>修订 ${next.project.revision}</span>`;
   spreadsheetCleanup?.();
   root.innerHTML=renderSnapshotMarkup(next);
   const spreadsheetViews=mountSpreadsheetViews(root,{resolveResource:id=>next.project.resources?.find(r=>r.id===id)});
   const smartViews=mountSmartDocumentViews(root,{loadActorAvatars:false,resolveRelationSource:id=>resolveProjectSmartRelationSource(next.project,id)});
   spreadsheetCleanup=()=>{spreadsheetViews?.();smartViews?.();};
   identifyElements(root.closest('.wiki-shell')||root,next);
   window.scrollTo(0,0);
   const timeout=Number.isFinite(next.options.assetTimeoutMs)?Math.min(10000,Math.max(100,next.options.assetTimeoutMs)):5000;
   // Lazy images below the viewport must load before a full-page screenshot.
   for(const image of root.querySelectorAll('img'))image.loading='eager';
   for(const video of root.querySelectorAll('video')){video.preload='auto';video.autoplay=false;video.pause();}
   const assetTasks=[...root.querySelectorAll('img,video')].map(async element=>{
    const src=element.getAttribute('src')||'',kind=element.tagName==='IMG'?'image':'video';
    let allowed=false;try{const url=new URL(src,location.href);allowed=url.origin===location.origin||['data:','blob:'].includes(url.protocol);}catch{}
    let status=allowed?await mediaReady(element,timeout):'blocked';
    if(status==='ready'&&kind==='image'&&element.decode)try{await bounded(element.decode(),timeout);}catch{status='error';}
    if(kind==='video')element.pause();
    const item={kind,src,status,blockId:element.closest('[data-block-id]')?.dataset.blockId??null,moduleId:element.closest('[data-module-id]')?.dataset.moduleId??null,width:kind==='image'?element.naturalWidth:element.videoWidth,height:kind==='image'?element.naturalHeight:element.videoHeight,element};
    assets.push(item);
    if(status!=='ready')warnings.push({code:status==='blocked'?'ASSET_BLOCKED':status==='timeout'?'ASSET_TIMEOUT':'ASSET_FAILED',message:status==='blocked'?'外部媒体未加载':status==='timeout'?'媒体加载超时':'媒体加载失败',kind,src,blockId:item.blockId,moduleId:item.moduleId});
   });
   // Mermaid measures text during SVG generation: finish font loading first.
   if(document.fonts)try{
    const family=getComputedStyle(root).fontFamily;
    await bounded(Promise.all([document.fonts.ready,document.fonts.load(`16px ${family}`,'项目资料络简 📄')]),timeout);
    fontStatus='ready';
   }catch{fontStatus='timeout';warnings.push({code:'FONT_TIMEOUT',message:'字体加载超时'});}
   await Promise.all([hydrateMermaids(root),spreadsheetViews.ready,smartViews.ready,...assetTasks]);
   identifyElements(root.closest('.wiki-shell')||root,next);
   for(const error of root.querySelectorAll('.diagram-error'))warnings.push({code:'DIAGRAM_FAILED',message:error.textContent,blockId:error.closest('[data-block-id]')?.dataset.blockId??null});
   // Two paint frames allow SVG sizing and responsive wrapping to settle.
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   busy=false;
   return {layout:measure(),warnings:[...warnings]};
  }catch(error){busy=false;throw error;}
 }
 return Object.freeze({version:'1.0',render,measure});
}

if(typeof document!=='undefined'){
 const root=document.getElementById('main-content');
 if(root)window.WenShuRender=installSnapshotRenderer(root);
}
