import {collectProjectResources,RESOURCE_TYPES} from './core/resource-index.js';
import {resourceToBlock,RESOURCE_KINDS} from './core/resources.js';
import {isArchivedRendering} from './core/render-archive.js';
import {resolveResource} from './resource-actions.js';
import {renderBlock} from './wiki-content.js';
import {esc,icon} from './wiki-ui.js';

const kinds=new Map(RESOURCE_TYPES.map(type=>[type.kind,type.label]));

/** A resource view addresses its saved source; opening never creates a copy. */
export function findResourcePage(project,id){
 let targetId=String(id||'');
 if(!targetId)return null;
 const parts=targetId.split(':');
 if(parts.length===3&&['page','home'].includes(parts[0])){
  // A previously opened inline resource may have been promoted by another page.
  // Its old address should continue to reach the canonical source.
  const block=parts[0]==='page'?project?.pages?.find(page=>page.id===parts[1])?.blocks.find(block=>block.id===parts[2]):project?.home?.modules?.find(module=>module.id===parts[1]&&module.type==='content')?.block;
  if(block?.id===parts[2]&&block.resourceId)targetId=`resource:${block.resourceId}`;
  if(block?.id===parts[2]&&block.type==='diagram'&&block.docId)targetId=`doc:${block.docId}`;
 }
 const [record]=collectProjectResources(project,{targetId});
 if(!record)return null;
 try{
  const source=resolveResource(project,record);
  if(record.kind==='visualBoard')return {record,source,block:null};
  const block=source.resource?resourceToBlock(source.resource,{id:source.resource.id}):source.block;
  return {record,source,block};
 }catch{return null;}
}

export function renderResourcePage(project,id,{editable=false}={}){
 const current=findResourcePage(project,id);
 if(!current)return '<section class="resource-page resource-page--missing"><h1>未找到资料</h1><p>资料已不存在，或来源页面已移入回收站。</p><button class="button outline" data-action="home">返回项目首页</button></section>';
 const {record,source,block}=current,label=kinds.get(record.kind)||'资料';
 if(record.kind==='markdown')return '<section class="resource-page"><button class="button primary" data-open-page="'+esc(record.pageId)+'">'+esc(record.title)+'</button></section>';
 if(record.kind==='visualBoard'){
  const pages=record.locations.filter(location=>location.pageKind==='board');
  const lines=record.preview.elements.map(item=>item.text||item.title).filter(Boolean);
  return `<section class="resource-page" data-resource-page="${esc(record.id)}" data-resource-kind="visualBoard">
   <header class="resource-page__header"><div><span class="resource-page__type">${esc(label)}${editable?'':' · 只读'}</span><h1>${esc(record.title)}</h1></div></header>
   <div class="resource-page__content"><p>${esc(record.summary)}</p>${lines.length?`<ul>${lines.map(line=>`<li>${esc(line)}</li>`).join('')}</ul>`:''}</div>
   ${pages.length?`<footer class="resource-page__locations"><strong>引用位置</strong>${pages.map(page=>`<button data-open-page="${esc(page.pageId)}">${esc(page.label)}</button>`).join('')}</footer>`:''}
  </section>`;
 }
 if(!block)return `<section class="resource-page"><h1>${esc(record.title)}</h1><p>此关系图使用独立画布。</p><a class="button primary" href="/graph.html?doc=${encodeURIComponent(record.docId)}" data-graph-link="${esc(record.docId)}">打开关系图</a></section>`;
 const canRename=editable&&!!source.resource,locations=record.locations||[];
 const content=renderBlock(block,project,{editable,prefix:'resource'}).html;
 const openLabel=record.kind==='smartTable'?'打开智能表格':record.kind==='spreadsheet'?'打开电子表格':record.kind==='plot'?(editable?'编辑函数绘图':'查看函数绘图'):record.kind==='extension'?(editable?'编辑扩展资料':'打开扩展资料'):record.kind==='webgl'?(block.language==='material'?(editable?'编辑材质':'查看材质'):isArchivedRendering(block.language)?'查看案例原件':editable?'编辑渲染预览':'查看预览配置'):'查看图表';
 const openControl=(block.language!=='material'||editable)&&RESOURCE_KINDS.includes(record.kind)?`<button class="button primary" data-open-resource-editor>${icon('edit',14)} ${openLabel}</button>`:'';
 const saveAsControl=editable&&record.kind==='webgl'&&!isArchivedRendering(block.language)?'<button class="button outline" data-save-resource-as>另存为</button>':'';
 const exportControl=RESOURCE_KINDS.includes(record.kind)
  ?`<button class="button outline" data-export-resource>${record.kind==='webgl'&&isArchivedRendering(block.language)?'下载原件':'导出资料'}</button>`:'';
 return `<section class="resource-page" data-resource-page="${esc(record.id)}" data-resource-kind="${esc(record.kind)}">
  <header class="resource-page__header"><div><span class="resource-page__type">${esc(label)}${editable?'':' · 只读'}</span><h1${canRename?' data-resource-title tabindex="0" title="双击或按 Enter 修改资料名称"':''}>${esc(record.title)}</h1></div><div class="resource-page__actions">${openControl}${saveAsControl}${exportControl}${RESOURCE_KINDS.includes(record.kind)?`<button class="button outline" data-action="export-markdown">导出 Markdown</button>${editable?'<button class="button outline" data-action="import-markdown">导入 Markdown 副本</button>':''}`:''}${canRename?'<button class="button outline" data-rename-resource>重命名</button>':''}</div></header>
  <div class="resource-page__content" data-resource-content>${content}</div>
  ${locations.length?`<footer class="resource-page__locations"><strong>引用位置</strong>${locations.map(location=>location.pageId?`<button data-open-page="${esc(location.pageId)}">${esc(location.label||location.pageTitle||'页面')}</button>`:`<button data-action="home">${esc(location.label||'项目首页')}</button>`).join('')}</footer>`:''}
 </section>`;
}
