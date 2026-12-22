import {modelFileMime,projectAssetMime} from './core/project-asset-types.js';
import {RESOURCE_PAYLOAD_FIELDS} from './core/resources.js';
import {renderBlockSourcePicker} from './block-source-picker.js';
import {renderPageIcon} from './page-icon.js';
import {componentSizeAttributes,renderResizeHandles} from './component-resize.js';
import {normalizeWorkbook} from './core/spreadsheet.js';
import {normalizeSmartDocument} from './core/smart-document.js';
import {normalizePlot} from './core/plot.js';
import { createDefaultHome, createHomeModule } from './core/home.js';
import { createBlock, listChildren, RESOURCE_BLOCK_TYPES } from './core/wiki.js';
import { BLOCK_TYPES, renderBlock, typeInfo, hydrateMermaids } from './wiki-content.js';
import {isInlineTextBlock} from './wiki-editor.js';
import {editInlineCaption} from './wiki-inline-caption.js';
import {mountInlineText, renderTextTools} from './wiki-inline-text.js';
import { displayPageSummary } from './wiki-copy.js';
import { esc, icon } from './wiki-ui.js';
import {renderComponentPalette} from './component-palette.js';
import {HOME_PAGE_ID} from './home-placement.js';
import { CORE_TYPES, MODULE_TYPES, homeModuleCanRemove, applyHomeEdit } from './core/home-edit.js';
export { homeModuleCanRemove, applyHomeEdit };

const DATE_FORMAT = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Shanghai' });
const clone = value => structuredClone(value);
const limitFor = value => Math.max(1, Math.min(24, Math.floor(Number(value) || 1)));
const activePages = project => (project.pages || []).filter(page => !page.archived);
const moduleInfo = item => item.type === 'content'
  ? BLOCK_TYPES.find(type => type.type === item.block?.type) || { name: '内容', icon: 'text' }
  : MODULE_TYPES[item.type] || MODULE_TYPES.content;
const moduleName = item => item.title || moduleInfo(item).name || moduleInfo(item).title;
const disabled = value => value ? ' disabled' : '';

/** Immutable draft operations. The server remains the authority for saved-home validation. */

function dateLabel(value) {
  try { return DATE_FORMAT.format(new Date(value)); }
  catch { return ''; }
}

function selectedPages(item, project, exclude) {
  const pages = activePages(project);
  const ids = item.pageIds?.length ? item.pageIds : item.pageId ? [item.pageId] : [];
  if (ids.length) {
    const byId = new Map(pages.map(page => [page.id, page]));
    return ids.map(id => byId.get(id)).filter(Boolean).slice(0, limitFor(item.limit));
  }
  const roots = listChildren(project);
  const choices = roots.length ? roots : pages;
  return choices.filter(page=>!exclude?.has(page.id)).slice(0, item.type === 'featured' ? 1 : limitFor(item.limit));
}

function renderPageCard(page, project, featured = false) {
  const summary = displayPageSummary(page);
  return `<button type="button" class="home-page-card${featured ? ' home-featured-card' : ''}" data-open-page="${esc(page.id)}"><span class="home-page-symbol">${renderPageIcon(page.icon)}</span><span class="home-page-copy"><strong>${esc(page.title)}</strong>${summary ? `<span class="home-page-summary">${esc(summary)}</span>` : ''}<span class="home-page-meta">${dateLabel(page.updatedAt)}<span>·</span>${esc(page.updatedBy || '未记录')}${listChildren(project, page.id).length ? `<span>·</span>${listChildren(project, page.id).length} 个子页面` : ''}</span></span>${icon('arrow', 16)}</button>`;
}

function renderModuleBody(item, project, editCaption = false, exclude, pageLinks) {
  const pages = activePages(project), limit = limitFor(item.limit);
  switch (item.type) {
    case 'featured': case 'pages': {
      const selected = selectedPages(item, project, exclude);
      return selected.length ? `<div class="home-page-grid${item.type === 'featured' ? ' home-featured-grid' : ''}">${selected.map(page => renderPageCard(page, project, item.type === 'featured')).join('')}</div>` : '<p class="home-empty">暂无页面</p>';
    }
    case 'search':
      return `<form class="home-module-search" id="home-search" role="search">${icon('search', 18)}<input name="query" aria-label="搜索项目资料" placeholder="搜索标题、正文或标签" autocomplete="off"><button type="submit" class="button primary">搜索</button></form>`;
    case 'recent': {
      const recent = [...pages].sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0) || a.id.localeCompare(b.id)).slice(0, limit);
      return recent.length ? `<div class="home-recent-list">${recent.map(page => `<button type="button" class="home-recent-row" data-open-page="${esc(page.id)}"><span class="home-recent-symbol">${renderPageIcon(page.icon)}</span><span><strong>${esc(page.title)}</strong><small><time datetime="${esc(page.updatedAt)}">${dateLabel(page.updatedAt)}</time><span>·</span>${esc(page.updatedBy || '未记录')}</small></span>${icon('chevron', 13)}</button>`).join('')}</div>` : '<p class="home-empty">暂无更新</p>';
    }
    case 'tags': {
      const counts = new Map();
      for(const page of pages)for(const tag of new Set(page.tags||[]))counts.set(tag,(counts.get(tag)||0)+1);
      const tags = [...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a)).slice(0,limit);
      return tags.length ? `<div class="home-tags">${tags.map(tag => `<button type="button" class="tag" data-filter-tag="${esc(tag)}">${esc(tag)} <span>${counts.get(tag)}</span></button>`).join('')}</div>` : '<p class="home-empty">暂无标签</p>';
    }
    case 'graphs': {
      const documents = (project.documents || []).slice(0, limit);
      return documents.length ? `<div class="home-graph-list">${documents.map(doc => `<a class="home-graph-link" href="/graph.html?doc=${encodeURIComponent(doc.id)}" data-graph-link="${esc(doc.id)}">${icon('nodes', 19)}<strong>${esc(doc.name)}</strong>${icon('external', 13)}</a>`).join('')}</div>` : '<p class="home-empty">暂无图表</p>';
    }
    case 'content': {
      if (!item.block) return '';
      const { html } = renderBlock(item.block, project, { editable: false, editCaption, inertMedia:editCaption, prefix: `home-${item.id}`, pageLinks });
      return `<div class="home-content-block wiki-block" data-block="${esc(item.block.id)}" data-home-block="${esc(item.block.id)}">${html.replaceAll('data-lightbox=', 'data-home-lightbox=').replaceAll('data-expand-diagram=', 'data-home-expand-diagram=')}</div>`;
    }
    default: return '';
  }
}

