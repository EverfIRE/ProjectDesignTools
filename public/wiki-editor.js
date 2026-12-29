import {articleTags} from './wiki-tags.js';
import {renderBlockSourcePicker} from './block-source-picker.js';
import {renderPageIcon,renderPageIconInput,pageIconText} from './page-icon.js';
import {esc,icon,dateText} from './wiki-ui.js';
import {diagramEditLink,renderBlock,typeInfo} from './wiki-content.js';
import {draftKey} from './wiki-drafts.js';
import {backlinks} from './core/wiki.js';
import {displayPageSummary} from './wiki-copy.js';
import {projectPageDrafts} from './wiki-editor-preview.js';
import {renderComponentPalette} from './component-palette.js';
import {componentSizeAttributes,renderResizeHandles} from './component-resize.js';

// Hit testing only; the caller owns edit permission, drafts, IME and busy-state guards.
export function isEditorCanvasBlankTarget(target,root){
 const layout=root?.querySelector?.('.article-layout');
 if(!target?.closest||!root?.contains?.(target)||!layout?.classList.contains('editing'))return false;
 if(target.closest('.wiki-block,.component-rail,[data-editor-panel],button,a,input,textarea,select,summary,label,dialog,[data-inline-page-field],[contenteditable],[role="button"],[role="tab"]'))return false;
 return target===root||layout.contains(target);
}

