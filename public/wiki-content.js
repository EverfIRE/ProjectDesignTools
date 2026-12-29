import {renderPdfBlock,mountPdfBlocks} from './pdf-block.js';
import {inlineVideo,mountInlineVideos} from './inline-video.js';
import {mountModelViews} from './model-view.js';
import {mermaidTask} from './mermaid-theme.js';
import { BLOCK_TYPES } from './core/block-types.js';
export { BLOCK_TYPES };
import {projectGraphCollections} from './core/graph-navigation.js';
import {renderPageIcon} from './page-icon.js';
import {renderWebGL,mountWebGLViews} from './webgl-view.js';
import {renderedMediaURL} from './local-media.js';
import {renderSpreadsheet,mountSpreadsheetViews} from './spreadsheet-view.js';
import {renderSmartDocument,mountSmartDocumentViews} from './smart-document-view.js';
import {smartProjectViewerContactId} from './smart-document-contact-actor.js';
import {createSmartWpsAttachmentAccess} from './smart-document-wps-attachment-access.js';
import {createWpsRelationReader} from './smart-document-wps-relation-reader.js';
import {renderPlot,mountPlotViews} from './plot-view.js';
import {esc,icon} from './wiki-ui.js';
import {renderMarkdown,safeUrl} from './wiki-render.js';
import {GraphCanvas} from './canvas.js';
import {displayPageSummary} from './wiki-copy.js';
import {resolveProjectSmartRelationSource,setSmartRelationSources} from './core/smart-document-relation-sources.js';
import {smartRelationSourceURL,projectPageLinks} from './project-navigation.js';
import {renderExtensionResource} from './extension-resource-ui.js';

