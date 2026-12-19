import { esc } from './core/escape-html.js';
import { arrangeFlow, flowCanvas, FLOW_CARD, moveFlowTask, flowBinding, flowDirection, flowLayout, flowLinkOperations, newFlowField } from './core/smart-document-flow.js';
import { formatSmartValue } from './core/smart-document-query.js';
import { withResourcePayload } from './core/resource-references.js';
import { cubicPath } from './edge-geometry.js';
import { icon } from './icons.js';
import { captureResourceSession, matchesResourceSession } from './resource-actions.js';

const { width, height, stepX, margin } = FLOW_CARD;
const button = (key, label, title = label) =>
  `<button type="button" ${key} title="${esc(title)}" aria-label="${esc(title)}">${esc(label)}</button>`;

function route(a, b, edge) {
  const start = { x: a.x + width + 10, y: a.y + height / 2 }, end = { x: b.x - 15, y: b.y + height / 2 };
  let d;
  if (end.x > start.x + 12 && b.x - a.x < stepX * 2) {
    const x = (start.x + end.x) / 2;
    d = cubicPath(start, { x, y: start.y }, { x, y: end.y }, end);
  } else {
    // Keep backward connections and cycles outside both cards, including
    // during a drag. Route a skipped rank above its intermediate nodes.
    const y = b.x - a.x >= stepX * 2 ? 15 : Math.abs(a.y - b.y) >= height + 24
      ? (start.y + end.y) / 2 : Math.min(a.y, b.y) - 16;
    d = `M${start.x} ${start.y} h16 V${y} H${end.x - 12} V${end.y} H${end.x}`;
  }
  const arrow = `M${end.x - 6} ${end.y - 5} l7 5 -7 5`;
  if (edge) {
    for (const path of edge.children) path.setAttribute('d', path === edge.lastElementChild ? arrow : d);
    return;
  }
  return `<path d="${d}"/><path class="sd-flow-current" d="${d}"/><path class="sd-flow-hit" d="${d}"/><path d="${arrow}"/>`;
}