function moduleHeading(item, { editing, canEdit, saving } = {}) {
  if (item.type === 'content' && !item.title) return '';
  if (!editing && item.type==='search' && (!item.title || item.title==='搜索')) return '';
  const title = editing && canEdit
    ? `<input class="home-heading-input" data-home-field="title" data-home-mutable aria-label="模块标题" maxlength="160" value="${esc(item.title)}" placeholder="${esc(moduleInfo(item).title || '')}"${disabled(saving)}>`
    : `<span>${esc(moduleName(item))}</span>`;
  return `<h2 class="home-module-heading">${icon(moduleInfo(item).icon, 17)}${title}</h2>`;
}

function modulePreview(item, project, options) {
  const {editing} = options, heading = moduleHeading(item, options);
  const graph = item.block?.type === 'diagram' && project.documents?.some(doc => doc.id === item.block.docId);
  const editCaption = editing && options.canEdit && !options.saving && !!item.block?.caption && ['image','video','pdf','model','diagram'].includes(item.block.type);
  const inert = editing && !editCaption && !graph && !isInlineTextBlock(item.block, project);
  return `<div class="home-module-preview component-size-content">${heading}<div class="home-module-body"${inert ? ' inert' : ''}>${renderModuleBody(item, project, editCaption, item.type==='pages' ? options.exclude : undefined, options.pageLinks)}</div></div>`;
}

function field(label, control, className = '') {
  return `<label class="home-field ${className}"><span>${esc(label)}</span>${control}</label>`;
}

function inputField(label, fieldName, value, { block = false, type = 'text', saving = false, maxlength, placeholder = '' } = {}) {
  return field(label, `<input type="${type}" data-home-${block ? 'block-' : ''}field="${fieldName}" data-home-mutable value="${esc(value)}"${maxlength ? ` maxlength="${maxlength}"` : ''}${placeholder ? ` placeholder="${esc(placeholder)}"` : ''}${disabled(saving)}>`);
}

function pageChoices(item, project, saving) {
  const pages = activePages(project);
  const chosen = new Set(item.pageIds?.length ? item.pageIds : item.pageId ? [item.pageId] : []);
  return `<div class="home-page-choice"><div class="home-choice-heading"><span>指定页面</span><button type="button" class="button plain small" data-home-command="reset-pages" data-home-mutable${disabled(saving)}>自动选择</button></div><div class="home-page-options">${pages.length ? pages.map(page => `<label><input type="checkbox" data-home-page-id="${esc(page.id)}" data-home-mutable${chosen.has(page.id) ? ' checked' : ''}${disabled(saving)}><span>${renderPageIcon(page.icon)} ${esc(page.title)}</span></label>`).join('') : '<span class="home-empty">暂无页面</span>'}</div></div>`;
}