const extensionType={type:'extension',name:'扩展资料',icon:'code'};
export const typeInfo=type=>type==='extension'?extensionType:BLOCK_TYPES.find(t=>t.type===type)||BLOCK_TYPES[0];
export const diagramEditLink=id=>`<a href="/graph.html?doc=${encodeURIComponent(id)}" data-graph-link="${esc(id)}">编辑图表 ${icon('external',11)}</a>`;
let svgSequence=0;
const graphCache=new Map();
export function graphSVG(graph){
 const key=JSON.stringify(graph);
 if(!graphCache.has(key)){const element=document.createElement('div'),canvas=new GraphCanvas(element,{interactive:false});canvas.setGraph(projectGraphCollections(graph));if(graphCache.size>40)graphCache.delete(graphCache.keys().next().value);graphCache.set(key,canvas.exportSVG({themed:true}));}
 const suffix=`wiki${++svgSequence}`;
 let svg=graphCache.get(key).replaceAll('id="arrow"',`id="arrow-${suffix}"`).replaceAll('id="arrow-selected"',`id="arrow-selected-${suffix}"`).replaceAll('url(#arrow)',`url(#arrow-${suffix})`).replaceAll('url(#arrow-selected)',`url(#arrow-selected-${suffix})`);
 svg=svg.replace(/tabindex="[^"]*"/g,'').replaceAll('role="button"','role="img"').replaceAll('aria-label="关系编辑画布，双击空白处添加节点"','aria-label="关系图表"');
 return svg;
}
export function renderBlock(block,project,{editable=false,prefix='page',editCaption=false,inertMedia=false,pageLinks=projectPageLinks(project)}={}){
 const headings=[];let html='';
 const caption=block.caption?`<figcaption${editCaption?' data-inline-caption tabindex="0" title="双击或按 Enter 编辑说明文字"':''}>${esc(block.caption)}</figcaption>`:'';
 if(block.unconfigured)return {headings,html:`<div class="unconfigured-component" role="img" aria-label="${esc(typeInfo(block.type).name)}尚未配置资料"></div>`};
 const markdown=source=>{const result=renderMarkdown(source,{pages:project.pages,prefix:`${prefix}-${block.id}`});headings.push(...result.headings);return `<div class="markdown-body">${result.html}</div>`;};
 switch(block.type){
  case 'heading':{const level=block.level===3?3:2,id=`${prefix}-${block.id}`;headings.push({id,text:block.content,level});html=`<h${level} id="${esc(id)}" class="block-heading level-${level}">${esc(block.content||'章节标题')}</h${level}>`;break;}
  case 'markdown':html=block.content?markdown(block.content):`<p class="outline-empty">${editable?'点击输入正文。':''}</p>`;break;
  case 'callout':html=`<div class="callout" data-tone="${esc(block.tone)}"><span class="callout-mark">${icon(block.tone==='warning'?'help':'callout',19)}</span>${markdown(block.content||(editable?'点击填写提示内容。':''))}</div>`;break;
  case 'model':{
   const name=esc(block.alt||'三维模型');
   const pending=block.modelNotes?.filter(note=>!note.done).length??0;
   html=block.url?`<figure class="media-figure model-figure">
    <div class="model-view" data-component-interactive data-model-url="${esc(block.url)}">
     <div class="model-toolbar"><span class="model-name">${icon('cube',16)}<strong title="${name}">${name}</strong></span>
      <span data-model-pending role="status" ${pending?'':'hidden'}>${pending?pending+' 条批注待处理':''}</span>
      <span class="model-actions"><button type="button" class="button quiet small" disabled data-model-reset>复位</button></span></div>
     <div class="model-stage"><span role="status">正在加载模型…</span></div>
    </div>${caption}</figure>`:`<div class="media-placeholder">${icon('cube',28)}<strong>${editable?'添加 FBX / OBJ / Maya':'尚未添加三维模型'}</strong>${editable?`<button class="button outline small" data-media-block="${esc(block.id)}">上传或选择模型</button>`:''}</div>`;
   break;
  }
  case 'pdf':html=renderPdfBlock(block,{editable,caption});break;
  case 'image':case 'video':{
   const image=block.type==='image';
   const src=renderedMediaURL(safeUrl(block.url,{image:true}));
   const previewAttrs=inertMedia?' inert':editCaption?'':' role="button" tabindex="0" aria-haspopup="dialog"';
   const player=image?`<img${previewAttrs} src="${esc(src)}" alt="${esc(block.alt||block.caption||'页面图片')}" loading="lazy" data-lightbox="${esc(block.id)}">`:inlineVideo(block,inertMedia);
   html=src?`<figure class="media-figure">${player}${caption}</figure>`
    :`<div class="media-placeholder">${icon(block.type,28)}<strong>${editable?'添加'+(image?'图片或 GIF':'视频'):'尚未添加媒体'}</strong>${editable?`<button class="button outline small" data-media-block="${esc(block.id)}">上传或选择媒体</button>`:''}</div>`;
   break;
  }
  case 'diagram':{const doc=project.documents.find(d=>d.id===block.docId);const source=block.content||doc?.source;html=`<div class="diagram-card" ${doc?`data-diagram-doc="${esc(doc.id)}" title="${editCaption?'双击画布或标题栏打开关系图':'双击画布、标题栏或说明区打开关系图'}"`:''}><div class="diagram-header">${icon('nodes',15)}<strong>${esc(doc?.name||'Mermaid 图表')}</strong><span class="diagram-actions"><button data-expand-diagram="${esc(block.id)}">放大查看</button>${doc&&editable?diagramEditLink(doc.id):''}</span></div>${doc?.mode==='graph'?`<div class="embedded-graph">${graphSVG(doc.graph)}</div>`:source?`<pre class="wiki-mermaid"><code>${esc(source)}</code></pre>`:`<div class="media-placeholder">${icon('nodes',26)}<span>请选择项目中的图表</span>${editable?`<button class="button outline small" data-diagram-block="${esc(block.id)}">选择图表</button>`:''}</div>`}${block.caption?`<div class="media-figure">${caption}</div>`:''}</div>`;break;}
  case 'spreadsheet':html=renderSpreadsheet(block.workbook,{editable,blockId:block.id,viewId:block.viewId});break;
  case 'smartTable':html=renderSmartDocument(setSmartRelationSources(block.smartTable,id=>resolveProjectSmartRelationSource(project,id)),{editable,blockId:block.id,viewId:block.viewId,pageLinks});break;
  case 'webgl':html=renderWebGL(block,{editable});break;
  case 'plot':html=renderPlot(block.plot,{editable,blockId:block.id});break;
  case 'extension':html=renderExtensionResource(block.extension,{resourceId:prefix==='resource'?'':block.resourceId,editable});break;
  case 'pageLink':{const page=project.pages?.find(p=>p.id===block.pageId&&!p.archived),summary=displayPageSummary(page);html=page?`<a href="#/page/${encodeURIComponent(page.id)}" class="page-link-card" data-wiki-page="${esc(page.id)}"><span>${renderPageIcon(page.icon)}</span><span><strong>${esc(page.title)}</strong>${summary?`<small>${esc(summary)}</small>`:''}</span>${icon('arrow',17)}</a>`:`<div class="media-placeholder">${icon('link',23)}<span>${block.pageId?'链接页面已归档或不存在':'选择要关联的页面'}</span></div>`;break;}
  case 'code':html=`<div class="code-card"><div class="code-language">${esc(block.language||'CODE')}</div><pre><code>${esc(block.content)}</code></pre></div>`;break;
  case 'divider':html='<hr class="block-divider">';break;
  default:html='<p class="outline-empty">此内容块暂不支持显示。</p>';
 }
 return {html,headings};
}
// Keep the original source out of the DOM. The viewer moves the SVG out of
// its container and retains the root for drag and zoom, so update it in place.
const mermaidSources=new WeakMap();
let paletteRevision=0;
async function drawMermaid(el,source){
 if(!el.isConnected)return;
 const revision=paletteRevision;
 const box=document.createElement('div');
 box.className='mermaid-output';
 try{
  const {svg}=await mermaidTask(source);
  if(!el.isConnected)return;
  if(revision!==paletteRevision)return drawMermaid(el,source);
  box.innerHTML=svg;
  const rendered=box.querySelector('svg');
  if(!rendered)throw new Error('缺少图表');
  if(el.matches('svg')){
   el.id=rendered.id;
   el.replaceChildren(...rendered.childNodes);
  }else{
   mermaidSources.set(rendered,source);
   el.replaceWith(box);
  }
 }catch{
  if(!el.isConnected||el.matches('svg'))return;
  el.classList.remove('rendering');
  box.className='diagram-error';box.textContent='图表暂时无法渲染，请编辑源码检查语法。';el.before(box);
 }
}
if(typeof document!=='undefined')document.addEventListener('wenshu:themechange',()=>{
 paletteRevision++;
 for(const svg of document.querySelectorAll('.mermaid-output > svg,svg.diagram-viewer-svg')){
  if(mermaidSources.has(svg))void drawMermaid(svg,mermaidSources.get(svg));
 }
});
export function hydrateMermaids(root){
 return Promise.all([...root.querySelectorAll('pre.wiki-mermaid:not(.rendering)')].map(el=>{
  el.classList.add('rendering');
  return drawMermaid(el,el.textContent);
 }));
}