export function renderTaskFlow(projection, { editable, options }, choiceTags) {
  const { records, fields, table } = projection;
  const layout = flowLayout(projection);
  const { field, direction, edges, cycle } = layout;
  const canvas = flowCanvas(layout, options);
  const origin = id => ({ x:canvas.points.get(id).x - canvas.left, y:canvas.points.get(id).y - canvas.top });
  const title = table.fields.find(f => f.id === options.titleFieldId) ?? fields[0] ?? table.fields[0];
  const status = fields.find(f => /状态|阶段|status/i.test(f.title)) ?? fields.find(f => f.type === 'select');
  const detail = fields.find(f => f.type === 'contact') ?? fields.find(f => f.type === 'date' && /结束|截止|到期/.test(f.title)) ?? fields.find(f => f.type === 'date');
  const names = new Map(records.map((r, i) => [r.id, formatSmartValue(title, r.values[title.id]) || '任务 ' + (i + 1)]));
  const embeds = new Map();
  for (const entry of options.flowEmbeds ?? []) embeds.set(entry.recordId, (embeds.get(entry.recordId) ?? 0) + 1);
  const tools = editable ? `<select data-flow-field aria-label="依赖字段">
    ${!field ? '<option value="" disabled selected>首次连线时新建前置任务</option>' : ''}
    ${layout.fields.map(f => `<option value="${f.id}" ${f === field ? 'selected' : ''}>${esc(f.title)}</option>`).join('')}
    <option value="+">＋ 新建前置任务字段</option></select>
    ${field ? `<select data-flow-direction aria-label="关联任务的方向"><option value="predecessors">指向前置任务</option><option value="successors" ${direction === 'successors' ? 'selected' : ''}>指向后置任务</option></select>` : ''}`
    : `<span>${esc(field?.title || '任务流程')}</span>`;
  const links = edges.map(({ source, target }) =>
    `<g class="sd-flow-edge" data-from="${source}" data-to="${target}" ${editable ? 'role="button" tabindex="0"' : ''} aria-label="${esc(names.get(source))} → ${esc(names.get(target))}">${route(origin(source), origin(target))}</g>`).join('');
  const cards = records.map(record => {
    const { id, values } = record, { x, y } = origin(id), count = embeds.get(id) ?? 0;
    const label = status && status !== title && formatSmartValue(status, values[status.id]);
    const sub = detail && detail !== title && detail !== status && formatSmartValue(detail, values[detail.id]);
    const tag = !label ? '' : status.type === 'select' && choiceTags ? choiceTags(status, values[status.id])
      : `<span class="sd-tag sd-option-0" title="${esc(label)}">${esc(label)}</span>`;
    return `<article class="sd-flow-card${cycle.has(id) ? ' is-cycle' : ''}" style="left:${x}px;top:${y}px;width:${width}px;height:${height}px" data-task="${id}">
      ${editable ? `<button type="button" data-flow-move data-write aria-label="移动任务 ${esc(names.get(id))}" title="拖动卡片，或用方向键移动任务">${icon('grip', 16)}</button>` : ''}
      ${editable ? button('data-flow-in', '●', '设为后续任务') : ''}
      ${button(`data-action="record-detail" data-record-id="${id}"`, names.get(id))}
      <div>${tag}${sub ? `<small title="${esc(detail.title + ' · ' + sub)}">${esc(sub)}</small>` : ''}</div>
      ${count || editable ? button('data-flow-components', count ? '组件 · ' + count : '＋ 嵌入组件') : ''}
      ${editable ? button('data-flow-out', '＋', '拖至后续任务，或点击后选择任务') : ''}
    </article>`;
  }).join('');
  return `<div class="sd-flow" data-component-interactive>
    <div class="sd-flow-tools">
      <div class="sd-flow-fields">${tools}</div><span>${records.length} 项任务 · ${edges.length} 条依赖</span>
      <div class="sd-flow-controls" role="group" aria-label="画布控制">
        ${editable && records.length ? `<button type="button" data-flow-arrange data-write title="${edges.length ? '按依赖关系重新排列已连接的任务' : '整齐排列当前任务'}">${icon('layout', 16)}一键排版</button>` : ''}
        ${edges.length ? `<button type="button" data-flow-motion aria-label="连线流动" aria-pressed="false">${icon('edge', 16)}流动</button>` : ''}
        ${button('data-scale="-1"', '−', '缩小')}${button('data-scale="0"', '100%', '恢复缩放')}${button('data-scale="1"', '＋', '放大')}
        <button type="button" data-scale="fit" aria-label="适应画布" title="适应画布并居中">${icon('fit', 16)}适应</button>
      </div>
    </div>
    <div class="sd-flow-scroll" tabindex="0" role="region" aria-label="任务流程图画布" aria-description="拖动空白处或用方向键平移，按住 Shift 滚动可左右移动">
      <div class="sd-flow-space"><div class="sd-flow-plane" data-left="${canvas.left}" data-top="${canvas.top}" style="width:${canvas.width}px;height:${canvas.height}px">
      <svg width="100%" height="100%">${links}<path class="sd-flow-ghost"/></svg>${cards}
      ${!records.length ? '<p>暂无可显示的任务</p>' : ''}
    </div></div></div>
    <div class="sd-flow-message" role="status"><span></span>${editable ? button('data-unlink hidden', '解除依赖') + button('data-cancel-link hidden', '取消') : ''}</div>
  </div>`;
}

const kinds = { image: '图片', video: '视频', model: '模型标注', webgl: '渲染预览' };
const keyOf = ref => JSON.stringify([ref.resourceId, ref.pageId, ref.homeModuleId, ref.blockId]);

// Keep only locations in the document. Always resolve against the active project.
export function flowSources(project) {
  const result = new Map();
  function add(ref, block, pageTitle) {
    if (!block || !Object.hasOwn(kinds, block.type) || block.unconfigured) return;
    const name = [pageTitle, block.caption || block.alt || block.title].filter(Boolean).join(' / ');
    const pending = block.modelNotes?.filter(note => !note.done).length;
    const label = kinds[block.type] + ' · ' + name + (pending ? ' · ' + pending + ' 条待处理' : '');
    result.set(keyOf(ref), { ref, label, block });
  }
  for (const item of project?.resources ?? []) if (item.type === 'webgl' && !item.archived)
    add({ resourceId: item.id }, withResourcePayload({ type: 'webgl', id: item.id }, item), item.name || item.title);
  for (const page of project?.pages ?? []) if (!page.archived) for (const block of page.blocks ?? [])
    if (!block.resourceId) add({ pageId: page.id, blockId: block.id }, block, page.title);
  for (const item of project?.home?.modules ?? []) if (item.block && !item.block.resourceId)
    add({ homeModuleId: item.id, blockId: item.block.id }, item.block, item.title || '项目首页');
  return result;
}