function contentSettings(item, project, saving) {
  const block = item.block;
  if (!block) return '';
  const source=renderBlockSourcePicker(block,project,{moduleId:item.id,disabled:saving});
  if(block.unconfigured)return source;
  const blockField = (label, name, value, options = {}) => inputField(label, name, value, { block: true, saving, ...options });
  const select = (label, name, options) => field(label, `<select data-home-block-field="${name}" data-home-mutable${disabled(saving)}>${options}</select>`);
  const option = (value, label, selected) => `<option value="${esc(value)}"${selected === value ? ' selected' : ''}>${esc(label)}</option>`;
  if (block.type === 'pdf') {
    return `<div class="home-media-edit"><label class="button outline small home-file-button">${icon('upload',15)}选择 / 更换 PDF<input type="file" data-home-upload="${esc(item.id)}" data-home-mutable accept=".pdf,application/pdf"${disabled(saving)}></label><span class="home-upload-status" data-home-upload-status="${esc(item.id)}" role="status"></span></div>${blockField('说明文字','caption',block.caption)}`;
  }
  if (block.type === 'model') {
    return `<div class="home-media-edit"><label class="button outline small home-file-button">${icon('upload',15)}上传 FBX / OBJ / Maya<input type="file" data-home-upload="${esc(item.id)}" data-home-mutable accept=".fbx,.obj,.ma,.mb"${disabled(saving)}></label><span class="home-upload-status" data-home-upload-status="${esc(item.id)}" role="status"></span></div>${blockField('说明文字','caption',block.caption)}`;
  }
  if (block.type === 'image' || block.type === 'video') {
    const isVideo = block.type === 'video';
    return `<div class="home-media-edit"><label class="button outline small home-file-button">${icon('upload', 15)}${isVideo ? '上传视频' : '上传图片 / GIF'}<input type="file" data-home-upload="${esc(item.id)}" data-home-mutable accept="${isVideo ? 'video/mp4,video/webm,video/ogg,.mp4,.webm,.ogg' : 'image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif'}"${disabled(saving)}></label><span class="home-upload-status" data-home-upload-status="${esc(item.id)}" role="status"></span></div>${blockField('媒体地址', 'url', block.url, { type: 'url', placeholder: 'https://… 或项目媒体地址' })}${isVideo ? '' : blockField('替代文字', 'alt', block.alt)}${blockField('说明文字', 'caption', block.caption)}`;
  }
  if (block.type === 'diagram') {
    const doc = (project.documents || []).find(item => item.id === block.docId);
    return `${source}${blockField('说明文字', 'caption', block.caption)}${doc ? `<a class="button quiet small" href="/graph.html?doc=${encodeURIComponent(doc.id)}" data-graph-link="${esc(doc.id)}">${icon('nodes', 13)} 打开图形画布</a>` : ''}`;
  }
  if (block.type === 'pageLink') return select('链接到页面', 'pageId', option('', '选择页面', block.pageId) + activePages(project).map(page => option(page.id, page.title, block.pageId)).join(''));
  if (['spreadsheet','smartTable','plot','webgl'].includes(block.type)) return `${source}<button class="button outline" data-edit-rich-block="${esc(block.id)}" ${disabled(saving)}>${block.type==='smartTable'?'编辑智能表格':block.type==='spreadsheet'?'编辑电子表格':block.type==='webgl'?'编辑渲染预览':'编辑函数绘图'}</button>`;
  if (block.type === 'divider') return '';
  let extra = '';
  if (block.type === 'heading') extra = select('标题层级', 'level', option('2', '二级标题', String(block.level)) + option('3', '三级标题', String(block.level)));
  if (block.type === 'callout') extra = select('提示类型', 'tone', option('info', '说明', block.tone) + option('warning', '注意', block.tone));
  if (block.type === 'code') extra = blockField('代码语言', 'language', block.language);
  return extra;
}

function renderModule(item, index, project, options) {
  const { editing, saving, home, openModules = new Set() } = options;
  const core = CORE_TYPES.has(item.type);
  const inline=editing&&isInlineTextBlock(item.block,project);
  const editor = editing ? `<div class="home-module-tools"><span class="home-module-kind">${icon(moduleInfo(item).icon, 15)}${esc(moduleInfo(item).name || moduleInfo(item).title)}${core ? '<span class="home-core-label">基础模块</span>' : ''}</span><div class="home-module-controls">${inline?`<button type="button" class="home-tool" data-home-command="edit-text" aria-label="编辑正文" title="编辑正文"${disabled(saving)}>${icon('edit',15)}</button>`:''}<button type="button" class="home-tool home-drag-handle" draggable="${!saving}" data-home-drag="${esc(item.id)}" data-home-mutable title="拖动排序" aria-label="拖动${esc(moduleName(item))}排序"${disabled(saving)}>${icon('grip', 16)}</button><button type="button" class="home-tool" data-home-command="up" data-home-mutable aria-label="上移${esc(moduleName(item))}" title="上移"${disabled(saving || index === 0)}>${icon('up', 15)}</button><button type="button" class="home-tool" data-home-command="down" data-home-mutable aria-label="下移${esc(moduleName(item))}" title="下移"${disabled(saving || index === home.modules.length - 1)}>${icon('down', 15)}</button><select class="home-width-select" data-home-field="span" data-home-mutable aria-label="${esc(moduleName(item))}的列宽"${disabled(saving)}>${Array.from({length:12},(_,i)=>i+1).map(span => `<option value="${span}"${item.span === span ? ' selected' : ''}>${span} 列</option>`).join('')}</select>${core ? '' : `<button type="button" class="home-tool home-remove" data-home-command="remove" data-home-mutable aria-label="删除${esc(moduleName(item))}" title="删除模块"${disabled(saving)}>${icon('trash', 15)}</button>`}</div></div><details class="home-module-settings"${options.withPalette?' hidden':''} data-home-settings="${esc(item.id)}"${openModules.has(item.id) ? ' open' : ''}><summary>配置模块</summary><div class="home-settings-fields">${inputField('模块标题', 'title', item.title, { saving, maxlength: 160, placeholder: item.type === 'content' ? '可不填' : moduleName(item) })}${['featured', 'pages', 'recent', 'tags', 'graphs'].includes(item.type) ? field('显示数量', `<input type="number" min="1" max="24" data-home-field="limit" data-home-mutable value="${limitFor(item.limit)}"${disabled(saving)}>`): ''}${['featured', 'pages'].includes(item.type) ? pageChoices(item, project, saving) : ''}${item.type === 'content' ? contentSettings(item, project, saving) : ''}</div></details>` : '';
  return `<section class="home-module${editing ? ' is-editing' : ''}" data-home-module="${esc(item.id)}" data-home-type="${esc(item.type)}" ${inline?'data-inline-home':''}${editing?` tabindex="0"`:''}${(options.selectedModuleIds||[options.selectedModuleId]).includes(item.id)?' data-home-selected="true"':''} ${componentSizeAttributes(item)} data-home-span="${Number.isInteger(item.span)&&item.span>=1&&item.span<=12?item.span:12}">${editor}${editing&&!saving&&!options.conflict?renderResizeHandles({...item,label:moduleName(item)}):''}${modulePreview(item,project,options)}</section>`;
}