export function mountInteractiveBlocks(root,{editable=false,onEdit,resolveResource,spreadsheetContext,resolveRelationSource,pageLinks=projectPageLinks(),personInfoReader,readPersonInfoDocument,resolvePersonInfoRelationSource,wpsRelationContext,workbookPreview,documentPreview,initialSelection,readSavedBlockSource,readPrintDocument,readPrintActorName,getAssetSession}={}){
 const pdfBlocks=mountPdfBlocks(root,documentPreview);
 const cleanupVideos=mountInlineVideos(root,spreadsheetContext);
 const cleanupModels=mountModelViews(root,getAssetSession,spreadsheetContext);
 const cleanupWebGL=mountWebGLViews(root,{getAssetSession});
 const cleanupSheets=mountSpreadsheetViews(root,{onEdit:editable?onEdit:undefined,resolveResource,spreadsheetContext});
 const savedBlockIds=[...root.querySelectorAll('[data-smart-document-view][data-smart-block-id]')].map(host=>host.dataset.smartBlockId).filter(Boolean);
 const savedDocument=blockId=>savedBlockIds.includes(blockId)?readPersonInfoDocument?.(blockId):undefined;
 const readViewerContactId=wpsRelationContext?()=>root.isConnected&&wpsRelationContext.assertContext()
  ?smartProjectViewerContactId(wpsRelationContext.session):undefined:undefined;
 const wpsCloudFiles=wpsRelationContext&&savedBlockIds.length?createSmartWpsAttachmentAccess(
  wpsRelationContext.session,wpsRelationContext.origin,()=>{
   if(!root.isConnected||!wpsRelationContext.assertContext())throw new Error('当前页面或工程会话已改变。');
  },root.ownerDocument.defaultView):undefined;
 const relations=wpsRelationContext&&savedBlockIds.length?createWpsRelationReader({
  ...wpsRelationContext,
  assertContext:()=>root.isConnected&&wpsRelationContext.assertContext(),
  getSavedDocument:()=>({tables:savedBlockIds.flatMap(id=>savedDocument(id)?.tables??[])}),
  onChange:()=>cleanupSmart.refreshRelationSources(),
 }):undefined;
 const relationSourceUrl=wpsRelationContext?(source,viewId,blockId)=>{
  const {session,assertContext}=wpsRelationContext;
  if(session.blocked||!root.isConnected||!assertContext())return undefined;
  return smartRelationSourceURL(session,root.ownerDocument.defaultView.location.origin,source,viewId,{
   resolveRelationSource,readWpsSourceInfo:id=>relations?.info(id),embeddedSource:readSavedBlockSource?.(blockId),
  });
 }:undefined;
 const cleanupSmart=mountSmartDocumentViews(root,{presenceContext:spreadsheetContext,onEdit:editable?onEdit:undefined,pageLinks,resolveRelationSource,personInfoReader,readPersonInfoDocument,resolvePersonInfoRelationSource,readViewerContactId,wpsCloudFiles,workbookPreview,documentPreview,
  relationSourceUrl,initialSelection,readPrintDocument,readPrintActorName,
  ...(relations?{
   resolveWpsRelationSource:(id,source)=>relations.resolve(id,source??relations.listCached().find(item=>item.id===id)?.wpsSource),
   hasSavedWpsRelations:blockId=>relations.hasSavedSources()&&savedDocument(blockId)?.tables.some(table=>table.fields.some(field=>field.recordLinkSettings?.wpsSource)),
   authorizeWpsRelations:relations.authorize,
  }:{}),
 });
 const relationsReady=relations?.refresh();
 const cleanupPlots=mountPlotViews(root,{editable,onEdit:editable?onEdit:undefined});
 const cleanup=()=>{relations?.destroy();pdfBlocks.dispose();cleanupVideos();cleanupModels();cleanupWebGL?.();cleanupSheets?.();cleanupSmart?.();cleanupPlots?.();};
 cleanup.refreshPersonInfo=cleanupSmart.refreshPersonInfo;
 cleanup.refreshAttachmentAccess=()=>{pdfBlocks.refresh();cleanupSmart.refreshAttachmentAccess?.();};
 cleanup.refreshRelationSources=()=>{cleanupSmart.refreshViewer();return relations?.refresh();};
 cleanup.ready=Promise.all([cleanupSheets?.ready,cleanupSmart?.ready,cleanupPlots?.ready,relationsReady]);return cleanup;
}