function showComponents(root, session, recordId, options, edit, onClose) {
  const doc = root.ownerDocument, dialog = doc.createElement('dialog');
  root.dataset.previewOpen = '';
  const origin = session && captureResourceSession(session);
  const current = () => session && !session.blocked && matchesResourceSession(session, origin);
  const sources = flowSources(current() && session.project);
  const all = options.flowEmbeds ?? [], entries = all.filter(item => item.recordId === recordId);
  const used = new Set(entries.map(keyOf));
  const choices = [...sources.values()].filter(item => !used.has(keyOf(item.ref)));
  const title = root.querySelector(`[data-task="${recordId}"] [data-action]`).textContent;
  dialog.className = 'sd-flow-dialog';
  dialog.setAttribute('aria-label', '任务组件');
  dialog.innerHTML = `<header><strong>${esc(title)} · 任务组件</strong>${button('data-dismiss', '关闭')}</header>
    ${edit && choices.length ? `<form><select aria-label="工程组件" required><option value="">选择工程中的组件</option>${choices.map((item, i) => `<option value="${i}">${esc(item.label)}</option>`).join('')}</select><button type="submit">嵌入</button></form>` : ''}
    ${entries.length ? `<nav>${entries.map((ref, index) => button('data-preview="' + index + '"', sources.get(keyOf(ref))?.label || '源组件不可用')).join('')}${edit ? button('data-detach', '解除嵌入') : ''}</nav>` : ''}
    <div class="sd-flow-preview">${!entries.length && !choices.length ? '暂无可嵌入的组件。可从项目页面添加模型、图片或视频，或在项目资料中新建渲染预览。' : ''}</div>`;
  (doc.fullscreenElement ?? doc.body).append(dialog);
  const host = dialog.querySelector('.sd-flow-preview');
  let release, active = 0, version = 0;
  const close = () => {
    if (!dialog.isConnected) return;
    version++;
    release?.();
    dialog.close();
    dialog.remove();
    delete root.dataset.previewOpen;
    onClose();
  };
  const preview = async index => {
    active = index;
    const revision = ++version;
    const item = sources.get(keyOf(entries[index]));
    release?.();
    release = undefined;
    for (const tab of dialog.querySelectorAll('[data-preview]')) tab.setAttribute('aria-pressed', String(Number(tab.dataset.preview) === index));
    host.textContent = '正在加载…';
    try {
      if (!item || !current()) throw Error('源组件已移除、归档或暂时无法访问。');
      const { renderBlock, mountInteractiveBlocks } = await import('./wiki-content.js');
      if (revision !== version || !dialog.isConnected || !current()) return;
      const { ref, block } = item;
      const context = { ...ref, session, blockId: block.id };
      const readLocal = async (method, ...args) => {
        if (!current()) throw Error('工程会话已改变');
        const result = await session.localRepository[method](origin.localId, ...args);
        if (!current()) throw Error('工程会话已改变');
        return result;
      };
      const getAssetSession = () => current() ? {
        projectId: origin.projectId, sessionToken: origin.shared ? session.room?.token : undefined,
        ...(!origin.shared && origin.localId && {
          listAssets: () => readLocal('listAssetMetadata'),
          readAsset: id => readLocal('readAssetBlob', id).catch(error => {
            if (error.code === 'LOCAL_ASSET_MISSING') return null;
            throw error;
          }),
        }),
      } : null;
      host.dataset.block = block.id;
      host.innerHTML = renderBlock(block, session.project).html;
      release = mountInteractiveBlocks(host, { getAssetSession, spreadsheetContext: () => context });
    } catch (error) {
      if (revision === version) host.textContent = error.message;
    }
  };
  dialog.querySelector('[data-dismiss]').onclick = close;
  dialog.addEventListener('cancel', event => {
    if (event.target === dialog) { event.preventDefault(); close(); }
  });
  for (const tab of dialog.querySelectorAll('[data-preview]')) tab.onclick = () => preview(Number(tab.dataset.preview));
  dialog.querySelector('form')?.addEventListener('submit', event => {
    event.preventDefault();
    const item = choices[dialog.querySelector('select').value];
    if (item && current()) edit({ flowEmbeds: [...all, { recordId, ...item.ref }] }, recordId);
  });
  const detach = dialog.querySelector('[data-detach]');
  if (detach) detach.onclick = () => edit({ flowEmbeds: all.filter(item => item !== entries[active]) });
  dialog.showModal();
  if (entries.length) void preview(entries.length - 1);
  return close;
}