function statusContent({ conflict, error, saving }) {
  if (conflict) return `<div class="home-notice" role="alert"><span>${esc(typeof conflict === 'string' ? conflict : '首页已有新的修改，你的草稿已保留。采用服务器版本会放弃这份草稿。')}</span><button type="button" class="button outline small" data-home-command="reload"${disabled(saving)}>采用服务器版本</button></div>${error ? `<p class="home-error" role="alert">${esc(error)}</p>` : ''}`;
  return error ? `<p class="home-error" role="alert">${esc(error)}</p>` : '';
}

function renderHomeRail(project, home, options) {
  const selected=home.modules.find(item=>item.id===options.selectedModuleId),saving=options.saving||options.conflict;
  const palette=renderComponentPalette({projectId:project.id,pageId:HOME_PAGE_ID});
  if(options.selectedModuleIds?.length>1)return `<aside class="home-component-rail" aria-label="首页组件面板"><div class="home-settings-fields"><button type="button" class="button quiet" data-home-command="overview">${icon('arrow',14)} 所有组件</button><h3>已选中 ${options.selectedModuleIds.length} 个组件</h3><button class="button danger small" data-action="remove-selection"${disabled(saving)}>删除所选</button></div></aside>`;
  if(!selected)return `<aside class="home-component-rail" aria-label="首页组件面板"><div data-home-overview>${palette}<div class="home-add-bar"><label for="home-add-kind">页面入口</label><select id="home-add-kind" data-home-add-kind><option value="featured">精选页面</option><option value="graphs">图表入口</option></select><button class="button outline small" data-home-command="add"${disabled(saving)}>添加</button><span class="home-module-count">${home.modules.length} / 40</span></div></div></aside>`;
  return `<aside class="home-component-rail" aria-label="首页组件面板"><div data-home-overview hidden>${palette}</div><div class="home-settings-fields" data-home-owner="${esc(selected.id)}"><button type="button" class="button quiet" data-home-command="overview">${icon('arrow',14)} 所有组件</button><h3>${esc(moduleName(selected))}</h3>${inputField('模块标题','title',selected.title,{saving,maxlength:160})}${field('宽度',`<select data-home-field="span"${disabled(saving)}>${Array.from({length:12},(_,i)=>i+1).map(span=>`<option value="${span}"${selected.span===span?' selected':''}>${span} / 12 列</option>`).join('')}</select>`)}${inputField('高度（留空自动）','height',selected.height??'',{saving,type:'number'})}${['featured','pages','recent','tags','graphs'].includes(selected.type)?inputField('显示数量','limit',selected.limit,{saving,type:'number'}):''}${['featured','pages'].includes(selected.type)?pageChoices(selected,project,saving):''}${selected.type==='content'?contentSettings(selected,project,saving):''}</div></aside>`;
}

/** Pure home renderer. Mount the controller after inserting this string into its own root. */
export function renderHomePage(project, options = {}) {
  const home = options.home || project.home || createDefaultHome();
  const editing = !!options.editing, saving = !!options.saving, canEdit = !!options.canEdit;
  const renderOptions = { ...options, home, editing, saving };
  const pages=activePages(project);
  const defaults=createDefaultHome().modules;
  // A reading layout for untouched grids only. Never reorder a saved custom
  // layout or change the coordinates used by the drag and resize editor.
  const standard=!editing && home.modules.length===defaults.length && defaults.every((d,i)=>{
    const m=home.modules[i];
    return m.id===d.id && m.type===d.type && m.span===d.span && m.height==null;
  });
  const modules=()=>{
    const render=(m,i)=>renderModule(m,i,project,renderOptions);
    if(!standard)return home.modules.map(render).join('');
    const [featured,search,entries,recent,tags]=home.modules;
    const picks=selectedPages(featured,project);
    if(!entries.pageIds?.length && !entries.pageId)renderOptions.exclude=new Set(picks.map(page=>page.id));
    const hasEntries=selectedPages(entries,project,renderOptions.exclude).length>0;
    const primary=(picks.length?render(featured,0):'')+(hasEntries||!pages.length?render(entries,2):'');
    const secondary=(pages.length?render(recent,3):'')+(pages.some(page=>page.tags?.length)?render(tags,4):'');
    return render(search,1)+`<div class="home-library">${primary}</div>`+(secondary?`<div class="home-activity">${secondary}</div>`:'');
  };
  const stats=editing?'':`<div class="home-overview"><span>${pages.length} 个页面</span>${project.resources?.length?`<span>${project.resources.length} 项资料</span>`:''}${project.pages?.some(p=>p.vault)?`<button type="button" data-action="archives">${icon('archive',13)}${project.pages.filter(p=>p.vault).length} 份归档</button>`:''}</div>`;
  const title = home.title?.trim() || project.name || '项目首页';
  const actions = editing
    ? `<button type="button" class="button outline" data-home-command="cancel"${disabled(saving)}>取消</button><button type="button" class="button primary" data-home-command="save"${disabled(saving || options.conflict)}>${icon('save', 15)}${saving ? '正在保存…' : '保存首页'}</button>`
    : canEdit ? `<button type="button" class="button outline" data-home-command="edit">${icon('edit', 15)}编辑首页</button><button type="button" class="button primary" data-action="new-page">${icon('plus', 15)}新建页面</button>` : '';
  const palette = editing ? `<div class="home-add-bar"><label for="home-add-kind">添加模块</label><select id="home-add-kind" data-home-add-kind data-home-mutable${disabled(saving || home.modules.length >= 40)}><optgroup label="内容">${BLOCK_TYPES.map(item => `<option value="content:${item.type}">${esc(item.name)}</option>`).join('')}</optgroup><optgroup label="入口"><option value="featured">精选页面</option><option value="graphs">图表入口</option></optgroup></select><button type="button" class="button outline" data-home-command="add" data-home-mutable${disabled(saving || home.modules.length >= 40)}>${icon('plus', 15)}添加</button><span class="home-module-count">${home.modules.length} / 40</span></div>` : '';
  return `<div class="project-home${editing ? ' home-is-editing' : ''}${options.withPalette&&editing?' home-with-palette':''}${standard?' home-standard':''}"><header class="project-home-header"><div class="project-home-title">${editing && canEdit ? `<h1><input class="home-title-input" data-home-title data-home-mutable aria-label="首页标题" maxlength="160" value="${esc(home.title)}" placeholder="${esc(project.name || '项目首页')}"${disabled(saving)}></h1>` : `<h1>${esc(title)}</h1>${stats}`}</div><div class="project-home-actions">${actions}</div></header><div class="home-status" aria-live="polite">${statusContent({ ...options, saving })}</div>${options.withPalette?'':palette}<div class="home-layout"><div class="home-module-grid">${modules()}</div>${options.withPalette&&editing?renderHomeRail(project,home,renderOptions):''}</div></div>`;
}