export function valueFor(drafts,pageId,blockId,field,fallback){return drafts[draftKey(pageId,blockId,field)]?.value??fallback;}
function tools(block,inline){return `<div class="block-tools" role="toolbar" aria-label="内容块操作"><button class="grip" draggable="true" data-drag-block="${esc(block.id)}" aria-label="拖动内容块" title="拖动调整位置与宽度">${icon('grip',13)}</button><button type="button" class="block-type" data-block-action="select" aria-label="选择${typeInfo(block.type).name}组件" title="选择组件并调整显示视图与尺寸">${typeInfo(block.type).name}</button>${inline?`<button data-block-action="edit-text" aria-label="编辑正文" title="编辑正文">${icon('edit',12)}</button>`:''}<button data-block-action="up" title="上移" aria-label="上移内容块">${icon('up',12)}</button><button data-block-action="down" title="下移" aria-label="下移内容块">${icon('down',12)}</button><button data-block-action="duplicate" title="复制内容块" aria-label="复制内容块">${icon('copy',12)}</button><button data-block-action="insert" title="在下方选择组件。Ctrl+Enter 插入正文" aria-label="在下方插入内容">${icon('plus',13)}</button><button data-block-action="remove" title="删除此块" aria-label="删除内容块">${icon('trash',12)}</button></div>`;}
export function isInlineTextBlock(block,project){
 return !!block&&(['markdown','heading','callout','code'].includes(block.type)||
  block.type==='diagram'&&(project.documents.find(doc=>doc.id===block.docId)?.mode==='text'||!!block.content&&!block.docId));
}
export function renderInlineBlockEditor(block,page,drafts,project){
 const isMermaid=block.type==='diagram';
 const fallback=isMermaid?(block.content||project.documents.find(d=>d.id===block.docId)?.source||''):block.content;
 const val=valueFor(drafts,page.id,block.id,'content',fallback);
 const attrs=`data-block-field="content" data-block-id="${esc(block.id)}" spellcheck="false" aria-label="${isMermaid?'Mermaid 源码':typeInfo(block.type).name+'内容'}"`;
 const markdown=['markdown','callout'].includes(block.type);
 const input=markdown?`<div contenteditable="true" data-smart-text class="block-textarea markdown-body" ${attrs}>${esc(val)}</div>`:
  `<textarea class="block-textarea ${block.type==='heading'?'block-heading level-'+(block.level===3?3:2):'code-input'}" ${attrs} rows="1" maxlength="100000" placeholder="${block.type==='heading'?'输入章节标题':'写下你的内容…'}">
${esc(val)}</textarea>`;
 const body=block.type==='callout'?`<div class="callout" data-tone="${esc(block.tone)}"><span class="callout-mark">${icon(block.tone==='warning'?'help':'callout',19)}</span>${input}</div>`:input;
 return `<div class="inline-block-editor">${body}</div>`;
}
function pageFields(page,drafts){return `<div class="editor-inspector page-fields"><h3>${icon('file',14)} 页面信息</h3>${renderPageIconInput(valueFor(drafts,page.id,null,'icon',page.icon),{pageField:true})}<label class="field"><span>标题</span><input class="title-input" data-page-field="title" aria-label="页面标题" value="${esc(valueFor(drafts,page.id,null,'title',page.title))}" maxlength="160" placeholder="新页面"></label><label class="field"><span>摘要</span><textarea class="summary-input" data-page-field="summary" aria-label="页面摘要" rows="2" maxlength="1000" placeholder="页面摘要（可选）">${esc(valueFor(drafts,page.id,null,'summary',page.summary))}</textarea></label><button class="button plain page-settings-link" data-action="page-settings">${icon('settings',13)} 页面层级与标签</button></div>`;}
function draftConflictBanner(page,drafts){
 const count=Object.values(drafts).filter(draft=>draft.pageId===page.id&&draft.conflict).length;
 return count?`<div class="draft-banner">${icon('help',16)} 有 ${count} 项内容与远端修改冲突，你的文字仍保存在本机。<br><button data-action="draft-recovery">查看并恢复草稿 ${icon('arrow',12)}</button></div>`:'';
}
export function renderArticleEditorPanel(page,project,{selection,drafts,lastRemoved}){
 const selectedBlockId=selection.size===1?[...selection][0]:'',hasSelection=selection.size>0;
 const editorViews=`<div data-component-overview ${hasSelection?'hidden':''}>${renderComponentPalette({projectId:project.id,pageId:page.id})}</div>${hasSelection?`<div data-component-detail><button type="button" class="editor-back" data-action="clear-block-selection" aria-label="返回所有组件">${icon('arrow',14)} 所有组件</button>${selectedBlockId?renderInspector(page,project,selectedBlockId,drafts):`<section class="editor-inspector"><h3>已选中 ${selection.size} 个组件</h3><button class="button danger small" data-action="remove-selection">删除所选</button></section>`}</div>`:renderInspector(page,project,'',drafts)}`;
 return `<aside class="article-toc component-rail" aria-label="组件与页面属性" data-editor-panel="${esc(project.id+':'+page.id)}" data-editor-block="${esc(selectedBlockId||(hasSelection?'multiple':''))}" data-expanded="${hasSelection}"><button type="button" class="editor-panel-toggle" aria-expanded="${hasSelection}" aria-controls="wiki-editor-panel-content"><span>${hasSelection?'收起编辑面板':'展开编辑面板'}</span>${icon('down',14)}</button><div class="editor-panel-content" id="wiki-editor-panel-content">${draftConflictBanner(page,drafts)}${lastRemoved?'<div class="edit-help"><button class="text-link" data-action="undo-block">撤销删除</button></div>':''}${editorViews}</div></aside>`;
}
export function renderArticle(page,project,{editing=false,selectedBlockId='',selectedBlockIds=selectedBlockId?[selectedBlockId]:[],drafts={},peers=[],bookmarked=false,lastRemoved=false,editAction='edit',pageLinks=[],retainedHeadings=null}={}){
 const preview=editing?projectPageDrafts(page,drafts):page;
 const selection=new Set(editing?selectedBlockIds.filter(id=>preview.blocks.some(block=>block.id===id)):[]);
 const headings=retainedHeadings??[];
 const documents=retainedHeadings&&new Map(project.documents.map(doc=>[doc.id,doc]));
 const blocks=preview.blocks.map(block=>{
  const inline=editing&&isInlineTextBlock(block,project);
  const doc=documents&&documents.get(block.docId);
  const placeholder=(['markdown','callout'].includes(block.type)&&!block.content)||
   (['pdf','model'].includes(block.type)&&!block.url)||
   (block.type==='diagram'&&doc?.mode!=='graph'&&!doc?.source&&!block.content);
  const result=!retainedHeadings||placeholder
   ?renderBlock(block,project,{prefix:page.id,editCaption:editing,editable:editing&&['markdown','callout','diagram','pdf','model'].includes(block.type),pageLinks})
   :null;
  if(!retainedHeadings)headings.push(...result.headings);
  const selected=selection.has(block.id);const people=peers.filter(p=>p.pageId===page.id&&p.blockId===block.id);
  return `<section class="wiki-block ${selected?'selected':''}" data-block="${esc(block.id)}" data-span="${block.span}" ${componentSizeAttributes(block)} ${inline?'data-inline-text':''} ${editing?`tabindex="0" data-component-selected="${selected}"`:''} aria-label="${typeInfo(block.type).name}内容块">${editing?tools(block,inline):''}${people.length?`<span class="block-peer">${esc(people.map(p=>p.nickname).join('、'))} 正在查看</span>`:''}<div class="block-content component-size-content"${result?'':' data-retain-preview'}>${result?.html??''}</div>${editing?renderResizeHandles({id:block.id,label:typeInfo(block.type).name,span:block.span,height:block.height}):''}</section>`;
 }).join('');
 const related=retainedHeadings?[]:backlinks(project,page.id),readingSummary=displayPageSummary(preview);
 const updatedBy=typeof page.updatedBy==='string'&&page.updatedBy.trim()?page.updatedBy:'未记录';
 const readingRail=!editing?`<aside class="article-toc" aria-label="页面目录与导航"><div class="toc-heading">本页目录</div><nav class="toc-list" aria-label="本页目录">${headings.map(h=>`<a class="level-${h.level}" href="#${esc(h.id)}" data-scroll-heading="${esc(h.id)}">${esc(h.text)}</a>`).join('')}</nav><div class="toc-panel"><div class="toc-heading">项目导航</div><a href="#/home">${icon('home',13)} 项目首页</a><button data-action="search">${icon('search',13)} 搜索资料</button><button data-action="copy-page-link">${icon('link',13)} 复制页面链接</button></div></aside>`:'';
 const editorRail=editing?renderArticleEditorPanel(page,project,{selection,drafts,lastRemoved}):'';
 const html=`<div class="article-layout ${editing?'editing':'reading'}"><article class="article-main">
  <header class="article-header"><div class="article-meta">${!editing&&page.markdownFile?`<span class="md-source-filename" title="${esc(page.markdownFile.name)}">${esc(page.markdownFile.name)}</span>`:`<span>${editing?'正在编辑':'项目资料'}</span>`}<span>·</span><time>${dateText(page.updatedAt)}更新</time><span>·</span><span class="article-author" title="最后修改人">${esc(updatedBy)}</span>
  <div class="article-actions">${editing?`<button type="button" class="button outline small article-edit-button" data-page-import>${icon('upload',13)} 导入文件</button><button class="button outline small article-edit-button" data-mode="read" title="完成编辑。Ctrl+S 提交当前草稿">${icon('check',13)} 完成编辑</button>`:`<button class="button outline small article-edit-button" data-action="edit-page" title="${editAction==='authenticate'?'输入编辑密码后可修改此页':'修改页面内容'}">${icon(editAction==='authenticate'?'lock':'edit',13)} 编辑此页</button>`}
  <button class="icon-btn ${bookmarked?'starred':''}" data-action="bookmark" title="${bookmarked?'取消收藏':'收藏页面'}" aria-label="${bookmarked?'取消收藏':'收藏页面'}">${icon('star',16)}</button><button class="icon-btn" data-action="copy-page-link" title="复制页面链接" aria-label="复制页面链接">${icon('link',16)}</button><button class="icon-btn" data-action="page-menu" title="页面选项" aria-label="页面选项">${icon('more',17)}</button></div></div>
  <span class="article-icon">${renderPageIcon(preview.icon)}</span><h1 class="article-title"${editing?' data-inline-page-field="title" tabindex="0" title="双击或按 Enter 编辑标题"':''}>${esc(preview.title)}</h1>${readingSummary?`<p class="article-summary"${editing?' data-inline-page-field="summary" tabindex="0" title="双击或按 Enter 编辑摘要"':''}>${esc(readingSummary)}</p>`:''}
  ${articleTags(page)}</header>
  ${!editing?draftConflictBanner(page,drafts):''}<div class="block-grid" id="block-grid">${blocks||'<div class="article-empty">暂无内容</div>'}${editing?`<div class="insert-block"><button type="button" data-action="append-paragraph" title="新建正文（Ctrl / ⌘ + Enter）">${icon('plus',15)} 新建正文</button><button type="button" data-action="add-block">插入其他组件</button></div>`:''}</div>
  <footer class="article-bottom"><h3>${icon('link',13)} 提到这份资料的页面</h3><div class="backlink-list">${related.length?related.map(p=>`<a class="tag" href="#/page/${esc(p.id)}" data-wiki-page="${esc(p.id)}">${renderPageIcon(p.icon)} ${esc(p.title)}</a>`).join(''):'<p class="outline-empty">其他页面链接到这里后，会显示在这里。</p>'}</div></footer>
 </article>${editing?editorRail:readingRail}</div>`;
 return {html,headings};
}