// Keep native scrolling (including touch, keyboard and trackpad inertia). The
// extra space lets even a single task move to either side of the viewport.
function bindViewport(root, viewport, signal) {
  const scroll = root.querySelector('.sd-flow-scroll'), space = scroll.querySelector('.sd-flow-space');
  const plane = space.querySelector('.sd-flow-plane'), meter = root.querySelector('[data-scale="0"]');
  // The plane is cropped to the occupied bounds. Remember the viewport in
  // document coordinates so dragging past the left/top edge never shifts peers.
  const leftEdge = Number(plane.dataset.left), topEdge = Number(plane.dataset.top);
  const motion = root.querySelector('[data-flow-motion]');
  let scale = viewport.scale ?? 1, insetX = 0, insetY = 0, pan, moved;
  let clientWidth = 0, clientHeight = 0;
  const center = () => ({
    x: leftEdge + (scroll.scrollLeft - insetX + clientWidth / 2) / scale,
    y: topEdge + (scroll.scrollTop - insetY + clientHeight / 2) / scale,
  });
  function size(value, point, x, y) {
    clientWidth = scroll.clientWidth;
    clientHeight = scroll.clientHeight;
    if (!clientWidth || !clientHeight) return;
    const w = plane.offsetWidth, h = plane.offsetHeight;
    const fit = Math.min(1, clientWidth / w, clientHeight / h);
    scale = value === 'fit' ? fit : Math.min(2, Math.max(Math.min(.2, fit), value));
    insetX = Math.max(0, clientWidth - (width / 2 + margin) * scale);
    insetY = Math.max(0, clientHeight - (height / 2 + margin) * scale);
    space.style.width = (w * scale + insetX * 2) + 'px';
    space.style.height = (h * scale + insetY * 2) + 'px';
    plane.style.transform = `translate(${insetX}px,${insetY}px) scale(${scale})`;
    meter.textContent = scale < .01 ? '<1%' : Math.round(scale * 100) + '%';
    // Initially center short flows and open larger ones at their first task.
    const left = point ? (point.x - leftEdge) * scale - (x ?? clientWidth / 2) : Math.min(0, (w * scale - clientWidth) / 2);
    const top = point ? (point.y - topEdge) * scale - (y ?? clientHeight / 2) : Math.min(0, (h * scale - clientHeight) / 2);
    scroll.scrollTo(insetX + left, insetY + top);
  }
  if (viewport.arrange) { delete viewport.arrange; size('fit'); }
  else size(scale, viewport.center);
  const resize = new ResizeObserver(() => {
    if (clientWidth !== scroll.clientWidth || clientHeight !== scroll.clientHeight)
      size(scale, clientWidth && clientHeight ? center() : viewport.center);
  });
  resize.observe(scroll);
  signal.addEventListener('abort', () => resize.disconnect(), { once: true });
  if (motion) {
    const reduced = root.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)');
    const syncMotion = () => {
      const enabled = viewport.motion ?? !reduced.matches;
      motion.setAttribute('aria-pressed', String(enabled));
      motion.title = enabled ? '暂停连线流动' : '开启连线流动';
      root.classList.toggle('is-flowing', enabled);
    };
    syncMotion();
    reduced.addEventListener('change', () => { delete viewport.motion; syncMotion(); }, { signal });
    motion.addEventListener('click', () => {
      viewport.motion = !root.classList.contains('is-flowing');
      syncMotion();
    }, { signal });
  }
  root.querySelector('.sd-flow-controls').addEventListener('click', event => {
    const key = event.target.closest('[data-scale]')?.dataset.scale;
    if (key === 'fit' || key === '0') size(key === 'fit' ? 'fit' : 1);
    else if (key) size(scale + Number(key) * .1, center());
  }, { signal });
  scroll.addEventListener('wheel', event => {
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? clientHeight : 1);
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const rect = scroll.getBoundingClientRect();
      const x = event.clientX - rect.left, y = event.clientY - rect.top;
      size(scale * Math.exp(-delta * .006), {
        x: leftEdge + (scroll.scrollLeft - insetX + x) / scale,
        y: topEdge + (scroll.scrollTop - insetY + y) / scale,
      }, x, y);
    } else if (event.shiftKey && !event.deltaX) {
      event.preventDefault();
      scroll.scrollLeft += delta;
    }
  }, { signal, passive: false });
  scroll.addEventListener('pointerdown', event => {
    moved = false;
    if (event.pointerType === 'touch' || !event.isPrimary || event.button !== 0 && event.button !== 1) return;
    if (event.button === 0 && event.target.closest('[data-task], .sd-flow-edge[role]')) return;
    const rect = scroll.getBoundingClientRect();
    if (event.clientX >= rect.left + clientWidth || event.clientY >= rect.top + clientHeight) return;
    event.preventDefault();
    scroll.focus({ preventScroll: true });
    scroll.setPointerCapture(event.pointerId);
    pan = { id: event.pointerId, x: event.clientX, y: event.clientY, left: scroll.scrollLeft, top: scroll.scrollTop };
    scroll.classList.add('is-panning');
  }, { signal });
  scroll.addEventListener('pointermove', event => {
    if (event.pointerId !== pan?.id) return;
    const dx = event.clientX - pan.x, dy = event.clientY - pan.y;
    if (!moved && Math.hypot(dx, dy) < 3) return;
    moved = true;
    scroll.scrollTo(pan.left - dx, pan.top - dy);
  }, { signal });
  scroll.addEventListener('lostpointercapture', event => {
    if (event.pointerId !== pan?.id) return;
    scroll.classList.remove('is-panning');
    pan = undefined;
  }, { signal });
  // Preserve a selected link or a pending click-to-connect while panning.
  scroll.addEventListener('click', event => {
    if (moved && event.target === scroll) event.stopPropagation();
  }, { signal });
  return () => {
    if (clientWidth && clientHeight) Object.assign(viewport, { center: center(), scale });
  };
}