/**
 * One session belongs to one retained home draft, not a mounted view. The owner
 * must return null from getHome when that draft identity is no longer current,
 * and cancel the session when discarding it or switching projects. An already
 * sent upload may remain in the original project's media library after cancel.
 */
export function createHomeUploadSession({ projectId, getHome, onChange, onError } = {}) {
  const pending = new Map(), listeners = new Set();
  let active = true;
  const publish = event => { for (const listener of listeners) listener(event); };
  const currentHome = () => active ? getHome?.() : null;

  return {
    projectId,
    hasPendingUploads: () => pending.size > 0,
    getPendingUploads: () => [...pending.values()].map(task => ({ moduleId: task.moduleId, blockId: task.blockId, name: task.name })),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    cancel() {
      if (!active) return;
      active = false; pending.clear();
      publish({ kind: 'cancelled' }); listeners.clear();
    },
    async upload(moduleId, file, uploadFile) {
      if (!active || !file || pending.has(moduleId)) return;
      const initial = currentHome()?.modules.find(item => item.id === moduleId)?.block;
      if (!initial) return;
      let task, updatedHome, failure;
      try {
        if (!['image', 'video', 'pdf', 'model'].includes(initial.type)) throw new Error('这个内容块不支持上传媒体。');
        const mime = initial.type === 'pdf' ? projectAssetMime(file.name, file.type) : initial.type === 'model' ? modelFileMime(file) : file.type || ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm', ogg: 'video/ogg' }[String(file.name).split('.').at(-1).toLowerCase()]);
        if (file.size > 100 * 1024 * 1024) throw new Error('文件不能超过 100 MiB。');
        if (initial.type === 'pdf' ? mime !== 'application/pdf' : initial.type === 'model' ? !mime : initial.type === 'video' ? !['video/mp4', 'video/webm', 'video/ogg', 'application/ogg'].includes(mime) : !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mime)) throw new Error('请选择与内容块类型相符的文件。');
        task = { moduleId, blockId: initial.id, type: initial.type, url: initial.url, assetId: initial.assetId, name: file.name || '' };
        pending.set(moduleId, task); publish({ kind: 'started', moduleId });
        if (!uploadFile) throw new Error('请先创建或加入可编辑的服务器项目，再上传媒体。');
        const asset = await uploadFile(file, mime);
        const latestHome = currentHome();
        if (!latestHome || pending.get(moduleId) !== task) return;
        const latest = latestHome.modules.find(item => item.id === moduleId)?.block;
        if (!latest || latest.id !== task.blockId || latest.type !== task.type) throw new Error('原内容块已删除或更换；已上传的文件仍保留在项目媒体库中。');
        if (latest.url !== task.url || latest.assetId !== task.assetId) throw new Error('模块的媒体地址已更改；已上传的文件仍保留在项目媒体库中。');
        if (!asset?.url) throw new Error('上传没有返回有效的媒体地址。');
        const next = applyHomeEdit(latestHome, { kind: 'block', id: moduleId, patch: { url: asset.url, assetId: asset.id || '', alt: (latest.type === 'model' || latest.type === 'pdf' ? '' : latest.alt) || asset.name || file.name || '' } });
        onChange?.(clone(next));
        updatedHome = next;
      } catch (error) {
        if (!currentHome()) return;
        failure = error instanceof Error ? error : new Error(String(error));
        onError?.(failure);
      } finally {
        if (task && pending.get(moduleId) === task) pending.delete(moduleId);
        if (currentHome()) publish({ kind: 'settled', moduleId, home: updatedHome, error: failure?.message || '' });
      }
    },
  };
}