/** Switch the editor controls while keeping live previews connected and usable. */
export function updateArticleMode(root,page,project,options,headings){
 const layout=root.querySelector('.article-layout'),article=layout?.querySelector('.article-main');
 const grid=article?.querySelector('#block-grid');
 if(!grid||layout.classList.contains('editing')===options.editing)return false;
 const old=[...grid.querySelectorAll(':scope > .wiki-block')];
 if(old.length!==page.blocks.length||old.some((section,i)=>section.dataset.block!==page.blocks[i].id||
  !section.querySelector(':scope > .block-content')||section.querySelector('.inline-block-editor,.wiki-inline-caption')))return false;
 const template=root.ownerDocument.createElement('template');
 template.innerHTML=renderArticle(page,project,{...options,retainedHeadings:headings}).html;
 const next=template.content,sections=next.querySelectorAll('#block-grid > .wiki-block');
 const rail=layout.querySelector(':scope > .article-toc'),header=article.querySelector(':scope > .article-header');
 if(!rail||!header||sections.length!==old.length)return false;
 const viewportTop=root.getBoundingClientRect().top;
 const anchor=root.scrollTop>0?old.find(section=>section.getBoundingClientRect().bottom>viewportTop+8):null;
 const anchorTop=anchor?.getBoundingClientRect().top;
 const restoreFocus=header.contains(root.ownerDocument.activeElement)&&
  root.ownerDocument.activeElement.matches('[data-action="edit-page"],[data-mode="read"]');
 const updateAttribute=(element,name,value)=>value===null?element.removeAttribute(name):element.setAttribute(name,value);
 layout.classList.toggle('editing',options.editing);layout.classList.toggle('reading',!options.editing);
 header.replaceWith(next.querySelector('.article-header'));
 rail.replaceWith(next.querySelector('.article-toc'));
 article.querySelector(':scope > .draft-banner')?.remove();
 const banner=next.querySelector('.article-main > .draft-banner');if(banner)grid.before(banner);
 grid.querySelector(':scope > .insert-block')?.remove();
 const insert=next.querySelector('#block-grid > .insert-block');if(insert)grid.append(insert);
 for(const [i,section] of old.entries()){
  const fresh=sections[i],block=page.blocks[i];
  const rendered=fresh.querySelector(':scope > .block-content');
  const body=section.querySelector(':scope > .block-content');
  for(const name of ['data-inline-text','tabindex','data-component-selected'])updateAttribute(section,name,fresh.getAttribute(name));
  section.classList.toggle('selected',fresh.classList.contains('selected'));
  for(const control of section.querySelectorAll(':scope > .block-tools,:scope > .component-resize-handles'))control.remove();
  const tools=fresh.querySelector(':scope > .block-tools'),handles=fresh.querySelector(':scope > .component-resize-handles');
  if(tools)section.prepend(tools);if(handles)section.append(handles);
  if(!rendered.hasAttribute('data-retain-preview')){
   body.replaceWith(rendered);continue;
  }
  if(!['image','video','model','pdf','diagram'].includes(block.type))continue;
  const caption=body.querySelector('.media-figure > figcaption');
  if(caption){
   caption.toggleAttribute('data-inline-caption',options.editing);
   updateAttribute(caption,'tabindex',options.editing?'0':null);
   updateAttribute(caption,'title',options.editing?'双击或按 Enter 编辑说明文字':null);
  }
  if(block.type==='image'){
   const image=body.querySelector('img[data-lightbox]');
   if(image)for(const [name,value] of [['role','button'],['tabindex','0'],['aria-haspopup','dialog']])
    updateAttribute(image,name,options.editing?null:value);
  }
  if(block.type==='diagram'){
   const card=body.querySelector('[data-diagram-doc]'),actions=card?.querySelector('.diagram-actions');
   if(!actions)continue;
   card.title=options.editing?'双击画布或标题栏打开关系图':'双击画布、标题栏或说明区打开关系图';
   actions.querySelector('[data-graph-link]')?.remove();
   if(options.editing)actions.insertAdjacentHTML('beforeend',diagramEditLink(card.dataset.diagramDoc));
  }
 }
 if(anchor)root.scrollTop+=anchor.getBoundingClientRect().top-anchorTop;
 if(restoreFocus)article.querySelector('[data-action="edit-page"],[data-mode="read"]')?.focus({preventScroll:true});
 return true;
}