// Keep movement local to the active view until release. The model stores
// logical positions, with no pan, zoom or DOM offsets baked into them.
function bindTaskMovement(root, plane, view, { signal, canMove, save }) {
  const cards = new Map(Array.from(plane.querySelectorAll('[data-task]'), card => [card.dataset.task, card]));
  const origin = card => ({ x:parseFloat(card.style.left), y:parseFloat(card.style.top) });
  const doc = root.ownerDocument;
  let motion, suppress;
  function commit(card, dx, dy) {
    const points = new Map();
    for (const [id, node] of cards) {
      const { x, y } = origin(node);
      points.set(id, { x:x + Number(plane.dataset.left), y:y + Number(plane.dataset.top) });
    }
    const patch = moveFlowTask(view.options, points, card.dataset.task, dx, dy);
    if (patch) save(() => patch);
  }
  function preview({ card, start, edges }, dx, dy) {
    card.style.left = start.x + dx + 'px';
    card.style.top = start.y + dy + 'px';
    for (const edge of edges) {
      const { from, to } = edge.dataset;
      route(origin(cards.get(from)), origin(cards.get(to)), edge);
    }
  }
  function finish(apply) {
    const move = motion;
    motion = undefined;
    if (!move?.active) return;
    move.card.classList.remove('is-moving');
    preview(move, 0, 0);
    if (apply) commit(move.card, move.dx, move.dy);
  }
  plane.addEventListener('pointerdown', event => {
    suppress = undefined;
    const card = event.target.closest('[data-task]');
    if (!card || event.button || !event.isPrimary || !canMove() ||
      event.target.closest('[data-flow-out],[data-flow-in],[data-flow-components]')) return;
    // Capture on the title itself so that a normal click still opens details.
    const handle = event.target.closest('button') ?? card;
    handle.setPointerCapture(event.pointerId);
    handle.focus({ preventScroll:true });
    const rect = plane.getBoundingClientRect();
    motion = { card, id:event.pointerId, start:origin(card), scale:rect.width / plane.offsetWidth,
      x:event.clientX - rect.left, y:event.clientY - rect.top };
  }, { signal });
  plane.addEventListener('pointermove', event => {
    if (event.pointerId !== motion?.id) return;
    const rect = plane.getBoundingClientRect();
    const dx = event.clientX - rect.left - motion.x, dy = event.clientY - rect.top - motion.y;
    if (!motion.active) {
      if (Math.hypot(dx, dy) < 5) return;
      motion.active = true;
      suppress = event.pointerId;
      const id = motion.card.dataset.task;
      motion.edges = plane.querySelectorAll(`[data-from="${id}"],[data-to="${id}"]`);
      motion.card.classList.add('is-moving');
    }
    motion.dx = Math.round(dx / motion.scale);
    motion.dy = Math.round(dy / motion.scale);
    preview(motion, motion.dx, motion.dy);
  }, { signal });
  plane.addEventListener('click', event => {
    if (suppress !== undefined && event.pointerId === suppress) event.stopImmediatePropagation();
    suppress = undefined;
  }, { signal, capture:true });
  plane.addEventListener('pointerup', event => { if (event.pointerId === motion?.id) finish(true); }, { signal });
  for (const type of ['pointercancel', 'lostpointercapture'])
    plane.addEventListener(type, event => { if (event.pointerId === motion?.id) finish(false); }, { signal });
  doc.defaultView.addEventListener('blur', () => finish(false), { signal });
  doc.addEventListener('keydown', event => {
    if (!motion || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    finish(false);
  }, { signal, capture:true });
  plane.addEventListener('keydown', event => {
    if (!event.target.matches('[data-flow-move]') || !canMove() || motion) return;
    const direction = { ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1] }[event.key];
    if (!direction) return;
    event.preventDefault();
    event.stopPropagation();
    const card = event.target.closest('[data-task]'), stage = root.parentElement, step = event.shiftKey ? 32 : 8;
    commit(card, direction[0] * step, direction[1] * step);
    stage.querySelector(`[data-task="${card.dataset.task}"] [data-flow-move]`)?.focus({ preventScroll:true });
  }, { signal });
}