/** Local event lifecycle; project/session ownership and save acknowledgements stay with the caller. */
export function mountHomeEditor(rootElement, options = {}) {
  const settings = { ...options };
  const project = settings.project;
  let home = clone(settings.home || project.home || createDefaultHome());
  let destroyed = false, dragId = '', inline;
  const listeners = [];
  const findModule = id => home.modules.find(item => item.id === id);
  const owner = element => element?.closest?.('[data-home-owner]')?.dataset.homeOwner || element?.closest?.('[data-home-module]')?.dataset.homeModule;
  const contained = element => element && rootElement.contains(element);
  const isMutable = () => settings.editing && settings.canEdit && !settings.saving;
  const ownsUploads = !settings.uploads;
  const uploads = settings.uploads || createHomeUploadSession({
    projectId: project.id,
    getHome: () => destroyed ? null : home,
    onChange: next => { home = clone(next); settings.onChange?.(clone(home)); },
    onError: error => { settings.error = error.message; },
  });
  if (uploads.projectId !== project.id) throw new Error('首页上传会话与当前项目不一致。');

  function refreshStatus() {
    const status = rootElement.querySelector('.home-status');
    if (status) status.innerHTML = statusContent(settings);
    for (const button of rootElement.querySelectorAll('[data-home-command="save"]')) button.disabled = !!settings.saving || !!settings.conflict || uploads.hasPendingUploads();
    for (const button of rootElement.querySelectorAll('[data-home-command="cancel"]')) button.disabled = !!settings.saving;
    const moduleIds = new Set(uploads.getPendingUploads().map(task => task.moduleId));
    for (const status of rootElement.querySelectorAll('[data-home-upload-status]')) status.textContent = moduleIds.has(status.dataset.homeUploadStatus) ? '正在上传…' : '';
    for (const input of rootElement.querySelectorAll('[data-home-upload]')) input.disabled = !!settings.saving || moduleIds.has(input.dataset.homeUpload);
  }

  function render() {
    if (destroyed) return;
    finishInline(false);
    const openModules = new Set([...rootElement.querySelectorAll('[data-home-settings][open]')].map(element => element.dataset.homeSettings));
    if (settings.openModuleId) openModules.add(settings.openModuleId);
    rootElement.innerHTML = renderHomePage(project, { ...settings, home, openModules });
    refreshStatus();
    settings.onRender?.();
  }

  function showError(error) {
    settings.error = error?.message || String(error || '操作未完成。');
    refreshStatus();
  }

  function edit(change, repaint = false) {
    try {
      home = applyHomeEdit(home, change);
      settings.error = '';
      settings.onChange?.(clone(home));
      if (repaint) render();
      else refreshStatus();
      return true;
    } catch (error) { showError(error); return false; }
  }

  function preview(id) {
    const element = [...rootElement.querySelectorAll('[data-home-module]')].find(element => element.dataset.homeModule === id);
    const item = findModule(id), target = element?.querySelector('.home-module-preview');
    if (item && target) {
      target.outerHTML = modulePreview(item, project, settings);
      settings.onRender?.();
    }
  }

  function invoke(callback, ...args) {
    try { Promise.resolve(callback?.(...args)).catch(showError); }
    catch (error) { showError(error); }
  }

  function select(id=''){
    if(settings.selectedModuleId===id&&settings.selectedModuleIds?.length<2)return;
    if (inline && inline.id !== id) finishInline();
    settings.selectedModuleId=id;
    settings.selectedModuleIds=id?[id]:[];
    settings.onSelect?.(id);
    const rail=rootElement.querySelector('.home-component-rail');
    if(!rail){render();return;}
    for(const module of rootElement.querySelectorAll('.home-module-grid > [data-home-module]')){
      if(module.dataset.homeModule===id)module.dataset.homeSelected='true';
      else delete module.dataset.homeSelected;
    }
    const palette=rail.querySelector('[data-component-palette]');
    rail.outerHTML=renderHomeRail(project,home,settings);
    if(palette)rootElement.querySelector('.home-component-rail [data-component-palette]')?.replaceWith(palette);
    else settings.onSelectionRender?.();
    refreshStatus();
  }

  function onClick(event) {
    if (inline?.field.contains(event.target)) {
      if (event.target.closest('a')) event.preventDefault();
      event.stopPropagation();
      return;
    }
    if(settings.withPalette&&isMutable()&&!event.target?.closest?.('a,button,input,textarea,select,summary,video,[data-component-interactive],[data-resize-handle]')){
      const selected=event.target?.closest?.('[data-home-module]'),id=selected?.dataset.homeModule||'';
      if((selected||event.target?.closest?.('.home-module-grid,.project-home'))&&!event.target?.closest?.('.home-component-rail')){select(id);event.stopPropagation();return;}
    }
    const target = event.target?.closest?.('[data-home-command],[data-home-lightbox],[data-home-expand-diagram]');
    if (!contained(target)) {
      const content = event.target?.closest?.('.home-content-block');
      // Page editor delegation must never select a home block. Leave actual
      // links and media controls to their existing navigation/player handlers.
      if (contained(content) && !event.target.closest('a,button,input,textarea,select,video')) event.stopPropagation();
      return;
    }
    event.preventDefault(); event.stopPropagation();
    if (target.disabled) return;
    if (target.hasAttribute('data-home-lightbox') || target.hasAttribute('data-home-expand-diagram')) {
      const blockId = target.dataset.homeLightbox || target.dataset.homeExpandDiagram;
      const block = home.modules.find(item => item.block?.id === blockId)?.block;
      if (block) invoke(target.hasAttribute('data-home-lightbox') ? settings.onLightbox : settings.onExpandDiagram, clone(block));
      return;
    }
    const command = target.dataset.homeCommand;
    if (command === 'overview') {select();return;}
    if (command === 'edit') { if (settings.canEdit) invoke(settings.onEdit); return; }
    if (command === 'reload') { if (!settings.saving) invoke(settings.onReload); return; }
    if (!isMutable()) return;
    if (command === 'save') {
      finishInline();
      if (!settings.conflict && !uploads.hasPendingUploads()) invoke(settings.onSave, clone(home));
      return;
    }
    if (command === 'edit-text') { startInlineEdit(owner(target)); return; }
    if (command === 'cancel') { invoke(settings.onCancel); return; }
    if (command === 'add') {
      const [type, blockType] = (rootElement.querySelector('[data-home-add-kind]')?.value || 'content:markdown').split(':');
      if (edit({ kind: 'add', type, blockType })) {
        settings.openModuleId = home.modules.at(-1).id;
        render();
        const item = [...rootElement.querySelectorAll('[data-home-module]')].find(element => element.dataset.homeModule === settings.openModuleId);
        item?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
        item?.querySelector('[data-home-block-field], [data-home-field="title"]')?.focus();
      }
      return;
    }
    const id = owner(target), index = home.modules.findIndex(item => item.id === id);
    if (index < 0) return;
    if (command === 'remove') {if(edit({ kind: 'remove', id })){if(settings.selectedModuleId===id){settings.selectedModuleId='';settings.selectedModuleIds=[];settings.onSelect?.('');}render();}}
    if (command === 'up' || command === 'down') edit({ kind: 'move', id, toIndex: index + (command === 'up' ? -1 : 1) }, true);
    if (command === 'reset-pages') edit({ kind: 'module', id, patch: { pageId: '', pageIds: [] } }, true);
  }

  function finishInline(repaint = true) {
    if (!inline) return;
    const {id, body, tools, cleanup} = inline;
    inline = undefined;
    cleanup?.();
    tools?.remove();
    if (!repaint || destroyed || !contained(body)) return;
    body.innerHTML = renderModuleBody(findModule(id), project, true);
    void hydrateMermaids(body);
  }

  function startInlineEdit(id, point) {
    const block = findModule(id)?.block;
    if (!isMutable() || !isInlineTextBlock(block, project)) return;
    if (inline?.id === id) { inline.field.focus({preventScroll:true}); return; }
    finishInline();
    if (settings.withPalette) select(id);
    const item = rootElement.querySelector(`[data-home-module="${id}"]`);
    const body = item?.querySelector('.home-module-body');
    if (!body) return;
    const doc = rootElement.ownerDocument;
    const markdown = block.type === 'markdown' || block.type === 'callout';
    const field = doc.createElement(markdown ? 'div' : 'textarea');
    field.className = 'inline-block-editor home-inline-text';
    field.dataset.homeBlockField = 'content';
    field.setAttribute('aria-label', typeInfo(block.type).name + '内容');
    field.spellcheck = false;
    const value = block.content || (block.type === 'diagram' ? project.documents.find(doc => doc.id === block.docId)?.source || '' : '');
    const content = body.querySelector('.home-content-block');
    let tools, cleanup;
    if (markdown) {
      // Keep the surrounding callout, including its tone and icon, untouched.
      field.classList.add('markdown-body');
      field.contentEditable = 'true';
      field.textContent = value;
      tools = doc.createElement('div');
      tools.dataset.inlineTools = '';
      tools.innerHTML = renderTextTools();
      const rail = rootElement.querySelector('.home-component-rail [data-home-owner]') || item.querySelector('.home-settings-fields');
      rail?.querySelector('[data-home-command="overview"]')?.after(tools);
      if (!tools.isConnected) rail?.prepend(tools);
      (content.querySelector('.markdown-body, .outline-empty') || content).replaceWith(field);
      cleanup = mountInlineText(field, {tools});
      field.addEventListener('compositionend', onInput);
    } else {
      field.value = value;
      field.maxLength = 100000;
      field.rows = 1;
      if (block.type !== 'heading') field.classList.add('code-input');
      (content.querySelector('.block-heading, .code-card pre') || content).replaceChildren(field);
      const resize = () => { field.style.height = 'auto'; field.style.height = field.scrollHeight + 'px'; };
      field.addEventListener('input', resize);
      resize();
    }
    inline = {id, field, body, tools, cleanup};
    field.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented) {
        event.stopPropagation();
        field.blur();
      }
    });
    function leave(event) {
      if (inline?.field !== field || field.contains(event.relatedTarget) || tools?.contains(event.relatedTarget)) return;
      finishInline();
    }
    field.addEventListener('focusout', leave);
    tools?.addEventListener('focusout', leave);
    field.focus({preventScroll:true});
    const caret = markdown && point && doc.caretPositionFromPoint?.(point.x, point.y);
    if (caret && field.contains(caret.offsetNode)) doc.getSelection().collapse(caret.offsetNode, caret.offset);
    else field.setSelectionRange(value.length, value.length);
  }

  function editComponent(id, point){
    if(!isMutable())return;
    const block=findModule(id)?.block;
    if(isInlineTextBlock(block,project)&&!block.docId)startInlineEdit(id, point);
    else{select(id);return settings.onEditComponent?.(id);}
  }

  function editHomeCaption(event) {
    if (!isMutable()) return false;
    return editInlineCaption(event, (field, caption) => {
      if (settings.withPalette) select(owner(caption));
      field.dataset.homeBlockField = 'caption';
    });
  }

  function onDoubleClick(event) {
    if (editHomeCaption(event)) return;
    const item=event.target?.closest?.('[data-home-module]');
    if(!isMutable()||event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey||!contained(item)||event.target.closest('button,a,input,textarea,select,summary,label,[contenteditable],[data-resize-handle]'))return;
    event.preventDefault();invoke(editComponent,item.dataset.homeModule, {x:event.clientX,y:event.clientY});
  }

  function onFocus(event) {
    if (settings.withPalette && isMutable() && event.target.classList.contains('home-heading-input')) select(owner(event.target));
  }

  function onKeyDown(event) {
    if (editHomeCaption(event)) return;
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (event.target.matches('.home-heading-input, .home-title-input') && ['Enter', 'Escape'].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      event.target.blur();
    } else if (event.key === 'Enter' && event.target.matches('[data-home-module][data-inline-home]')) {
      event.preventDefault();
      invoke(editComponent, owner(event.target));
    }
  }

  function onInput(event) {
    const target = event.target;
    if (!contained(target) || !isMutable()) return;
    if (event.isComposing && target === inline?.field && target.isContentEditable) return;
    if (target.hasAttribute('data-home-title')) {
      event.stopPropagation(); edit({ kind: 'title', value: target.value }); return;
    }
    if (target.tagName === 'SELECT' || target.type === 'checkbox' || target.type === 'file') return;
    const field = target.dataset.homeField || target.dataset.homeBlockField;
    if (!field) return;
    event.stopPropagation();
    const id=owner(target),isBlock=target.hasAttribute('data-home-block-field');
    if (!edit({kind:isBlock?'block':'module',id,patch:{[field]:target.value}})) return;
    if (isBlock && field === 'caption') {
      for (const mirror of rootElement.querySelectorAll('input[data-home-block-field="caption"]')) {
        if (mirror !== target && owner(mirror) === id) mirror.value = target.value;
      }
    }
    if (!isBlock && field === 'title') {
      for (const mirror of rootElement.querySelectorAll('[data-home-field="title"]')) {
        if (mirror !== target && owner(mirror) === id) mirror.value = target.value;
      }
    }
  }

  function onChange(event) {
    const target = event.target;
    if (!contained(target) || !isMutable()) return;
    const id = owner(target), item = findModule(id);
    if (target.hasAttribute('data-home-upload')) {
      event.stopPropagation();
      const file = target.files?.[0]; target.value = '';
      void uploads.upload(id, file, settings.onUpload); return;
    }
    if (target.hasAttribute('data-home-page-id') && item) {
      event.stopPropagation();
      const ids = [...(item.pageIds?.length ? item.pageIds : item.pageId ? [item.pageId] : [])];
      const pageId = target.dataset.homePageId;
      const pageIds = target.checked ? [...ids.filter(id => id !== pageId), pageId] : ids.filter(id => id !== pageId);
      if (!edit({ kind: 'module', id, patch: { pageId: '', pageIds } })) target.checked = !target.checked;
      preview(id); return;
    }
    const field = target.dataset.homeField || target.dataset.homeBlockField;
    if (!field || !item) return;
    event.stopPropagation();
    if (target.tagName === 'SELECT') edit({ kind: target.hasAttribute('data-home-block-field') ? 'block' : 'module', id, patch: { [field]: target.value } });
    if (field === 'span'||field === 'height'||field === 'docId') {render();return;}
    if (field === 'limit') target.value = String(findModule(id).limit);
    if (!target.matches('.inline-block-editor, .home-heading-input, .wiki-inline-caption')) preview(id);
  }

  function clearDrag() {
    dragId = '';
    for (const element of rootElement.querySelectorAll('.home-drop-before,.home-drop-after,.home-dragging')) element.classList.remove('home-drop-before', 'home-drop-after', 'home-dragging');
  }

  function onDragStart(event) {
    const handle = event.target?.closest?.('[data-home-drag]');
    if (settings.withPalette || !contained(handle) || !isMutable()) return;
    event.stopPropagation();
    dragId = handle.dataset.homeDrag;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/x-home-module', dragId);
    handle.closest('[data-home-module]')?.classList.add('home-dragging');
  }

  function onDragOver(event) {
    const target = event.target?.closest?.('[data-home-module]');
    if (!dragId || !contained(target) || !isMutable()) return;
    event.preventDefault(); event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    for (const element of rootElement.querySelectorAll('.home-drop-before,.home-drop-after')) element.classList.remove('home-drop-before', 'home-drop-after');
    if (target.dataset.homeModule !== dragId) {
      const rect = target.getBoundingClientRect();
      target.classList.add(event.clientY > rect.top + rect.height / 2 ? 'home-drop-after' : 'home-drop-before');
    }
  }

  function onDrop(event) {
    const target = event.target?.closest?.('[data-home-module]');
    if (!dragId || !contained(target) || !isMutable()) return;
    event.preventDefault(); event.stopPropagation();
    const id = dragId, targetId = target.dataset.homeModule;
    const rect = target.getBoundingClientRect(), after = event.clientY > rect.top + rect.height / 2;
    clearDrag();
    if (targetId === id) return;
    const others = home.modules.filter(item => item.id !== id);
    const toIndex = others.findIndex(item => item.id === targetId) + (after ? 1 : 0);
    edit({ kind: 'move', id, toIndex }, true);
  }

  for (const [name, listener] of Object.entries({ click: onClick, dblclick:onDoubleClick, focusin:onFocus, keydown:onKeyDown, input: onInput, change: onChange, dragstart: onDragStart, dragover: onDragOver, drop: onDrop, dragend: clearDrag })) {
    rootElement.addEventListener(name, listener); listeners.push([name, listener]);
  }
  const unsubscribeUploads = uploads.subscribe(event => {
    if (destroyed) return;
    if (event.home) home = clone(event.home);
    if (event.error) settings.error = event.error;
    else if (event.kind === 'started' || event.home) settings.error = '';
    if (event.home) render(); else refreshStatus();
  });
  refreshStatus();
  return {
    getHome: () => clone(home),
    select,editComponent,
    hasPendingUploads: () => uploads.hasPendingUploads(),
    getPendingUploads: () => uploads.getPendingUploads(),
    setStatus(status = {}) { Object.assign(settings, status); render(); },
    destroy() { destroyed = true; finishInline(false); unsubscribeUploads(); if (ownsUploads) uploads.cancel(); clearDrag(); for (const [name, listener] of listeners) rootElement.removeEventListener(name, listener); },
  };
}