export function renderInspector(page,project,selectedBlockId,drafts={}){
 const b=page.blocks.find(b=>b.id===selectedBlockId);
 if(!b)return pageFields(page,drafts);
 let fields=renderBlockSourcePicker(b,project);const field=(label,key,html)=>`<label class="field"><span>${label}</span>${html||`<input data-block-field="${key}" data-block-id="${esc(b.id)}" value="${esc(valueFor(drafts,page.id,b.id,key,b[key]))}" maxlength="${key==='language'?40:2000}">`}</label>`;
 if(b.type==='heading')fields+=field('标题级别','level',`<select data-block-prop="level"><option value="2" ${b.level===2?'selected':''}>章节标题 H2</option><option value="3" ${b.level===3?'selected':''}>小节标题 H3</option></select>`);
 if(b.type==='callout')fields+=field('提示样式','tone',`<select data-block-prop="tone">${[['info','信息'],['success','建议 / 完成'],['warning','注意'],['neutral','补充说明']].map(([v,l])=>`<option value="${v}" ${b.tone===v?'selected':''}>${l}</option>`).join('')}</select>`);
 if(['image','video','pdf','model'].includes(b.type))fields+=`<button class="button quiet small" data-media-block="${esc(b.id)}">${icon('upload',13)} ${b.type==='pdf'?'选择 / 更换 PDF':'选择 / 更换媒体'}</button>`+field('说明文字','caption')+(b.type==='image'?field('图片替代文字','alt'):'');
 if(b.type==='diagram')fields+=field('图表说明','caption')+(b.docId?`<a class="button quiet small" href="/graph.html?doc=${encodeURIComponent(b.docId)}" data-graph-link="${esc(b.docId)}">${icon('nodes',13)} 打开图形画布</a>`:'');
 if(b.type==='pageLink')fields+=field('关联页面','pageId',`<select data-block-prop="pageId"><option value="">选择页面…</option>${project.pages.filter(p=>!p.archived&&p.id!==page.id).map(p=>`<option value="${esc(p.id)}" ${p.id===b.pageId?'selected':''}>${esc(pageIconText(p.icon))} ${esc(p.title)}</option>`).join('')}</select>`);
 if(!b.unconfigured&&['spreadsheet','smartTable','plot','webgl'].includes(b.type))fields+=`<button class="button primary" data-edit-rich-block="${esc(b.id)}">${icon('edit',14)} ${b.type==='smartTable'?'编辑智能表格':b.type==='spreadsheet'?'编辑电子表格':b.type==='webgl'?'编辑渲染预览':'编辑公式绘图'}</button>`;
 if(!b.unconfigured&&b.type==='spreadsheet')fields+=field('显示视图','viewId',`<select data-block-prop="viewId"><option value="" ${!b.viewId?'selected':''}>完整工作簿</option>${(b.workbook?.extensions?.views||[]).map(v=>`<option value="${esc(v.id)}" ${b.viewId===v.id?'selected':''}>${esc(v.title)}</option>`).join('')}${b.viewId&&!(b.workbook?.extensions?.views||[]).some(v=>v.id===b.viewId)?`<option selected value="${esc(b.viewId)}">原视图已删除，请重新选择</option>`:''}</select>`)+`<p class="inspector-note">在工作簿左栏切换普通表格、图表、看板、日历或甘特视图。此处选择嵌入文档的视图；拖动组件调整位置，拖动边缘调整尺寸。</p>`;
 if(b.type==='code')fields+=field('语言标签','language');
 return `<div class="editor-inspector" data-inspector-block="${esc(b.id)}"><h3>${icon(typeInfo(b.type).icon,15)} ${typeInfo(b.type).name}</h3><label class="field"><span>内容宽度</span></label><div class="width-options">${[[12,'整行'],[6,'半行'],[4,'三分之一']].map(([span,label])=>`<button class="width-option ${b.span===span?'active':''}" data-block-span="${span}">${icon(span===12?'rect':'columns',16)}${label}</button>`).join('')}</div><p class="inspector-note">拖动内容块的边缘或角调整尺寸。小屏幕下自动改为整行。</p>${fields}<div class="inspector-actions"><button class="button quiet small" data-selected-block-action="duplicate">${icon('copy',13)} 复制内容块</button><button class="button danger small" data-selected-block-action="remove">${icon('trash',13)} 删除内容块</button></div></div>${pageFields(page,drafts)}`;
}
