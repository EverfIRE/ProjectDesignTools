import { collectProjectResources, filterResources, RESOURCE_TYPES } from './core/resource-index.js';
import { CREATABLE_RESOURCE_TYPES } from './core/resource-references.js';
import {esc} from './core/escape-html.js';
import {boundsOf} from './board/board-geometry.js';
import {boardPalette, drawBoard} from './board/board-render.js';

import {renderedMediaURL} from './local-media.js';
import {mountContextMenu} from './context-menu.js';

export { collectProjectResources, filterResources } from './core/resource-index.js';

const types = new Map(RESOURCE_TYPES.map(type => [type.kind, type]));
const creatableKinds = new Set(CREATABLE_RESOURCE_TYPES.map(type => type.kind));
const controllers = new WeakMap();
const PAGE_SIZE = 40;
const paths = {
  markdown:'<path d="M5 3h9l5 5v13H5zM14 3v6h5M8 17v-5l4 4 4-4v5"/>',
  cube:'<path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10"/>',
 pdf:'<path d="M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h5"/>',
 image: '<rect x="2" y="3" width="20" height="18" rx="3"/><circle cx="8" cy="9" r="2"/><path d="m3 18 5-4 4 3 5-6 5 6"/>',
  video: '<rect x="2" y="4" width="20" height="16" rx="3"/><path d="m10 8 6 4-6 4z"/>',
  smartTable: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/>',
  visualBoard: '<rect x="2" y="3" width="20" height="15" rx="2"/><path d="M9 21h6M12 18v3M6 13l3-4 4 3 4-5"/>',
  spreadsheet: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
  graph: '<rect x="2" y="3" width="7" height="6" rx="1"/><rect x="15" y="15" width="7" height="6" rx="1"/><path d="M9 6h9v9M6 9v9h9"/>',
  plot: '<path d="M3 3v18h18M4 14c3-12 6 10 9-2s5-1 7-7"/>',
  webgl: '<path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  list: '<path d="M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  grouped: '<path d="M3 4h8M3 14h8M6 8h15M6 18h15M6 11h15M6 21h15"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  insert: '<path d="M12 4v16M4 12h16"/>',
  arrow: '<path d="M4 12h16m-7-7 7 7-7 7"/>',
  external: '<path d="M14 3h7v7m-1-6-9 9M10 5H3v16h16v-7"/>',
  import: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
};
const icon = (name, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.graph}</svg>`;
const pressed = value => value ? 'true' : 'false';
const disabled = value => value ? ' disabled' : '';
// Visual boards have dedicated pages. There is no ordinary document block for them.
const canEmbed = resource => resource.kind !== 'visualBoard';

function normalizeState(value = {}) {
  const category = value.category === 'table' ? 'spreadsheet' : value.category;
  return { query: String(value.query ?? '').slice(0, 256), category: types.has(category) ? category : 'all',
    sort: ['recent', 'name', 'type'].includes(value.sort) ? value.sort : 'recent',
    view: ['list', 'grid', 'grouped'].includes(value.view) ? value.view : 'grid',
    page: Number.isInteger(value.page) && value.page > 0 ? value.page : 1 };
}

function pageData(records, state, pageSize) {
  const matching = filterResources(records, state), limit = Math.max(1, Math.min(100, Math.floor(Number(pageSize)) || PAGE_SIZE));
  if (state.view === 'grouped') {
    const order = new Map(RESOURCE_TYPES.map((type, index) => [type.kind, index]));
    matching.sort((left, right) => (order.get(left.kind) ?? 4) - (order.get(right.kind) ?? 4));
  }
  const pages = Math.max(1, Math.ceil(matching.length / limit)), page = Math.min(state.page, pages), start = (page - 1) * limit;
  return { matching, items: matching.slice(start, start + limit), limit, page, pages, start, end: Math.min(start + limit, matching.length) };
}

const dateFormatter = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Shanghai' });
function dateText(date) {
  if (!date || !Number.isFinite(Date.parse(date))) return '';
  return dateFormatter.format(new Date(date));
}

function graphPreview(preview) {
  const nodes = preview.nodes || [];
  if (preview.mode !== 'graph' || !nodes.length) return `<code class="resource-library__source">${esc(preview.source || '未填写图表源码')}</code>`;
  const clamp = value => Math.max(-1e7, Math.min(1e7, value));
  const safeNodes = nodes.map(node => ({ ...node, x: clamp(node.x), y: clamp(node.y) }));
  const left = Math.min(...safeNodes.map(node => node.x)), top = Math.min(...safeNodes.map(node => node.y));
  const width = Math.max(...safeNodes.map(node => node.x + node.width)) - left, height = Math.max(...safeNodes.map(node => node.y + node.height)) - top;
  const scale = Math.min(280 / Math.max(1, width), 132 / Math.max(1, height));
  const offsetX = (320 - width * scale) / 2, offsetY = (172 - height * scale) / 2;
  const mapped = safeNodes.map(node => ({ ...node, x: offsetX + (node.x - left) * scale, y: offsetY + (node.y - top) * scale, width: node.width * scale, height: node.height * scale }));
  const byId = new Map(mapped.map(node => [node.id, node]));
  const edges = (preview.edges || []).map(edge => {
    const from = byId.get(edge.source), to = byId.get(edge.target);
    return from && to ? `<path d="M${from.x + from.width / 2} ${from.y + from.height / 2}L${to.x + to.width / 2} ${to.y + to.height / 2}"/>` : '';
  }).join('');
  return `<svg class="resource-library__graph" viewBox="0 0 320 172" aria-hidden="true"><g class="resource-library__edges">${edges}</g>${mapped.map(node => `<g><rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="${Math.min(7, node.height / 4)}"/>${node.width > 30 && node.height > 12 ? `<text x="${node.x + node.width / 2}" y="${node.y + node.height / 2}" dominant-baseline="middle" text-anchor="middle" font-size="${Math.min(12, node.height / 3)}">${esc(node.label.slice(0, Math.max(2, Math.floor(node.width / 11))))}</text>` : ''}</g>`).join('')}</svg>`;
}

function previewHTML(resource) {
  const preview = resource.preview || {};
  if (resource.kind === 'visualBoard') return preview.elements?.length
    ? `<canvas class="resource-library__board" data-resource-board="${esc(resource.id)}" width="560" height="320"></canvas>`
    : `<span class="resource-library__media-symbol">${icon('visualBoard', 36)}</span>`;
  if (['spreadsheet','smartTable'].includes(resource.kind)) return `<span class="resource-library__sheet"><span class="resource-library__sheet-name">${esc(preview.sheetName)}</span><span class="resource-library__sheet-grid"><span class="resource-library__cell resource-library__cell--head"></span>${(preview.columns || []).map(column => `<span class="resource-library__cell resource-library__cell--head">${esc(column)}</span>`).join('')}${(preview.rows || []).map((row, index) => `<span class="resource-library__cell resource-library__cell--head">${(preview.rowStart || 1) + index}</span>${row.map(cell => `<span class="resource-library__cell">${esc(cell)}</span>`).join('')}`).join('')}</span></span>`;
  if(resource.kind==='markdown')return '<span class="resource-library__document"><strong>'+esc(resource.title)+'</strong>'+esc(preview.source||'')+'</span>';
  if (resource.kind === 'image') return `<img class="resource-library__media" src="${esc(renderedMediaURL(preview.url))}" alt="" loading="lazy">`;
  if (resource.kind === 'model') return `<span class="resource-library__media-symbol">${icon('cube',37)}</span>`;
  if (resource.kind === 'pdf') return '<span class="resource-library__media-symbol">'+icon('pdf',37)+'</span>';
  if (resource.kind === 'video') return `<span class="resource-library__media-symbol">${icon('video',37)}</span>`;
  if (resource.kind === 'graph') return graphPreview(preview);
  if (resource.kind === 'plot') return `<span class="resource-library__formulas"><span class="resource-library__dimension">${esc(preview.mode || '2D')}</span>${(preview.expressions || []).map(expression => `<span class="resource-library__formula"><i style="background:${/^#[a-f\d]{6}$/i.test(expression.color) ? expression.color : '#648357'}"></i><code>${esc(expression.formula)}</code></span>`).join('') || '<span>尚未填写表达式</span>'}</span>`;
  return `<code class="resource-library__source">${esc(preview.source || '尚未填写代码')}</code>`;
}

function itemHTML(resource, options) {
  const kind = types.has(resource.kind) ? resource.kind : 'graph', type = types.get(kind), date = dateText(resource.updatedAt);
  const previewImage=kind==='image'&&options.onPreviewImage;
  const references = kind==='markdown' ? (resource.locations?.length?' · '+resource.locations.length+' 处页面引用':'') : resource.locations?.length > 1 ? ` · 另 ${resource.locations.length - 1} 处引用` : '';
  const canInsert = canEmbed(resource) && (typeof options.canInsert === 'function' ? options.canInsert(resource) : options.canInsert);
  const canDrag = canEmbed(resource) && !options.busy && (typeof options.canDrag === 'function' ? options.canDrag(resource) : options.canDrag);
  return `<li class="resource-library__item" data-resource-item="${esc(resource.id)}" data-kind="${kind}" draggable="${canDrag ? 'true' : 'false'}"${canDrag ? ' title="拖出资料窗口，放到当前页面"' : ''}>
    <button type="button" class="resource-library__open" data-resource-open="${esc(resource.id)}" aria-label="${esc(previewImage?'预览图片':options.openLabel || (options.openInNewTab ? '在新标签页打开' : '打开'))} ${esc(resource.title)}"${disabled(options.busy)}>
      <span class="resource-library__preview" aria-hidden="true">${previewHTML(resource)}</span>
      <span class="resource-library__kind-icon">${icon(kind, 21)}</span>
      <span class="resource-library__description"><strong class="resource-library__title">${esc(resource.title)}</strong><span class="resource-library__location" title="${esc(resource.location + references)}">${esc(resource.location)}${esc(references)}</span><span class="resource-library__summary">${esc(resource.summary)}</span></span>
      <span class="resource-library__open-icon">${icon(previewImage?'search':options.openInNewTab ? 'external' : 'arrow', 17)}</span>
    </button>
    <span class="resource-library__item-meta"><span class="resource-library__badge">${esc(type.label)}</span>${date ? `<time datetime="${esc(resource.updatedAt)}" title="来源更新：${esc(date)}">${esc(date)}</time>` : ''}</span>
    ${canInsert ? `<button type="button" class="resource-library__insert" data-resource-insert="${esc(resource.id)}" aria-label="插入 ${esc(resource.title)}"${disabled(options.busy)}>${icon('insert', 15)}<span>${kind==='markdown'?'引用页面':'插入'}</span></button>` : ''}
  </li>`;
}

function resultsHTML(records, state, data, options) {
  if (options.unavailable) return '<div class="resource-library__empty"><h3>项目数据尚未就绪</h3><p>请等待项目连接完成后重新打开资料。</p></div>';
  if (!data.items.length) return `<div class="resource-library__empty">${icon('search', 30)}<h3>${records.length ? '未找到匹配资料' : '暂无资料'}</h3>${records.length ? '<p>尝试更换关键词或分类。</p><button type="button" data-resource-action="clear">清除筛选</button>' : ''}</div>`;
  if (state.view === 'grouped') return RESOURCE_TYPES.map(type => {
    const items = data.items.filter(item => item.kind === type.kind);
    if (!items.length) return '';
    const total = data.matching.filter(item => item.kind === type.kind).length;
    return `<section class="resource-library__group" data-resource-group="${type.kind}"><h3>${icon(type.kind, 17)}${type.label}<span>${total}</span></h3><ul class="resource-library__items">${items.map(resource => itemHTML(resource, options)).join('')}</ul></section>`;
  }).join('');
  return `<ul class="resource-library__items">${data.items.map(resource => itemHTML(resource, options)).join('')}</ul>`;
}

const countText = data => data.matching.length ? `${data.start + 1}–${data.end} / ${data.matching.length} 项资料` : '0 项资料';
const paginationHTML = data => data.pages > 1 ? `<button type="button" data-resource-page="previous"${disabled(data.page === 1)}>上一页</button><span>第 ${data.page} / ${data.pages} 页</span><button type="button" data-resource-page="next"${disabled(data.page === data.pages)}>下一页</button>` : '';
function categoryCounts(records, query) {
  const matching = filterResources(records, { query }), counts = new Map([['all', matching.length]]);
  for (const type of RESOURCE_TYPES) counts.set(type.kind, 0);
  for (const record of matching) counts.set(record.kind, (counts.get(record.kind) || 0) + 1);
  return counts;
}

function managementHTML(options) {
  if (!options.canManage) return '';
  return `${typeof options.onCreate === 'function' ? `<details class="resource-library__create"><summary>${icon('insert', 16)}新建</summary><div class="resource-library__create-menu">${CREATABLE_RESOURCE_TYPES.map(type => `<button type="button" data-resource-create="${type.kind}"${disabled(options.busy)}>${icon(type.kind, 17)}<span>${esc(type.label)}</span></button>`).join('')}</div></details>` : ''}${typeof options.onImport === 'function' ? `<button type="button" class="resource-library__import" data-resource-action="import"${disabled(options.busy)}>${icon('import', 16)}<span>导入</span></button>` : ''}`;
}

/** Pure HTML render, suitable for static tests and mounting inside an existing dialog. */
export function renderResourceLibrary(records, options = {}) {
  records = Array.isArray(records) ? records : collectProjectResources(records);
  const state = normalizeState(options.state), data = pageData(records, state, options.pageSize), counts = categoryCounts(records, state.query);
  return `<section class="resource-library" data-resource-library data-view="${state.view}" aria-label="项目资料">
    ${options.showHeader === false ? '' : `<header class="resource-library__header"><div><h2>${esc(options.title||'资料')}</h2>${options.projectName ? `<p data-resource-project-name>${esc(options.projectName)}</p>` : '<p data-resource-project-name hidden></p>'}</div><div class="resource-library__header-actions"><div class="resource-library__management" data-resource-management>${managementHTML(options)}</div>${options.showClose ? `<button type="button" class="resource-library__close" data-resource-action="close" aria-label="关闭资料">${icon('close', 21)}</button>` : ''}</div></header>`}
    <div class="resource-library__toolbar"><label class="resource-library__search">${icon('search', 19)}<input type="search" data-resource-search aria-label="搜索资料" placeholder="搜索名称、来源页面或资料内容" maxlength="256" value="${esc(state.query)}" autocomplete="off"><button type="button" data-resource-action="clear-query" aria-label="清空搜索"${state.query ? '' : ' hidden'}>${icon('close', 16)}</button></label>
      <label class="resource-library__sort"><span>排序</span><select data-resource-sort aria-label="资料排序"><option value="recent"${state.sort === 'recent' ? ' selected' : ''}>最近更新</option><option value="name"${state.sort === 'name' ? ' selected' : ''}>名称</option><option value="type"${state.sort === 'type' ? ' selected' : ''}>类型</option></select></label>
      <div class="resource-library__views" role="group" aria-label="显示方式">${[['list', '列表'], ['grid', '网格'], ['grouped', '分类']].map(([view, label]) => `<button type="button" data-resource-view="${view}" aria-label="${label}视图" aria-pressed="${pressed(state.view === view)}" title="${label}视图">${icon(view, 17)}<span>${label}</span></button>`).join('')}</div>
    </div>
    ${options.filterRecord?'':`<div class="resource-library__filters" role="group" aria-label="资料类型">${[{ kind: 'all', label: '全部' }, ...RESOURCE_TYPES].map(type => `<button type="button" data-resource-category="${type.kind}" aria-pressed="${pressed(state.category === type.kind)}"${type.kind !== 'all' && type.kind !== state.category && !counts.get(type.kind) ? ' hidden' : ''}>${type.kind === 'all' ? '' : icon(type.kind, 15)}<span>${type.label}</span><span class="resource-library__category-count" data-resource-category-count="${type.kind}">${counts.get(type.kind) || 0}</span></button>`).join('')}</div>`}
    <div class="resource-library__result-bar"><span data-resource-count role="status" aria-live="polite">${options.unavailable ? '项目数据不可用' : countText(data)}</span><span data-resource-status role="status" aria-live="polite" hidden></span></div>
    <div class="resource-library__results" data-resource-results${options.isContextCurrent?' tabindex="0" role="region" aria-label="资料列表"':''}>${resultsHTML(records, state, data, options)}</div>
    <nav class="resource-library__pagination" data-resource-pagination aria-label="资料分页"${data.pages > 1 ? '' : ' hidden'}>${paginationHTML(data)}</nav>
  </section>`;
}

/** Keeps browsing local. The caller owns navigation, editing permissions, persistence and dialog lifetime. */
export function mountResourceLibrary(container, options = {}) {
  if (!container?.addEventListener) throw new TypeError('资料列表需要有效的容器。');
  controllers.get(container)?.destroy();
  const getProject = typeof options.getProject === 'function' ? options.getProject : () => options.project;
  let project, records = [], state = normalizeState(options.initialState || options.state), busy = false, destroyed = false, timer = null, message = '', failure = false, unavailable = false, dragging = false, suppressClickUntil = 0;
  const canInsert = resource => canEmbed(resource) && typeof options.onInsert === 'function' && (typeof options.getCanInsert !== 'function' || options.getCanInsert(resource) === true);
  const canRemove = resource => resource?.kind!=='markdown' && typeof options.onRemove === 'function' && canManage() && !!resource;
  const canDrag = resource => canEmbed(resource) && typeof options.onDragStart === 'function' && (typeof options.getCanDrag !== 'function' || options.getCanDrag(resource) === true);
  const canManage = () => [options.onCreate, options.onImport, options.onRemove].some(action => typeof action === 'function') && (typeof options.getCanManage !== 'function' || options.getCanManage() === true);
  const newTab = () => typeof options.openInNewTab === 'function' ? !!options.openInNewTab() : !!options.openInNewTab;
  const query = selector => container.querySelector(selector);
  const settings = () => ({ ...options, state, canInsert, canDrag, canManage: canManage(), busy, unavailable, openInNewTab: newTab() });
  function readProject() {
    project = getProject();
    if (!project || typeof project !== 'object') throw new Error('项目数据尚未就绪，请等待连接完成后重新打开资料。');
    records = collectProjectResources(project);
    if(options.filterRecord)records=records.filter(options.filterRecord);
    unavailable = false;
  }
  function report(value, isError = false) {
    message = value; failure = isError;
    const status = query('[data-resource-status]');
    if (status) { status.textContent = value; status.hidden = !value; status.setAttribute('role', isError ? 'alert' : 'status'); status.classList.toggle('is-error', isError); }
  }
  function paintBoards() {
    if (state.view !== 'grid') return;
    const palette = boardPalette(container.ownerDocument?.documentElement);
    for (const canvas of container.querySelectorAll('[data-resource-board]')) {
      const elements = records.find(record => record.id === canvas.dataset.resourceBoard)?.preview.elements;
      const bounds = elements && boundsOf(elements);
      if (!bounds) continue;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      const zoom = Math.min(2, (canvas.width - 64) / bounds.w, (canvas.height - 56) / bounds.h);
      ctx.resetTransform();
      ctx.clearRect(0,0,canvas.width,canvas.height);
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.scale(zoom, zoom);
      ctx.translate(-bounds.x - bounds.w / 2, -bounds.y - bounds.h / 2);
      drawBoard(ctx, elements, zoom, {palette});
    }
  }
  function paint({ resetScroll = false } = {}) {
    if (destroyed || dragging) return;
    const data = pageData(records, state, options.pageSize); state.page = data.page;
    const root = query('[data-resource-library]'); root?.setAttribute('data-view', state.view);
    const input = query('[data-resource-search]'); if (input && input.value !== state.query) input.value = state.query;
    const clear = query('[data-resource-action="clear-query"]'); if (clear) clear.hidden = !state.query;
    const sort = query('[data-resource-sort]'); if (sort) sort.value = state.sort;
    for (const button of container.querySelectorAll('[data-resource-view]')) button.setAttribute('aria-pressed', pressed(button.dataset.resourceView === state.view));
    const counts = categoryCounts(records, state.query);
    for (const button of container.querySelectorAll('[data-resource-category]')) {
      const kind = button.dataset.resourceCategory;
      button.setAttribute('aria-pressed', pressed(kind === state.category));
      button.hidden = kind !== 'all' && kind !== state.category && !counts.get(kind);
    }
    for (const count of container.querySelectorAll('[data-resource-category-count]')) count.textContent = String(counts.get(count.dataset.resourceCategoryCount) || 0);
    const resultCount = query('[data-resource-count]'); if (resultCount) resultCount.textContent = unavailable ? '项目数据不可用' : countText(data);
    const results = query('[data-resource-results]'); if (results) { results.innerHTML = resultsHTML(records, state, data, settings()); if (resetScroll) results.scrollTop = 0; options.onResults?.(); }
    paintBoards();
    const pagination = query('[data-resource-pagination]'); if (pagination) { pagination.innerHTML = paginationHTML(data); pagination.hidden = data.pages <= 1; }
    const name = query('[data-resource-project-name]'); if (name) { name.textContent = String(project?.name || ''); name.hidden = !project?.name; }
    const management = query('[data-resource-management]'); if (management) management.innerHTML = managementHTML(settings());
    report(message, failure);
  }
  function update() {
    if (destroyed || dragging) return;
    try { const recovering = unavailable; readProject(); if (recovering) report(''); paint(); }
    catch (error) { project = null; records = []; unavailable = true; report(`资料读取失败：${error.message || '请重新打开资料列表。'}`, true); paint(); }
  }
  async function act(action, id, details=false) {
    if (busy || destroyed || dragging) return;
    const verb = {insert: '插入', open: '打开', remove: '删除'}[action];
    const previouslyListed = records.find(record => record.id === id);
    if (!previouslyListed) return;
    try {
      const currentProject = getProject();
      if (String(currentProject?.id || '') !== previouslyListed.projectId) throw new Error('工作空间已切换，请重新选择资料。');
      const resource = collectProjectResources(currentProject,{targetId:id}).find(record => !options.filterRecord || options.filterRecord(record));
      if (!resource) { update(); throw new Error('此资料已被删除或移入回收站，请重新选择资料。'); }
      if(action==='open'&&!details&&resource.kind==='image'&&options.onPreviewImage){
        options.onPreviewImage(resource,()=>act('open',id,true));
        return;
      }
      const callback = {insert: options.onInsert, open: options.onOpen, remove: options.onRemove}[action];
      if (typeof callback !== 'function') throw new Error('此操作暂不可用，请重新打开资料。');
      if (action === 'insert' && !canEmbed(resource)) throw new Error('请在新建白板页面时引用已有白板。');
      if (action === 'insert' && !canInsert(resource)) throw new Error('当前页面不能插入资料，请检查编辑权限或重新进入编辑。');
      if (action === 'remove' && !canRemove(resource)) throw new Error('当前无法删除这项资料。');
      busy = true; report(action === 'remove' ? '' : `正在${verb}…`); paint();
      const result = await callback(resource, { newTab: newTab() });
      if (!destroyed) {
        report(action === 'insert' ? '已插入资料。' : action === 'remove' && result?.status === 'saved' ? '资料已删除。' :
          action === 'remove' && result?.status === 'pending' ? '删除已提交，正在等待保存确认。' : '');
        if (action === 'remove') update();
      }
    } catch (error) {
      if (!destroyed) report(`${verb}失败：${error.message || '请重试。'}`, true);
    } finally {
      const repaint=busy;
      busy = false;
      if (repaint&&!destroyed) {
        paint();
        if (action === 'remove' && options.isContextCurrent?.() && !container.contains(container.ownerDocument.activeElement)) {
          const card = [...container.querySelectorAll('[data-resource-open]')].find(button => button.dataset.resourceOpen === id);
          (card || query('[data-resource-results]'))?.focus({preventScroll:true});
        }
      }
    }
  }
  async function manage(action, kind) {
    if (busy || destroyed || dragging) return;
    const verb = action === 'create' ? '新建' : '导入';
    try {
      if (!canManage()) throw new Error('需要编辑权限才能新建或导入资料。');
      if (String(getProject()?.id || '') !== String(project?.id || '')) throw new Error('工作空间已切换，请重新打开资料。');
      const callback = action === 'create' ? options.onCreate : options.onImport;
      if (typeof callback !== 'function' || action === 'create' && !creatableKinds.has(kind)) throw new Error('此操作暂不可用，请重新打开资料。');
      busy = true; report(`正在${verb}…`); paint();
      // Invoke before the first await so an editor can hand off to a new tab.
      const result = action === 'create' ? callback(kind, {newTab: newTab()}) : callback({newTab: newTab()});
      if (await result === false) throw new Error('操作未完成，请重试。');
      if (!destroyed) { report(''); update(); }
    } catch (error) { if (!destroyed) report(`${verb}失败：${error.message || '请重试。'}`, true); }
    finally { busy = false; if (!destroyed) paint(); }
  }
  function finishDrag() {
    if (!dragging) return;
    dragging = false; suppressClickUntil = Date.now() + 250;
    if (!destroyed) update();
  }
  const onDragStart = event => {
    const item = event.target?.closest?.('[data-resource-item]');
    if (!item || !container.contains(item)) return;
    event.stopPropagation();
    try {
      if (busy || destroyed || dragging) throw new Error('请先完成当前操作，再拖入资料。');
      const listed = records.find(record => record.id === item.dataset.resourceItem), currentProject = getProject();
      if (!listed || String(currentProject?.id || '') !== listed.projectId) throw new Error('资料或工作空间已改变，请重新选择资料。');
      const [resource] = collectProjectResources(currentProject,{targetId:listed.id});
      if (!resource) throw new Error('此资料已被删除或移入回收站，请重新选择资料。');
      if (!canEmbed(resource)) throw new Error('请在新建白板页面时引用已有白板。');
      if (!canDrag(resource)) throw new Error('请在有编辑权限的页面中拖入资料。');
      if (options.onDragStart(resource, event) === false) { event.preventDefault(); return; }
      dragging = true;
    } catch (error) { event.preventDefault(); report(`无法拖入资料：${error.message || '请重试。'}`, true); }
  };
  const onDragEnd = () => { options.onDragEnd?.(); finishDrag(); };
  function changeState(patch, resetPage = true) {
    if (timer !== null) { clearTimeout(timer); timer = null; }
    state = normalizeState({ ...state, ...patch, ...(resetPage ? { page: 1 } : {}) });
    if (!unavailable) report(''); paint({ resetScroll: true });
  }
  const onInput = event => {
    if (!event.target?.matches?.('[data-resource-search]') || event.isComposing) return;
    event.stopPropagation(); state.query = event.target.value.slice(0, 256); state.page = 1;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; if (!unavailable) report(''); paint({ resetScroll: true }); }, 100);
  };
  const onChange = event => {
    if (event.target?.matches?.('[data-resource-sort]')) { event.stopPropagation(); changeState({ sort: event.target.value }); }
  };
  const onClick = event => {
    const button = event.target?.closest?.('button');
    if (!button || !container.contains(button) || button.disabled) return;
    const data = button.dataset;
    if (!Object.keys(data).some(key => key.startsWith('resource'))) return;
    event.preventDefault(); event.stopPropagation();
    if (dragging || Date.now() < suppressClickUntil) return;
    if (data.resourceCreate) { void manage('create', data.resourceCreate); return; }
    if (data.resourceAction === 'import') { void manage('import'); return; }
    if (data.resourceOpen) { void act('open', data.resourceOpen); return; }
    if (data.resourceInsert) { void act('insert', data.resourceInsert); return; }
    if (data.resourceCategory) { changeState({ category: data.resourceCategory }); return; }
    if (data.resourceView) { changeState({ view: data.resourceView }); return; }
    if (data.resourcePage) {
      const page = state.page + (data.resourcePage === 'next' ? 1 : -1); changeState({ page: Math.max(1, page) }, false);
      query('[data-resource-open]')?.focus(); return;
    }
    if (data.resourceAction === 'clear' || data.resourceAction === 'clear-query') {
      changeState({ query: '', ...(data.resourceAction === 'clear' ? { category: 'all' } : {}) }); query('[data-resource-search]')?.focus();
    } else if (data.resourceAction === 'close') {
      Promise.resolve().then(() => options.onClose?.()).catch(error => { if (!destroyed) report(`关闭失败：${error.message || '请重试。'}`, true); });
    }
  };
  const onKeydown = event => {
    if (!event.isComposing && event.key === 'Escape' && event.target?.matches?.('[data-resource-search]') && state.query) {
      event.preventDefault(); event.stopPropagation(); changeState({ query: '' });
    }
  };
  try { readProject(); } catch (error) { project = null; records = []; unavailable = true; message = `资料读取失败：${error.message || '请重新打开资料列表。'}`; failure = true; }
  container.innerHTML = renderResourceLibrary(records, { ...settings(), projectName: project?.name, showClose: !!options.onClose });
  container.ownerDocument?.addEventListener?.('wenshu:themechange', paintBoards);
  paintBoards();
  const contextMenu = options.isContextCurrent && mountContextMenu({
    root: container,
    onError: error => report(error.message, true),
    resolveContext(target) {
      if (!target.closest('[data-resource-library]') || busy || dragging || unavailable) return null;
      const id = target.closest('[data-resource-item]')?.dataset.resourceItem;
      const record = id && records.find(item => item.id === id);
      const items = [];
      if (record) {
        items.push({id:'open-resource', label:record.kind==='image'&&options.onPreviewImage?'预览图片':newTab() ? '在新标签页打开' : '打开资料', run:() => act('open', id)});
        if (canInsert(record)) items.push({id:'insert-resource', label:'插入当前页面', run:() => act('insert', id)});
      }
      if (canManage()) {
        if (items.length) items.push('divider');
        if (typeof options.onCreate === 'function') {
          for (const {kind, label} of CREATABLE_RESOURCE_TYPES) {
            items.push({id:`new-${kind}`, label:`新建${label}…`, enabled:canManage, run:() => manage('create', kind)});
          }
        }
        if (typeof options.onImport === 'function') items.push({id:'import-resource', label:'导入资料…', enabled:canManage, run:() => manage('import')});
        if (record && canRemove(record)) items.push('divider', {id:'delete-resource', label:'删除资料…', danger:true, enabled:() => canRemove(record), run:() => act('remove', id)});
      }
      return {label:'资料操作', source:{projectId:project?.id, id}, items, isCurrent:source =>
        !destroyed && !busy && !dragging && options.isContextCurrent() && source.projectId === getProject()?.id &&
        (!source.id || records.some(item => item.id === source.id))};
    },
  });
  const handlers = [['input', onInput], ['compositionend', onInput], ['change', onChange], ['click', onClick], ['keydown', onKeydown], ['dragstart', onDragStart], ['dragend', onDragEnd]];
  for (const [name, handler] of handlers) container.addEventListener(name, handler);
  report(message, failure);
  const controller = {
    update,
    finishDrag,
    closeContextMenu() { contextMenu?.close(); },
    focusSearch() { const input = query('[data-resource-search]'); input?.focus(); input?.select?.(); },
    getState: () => ({ ...state }),
    destroy() {
      if (destroyed) return; destroyed = true;
      container.ownerDocument?.removeEventListener?.('wenshu:themechange', paintBoards);
      if (timer !== null) clearTimeout(timer);
      if (dragging) onDragEnd();
      contextMenu?.destroy();
      for (const [name, handler] of handlers) container.removeEventListener(name, handler);
      if (controllers.get(container) === controller) controllers.delete(container);
    },
  };
  controllers.set(container, controller);
  return controller;
}