export function bindTaskFlow(stage, { projection, session, change, viewport = {} }) {
  const root = stage.querySelector('.sd-flow');
  if (!root) return;
  const { table, view } = projection;
  const plane = root.querySelector('.sd-flow-plane');
  if (view.options.flowEmbeds?.length && session?.project) {
    const sources = flowSources(session.project);
    const labels = new Map();
    for (const ref of view.options.flowEmbeds) {
      if (!labels.has(ref.recordId)) labels.set(ref.recordId, []);
      labels.get(ref.recordId).push(sources.get(keyOf(ref))?.label ?? '源组件不可用');
    }
    for (const control of root.querySelectorAll('[data-flow-components]')) {
      const names = labels.get(control.closest('[data-task]').dataset.task);
      if (!names) continue;
      control.title = names.join('、');
      control.textContent = (names.length > 1 ? names.length + ' 项 · ' : '') + names.at(-1);
      control.setAttribute('aria-label', '查看任务组件 ' + control.title);
    }
  }
  const message = root.querySelector('.sd-flow-message span'), unlink = root.querySelector('[data-unlink]'), cancel = root.querySelector('[data-cancel-link]');
  const ghost = root.querySelector('.sd-flow-ghost');
  const controller = new AbortController(), { signal } = controller;
  const rememberViewport = bindViewport(root, viewport, signal);
  let from, selected, drag, close;
  const idle = root.querySelector('.is-cycle') ? '已有循环依赖，请检查标出的任务' : '';
  function reset(text = idle) {
    from?.classList.remove('is-source');
    selected?.classList.remove('is-selected');
    for (const card of root.querySelectorAll('.is-linked')) card.classList.remove('is-linked');
    selected = from = drag = undefined;
    ghost.removeAttribute('d');
    message.textContent = text;
    if (cancel) cancel.hidden = unlink.hidden = true;
  }
  reset();
  function selectEdge(edge) {
    reset(edge.getAttribute('aria-label'));
    selected = edge;
    selected.classList.add('is-selected');
    for (const id of [edge.dataset.from, edge.dataset.to])
      root.querySelector(`[data-task="${id}"]`)?.classList.add('is-linked');
    cancel.hidden = unlink.hidden = false;
  }
  function start(card) {
    reset('选择后续任务');
    from = card;
    from.classList.add('is-source');
    cancel.hidden = false;
  }
  function save(operation, reopen) {
    viewport.reopen = reopen;
    change(operation, error => {
      close?.();
      delete viewport.arrange;
      reset(error.message);
      viewport.reopen = undefined;
      const binding = flowBinding(table, view.options);
      root.querySelector('[data-flow-field]').value = binding.field?.id ?? '';
      if (binding.field) root.querySelector('[data-flow-direction]').value = binding.direction;
    });
  }
  if (change) {
    bindTaskMovement(root, plane, view, { signal, save, canMove:() => !from && !drag && !root.closest('[aria-busy=true]') });
    root.querySelector('[data-flow-arrange]')?.addEventListener('click', () => {
      const patch = arrangeFlow(projection);
      reset();
      if (patch.flowPositions.length === (view.options.flowPositions?.length ?? 0)) {
        root.querySelector('[data-scale="fit"]').click();
        return;
      }
      viewport.arrange = true;
      save(() => patch);
    }, { signal });
  }
  function components(id) {
    close = showComponents(root, session, id, view.options, change && ((patch, reopen) => save(() => patch, reopen)), () => { close = undefined; });
  }
  if (viewport.reopen) {
    const id = viewport.reopen;
    viewport.reopen = undefined;
    if (root.querySelector(`[data-task="${id}"]`)) components(id);
  }
  function link(source, target, remove) {
    reset();
    save(context => flowLinkOperations(context, source, target, remove));
  }
  root.addEventListener('change', event => {
    if (!change) return;
    const { target } = event;
    if (target.matches('[data-flow-direction]')) save(() => ({
      flowFieldId: root.querySelector('[data-flow-field]').value, flowDirection: target.value,
    }));
    if (target.matches('[data-flow-field]')) {
      const field = table.fields.find(f => f.id === target.value);
      save(context => field ? { flowFieldId: field.id, flowDirection: flowDirection(field) ?? 'predecessors' }
        : newFlowField(context.table, context.view));
    }
  }, { signal });
  root.addEventListener('keydown', event => {
    if (!change) return;
    if (event.key === 'Escape' && (from || selected)) reset();
    else if (selected && ['Backspace', 'Delete'].includes(event.key)) link(selected.dataset.from, selected.dataset.to, true);
    else if (event.target.matches('.sd-flow-edge') && ['Enter', ' '].includes(event.key)) selectEdge(event.target);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }, { signal });
  root.addEventListener('click', event => {
    const target = event.target, card = target.closest('[data-task]'), edge = target.closest('.sd-flow-edge');
    if (target.closest('.sd-flow-controls')) return;
    if (from && card) {
      event.stopPropagation();
      if (from === card) reset();
      else link(from.dataset.task, card.dataset.task);
    } else if (target.closest('[data-flow-components]')) components(card.dataset.task);
    else if (change && target.closest('[data-flow-out]')) start(card);
    else if (change && target.closest('[data-flow-in]')) reset('请先选择前置任务右侧的 ＋');
    else if (change && edge) selectEdge(edge);
    else if (selected && target === unlink) link(selected.dataset.from, selected.dataset.to, true);
    else reset();
  }, { signal });
  root.addEventListener('pointerdown', event => {
    const port = event.target.closest('[data-flow-out]');
    if (!change || !port || event.button !== 0) return;
    port.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, y: event.clientY, id: event.pointerId, card: port.closest('[data-task]') };
  }, { signal });
  root.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
      const active = drag;
      start(active.card);
      drag = { ...active, active: true };
    }
    const rect = plane.getBoundingClientRect(), scale = rect.width / plane.offsetWidth;
    ghost.setAttribute('d', `M${drag.card.offsetLeft + width} ${drag.card.offsetTop + height / 2} L${(event.clientX - rect.left) / scale} ${(event.clientY - rect.top) / scale}`);
  }, { signal });
  root.addEventListener('pointerup', event => {
    if (drag?.id !== event.pointerId) return;
    if (drag.active) {
      const card = root.ownerDocument.elementFromPoint(event.clientX, event.clientY)?.closest('[data-task]');
      if (card && root.contains(card)) link(drag.card.dataset.task, card.dataset.task);
      else reset();
      // A captured pointer also emits a click on the starting port after a drop.
      root.addEventListener('click', e => e.stopImmediatePropagation(), { capture: true, once: true, signal: AbortSignal.timeout(100) });
    }
    drag = undefined;
  }, { signal });
  root.addEventListener('pointercancel', event => { if (drag?.id === event.pointerId) reset(); }, { signal });
  return () => {
    rememberViewport();
    close?.();
    controller.abort();
  };
}
