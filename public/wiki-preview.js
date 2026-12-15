import { esc, icon } from './wiki-ui.js';
import { graphSVG, hydrateMermaids } from './wiki-content.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function fitDiagram(size, viewport, padding = 32) {
  const scale = Math.min(Math.max(1, viewport.width - padding * 2) / Math.max(1, size.width), Math.max(1, viewport.height - padding * 2) / Math.max(1, size.height), 2);
  return { x: (viewport.width - size.width * scale) / 2, y: (viewport.height - size.height * scale) / 2, scale };
}

export function zoomDiagram(view, factor, pointer, min = 0.001, max = 8) {
  const scale = clamp(view.scale * factor, min, max);
  return { x: pointer.x - (pointer.x - view.x) * scale / view.scale, y: pointer.y - (pointer.y - view.y) * scale / view.scale, scale };
}

let activeViewer = null;
export function closeDiagramPreview() { activeViewer?.close(); }

/** The stage contains the diagram alone. Toolbar SVGs never share its sizing. */
export async function openDiagramPreview(block, project, opener = document.activeElement) {
  closeDiagramPreview();
  const doc = project.documents.find(item => item.id === block.docId);
  const title = doc?.name || 'Mermaid 图表';
  const dialog = document.createElement('dialog');
  dialog.className = 'diagram-viewer';
  dialog.setAttribute('aria-labelledby', 'diagram-viewer-title');
  dialog.innerHTML = `<header class="diagram-viewer-header"><div class="diagram-viewer-heading"><span class="viewer-mark">${icon('nodes', 20)}</span><div><h2 id="diagram-viewer-title">${esc(title)}</h2><p>${esc(block.caption || '全屏预览 · 保留图表布局与连接位置')}</p></div></div><div class="diagram-viewer-controls"><button type="button" data-viewer="out" aria-label="缩小图表" title="缩小">${icon('minus', 16)}</button><output class="viewer-scale" aria-label="图表缩放比例">—</output><button type="button" data-viewer="in" aria-label="放大图表" title="放大">${icon('plus', 16)}</button><span class="viewer-separator"></span><button type="button" data-viewer="fit">${icon('fit', 16)}<span>适应窗口</span></button><button type="button" data-viewer="actual" title="原始大小">100%</button><span class="viewer-separator"></span><button type="button" data-viewer="close" class="viewer-close" aria-label="关闭图表全屏预览">${icon('close', 17)}<span>关闭</span><kbd>Esc</kbd></button></div></header><div class="diagram-viewer-stage" tabindex="0" role="region" aria-label="图表全屏画布"><div class="diagram-viewer-loading" role="status">正在载入图表…</div></div><div class="diagram-viewer-hint">拖动画布移动视野 <span>·</span> 滚轮缩放 <span>·</span> Esc 退出</div>`;
  document.body.append(dialog);
  activeViewer = dialog;
  const stage = dialog.querySelector('.diagram-viewer-stage');
  const scaleText = dialog.querySelector('.viewer-scale');
  let svg, size, view, fitting = true, resize;
  const pointers = new Map();
  let gesture;
  const viewport = () => ({ width: stage.clientWidth, height: stage.clientHeight });
  const position = event => { const bounds = stage.getBoundingClientRect(); return { x: event.clientX - bounds.left, y: event.clientY - bounds.top }; };
  const paint = () => {
    if (!svg || !view) return;
    svg.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    scaleText.value = `${view.scale < 0.1 ? (view.scale * 100).toFixed(1) : Math.round(view.scale * 100)}%`;
  };
  const fit = () => { if (!size) return; view = fitDiagram(size, viewport()); fitting = true; paint(); };
  const zoom = (factor, pointer) => {
    if (!view) return;
    const vp = viewport();
    view = zoomDiagram(view, factor, pointer || { x: vp.width / 2, y: vp.height / 2 }, Math.min(0.001, fitDiagram(size, vp).scale / 4));
    fitting = false; paint();
  };
  dialog.addEventListener('close', () => {
    resize?.disconnect();
    if (activeViewer === dialog) activeViewer = null;
    dialog.remove();
    const replacement = [...document.querySelectorAll('[data-expand-diagram]')].find(button => button.dataset.expandDiagram === block.id);
    (opener?.isConnected ? opener : replacement || document.querySelector('#main-content'))?.focus({ preventScroll: true });
  }, { once: true });
  dialog.addEventListener('cancel', event => { event.preventDefault(); dialog.close(); });
  dialog.addEventListener('click', event => {
    const control = event.target.closest('[data-viewer]');
    if (!control) return;
    const action = control.dataset.viewer;
    if (action === 'close') dialog.close();
    else if (action === 'fit') fit();
    else if (action === 'in') zoom(1.25);
    else if (action === 'out') zoom(0.8);
    else if (action === 'actual' && view) zoom(1 / view.scale);
  });
  dialog.addEventListener('keydown', event => {
    // Do not let the page editor process shortcuts underneath a modal preview.
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); dialog.close(); }
    else if (['+', '='].includes(event.key)) { event.preventDefault(); zoom(1.25); }
    else if (event.key === '-') { event.preventDefault(); zoom(0.8); }
    else if (event.key === '0') { event.preventDefault(); fit(); }
    else if (view && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault(); fitting = false;
      view.x += event.key === 'ArrowLeft' ? 40 : event.key === 'ArrowRight' ? -40 : 0;
      view.y += event.key === 'ArrowUp' ? 40 : event.key === 'ArrowDown' ? -40 : 0; paint();
    }
  });
  stage.addEventListener('wheel', event => {
    event.preventDefault(); event.stopPropagation(); zoom(Math.exp(-clamp(event.deltaY, -300, 300) * 0.002), position(event));
  }, { passive: false });
  const resetGesture = () => {
    const points = [...pointers.values()];
    if (points.length === 1) gesture = { start: points[0], view: { ...view } };
    else if (points.length >= 2) gesture = { midpoint: { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 }, distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y), view: { ...view } };
    else gesture = null;
  };
  stage.addEventListener('pointerdown', event => {
    if (!view || event.button !== 0) return;
    event.preventDefault(); stage.focus({ preventScroll: true });
    stage.setPointerCapture(event.pointerId); pointers.set(event.pointerId, position(event));
    resetGesture(); stage.classList.add('is-panning');
  });
  stage.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId) || !gesture) return;
    pointers.set(event.pointerId, position(event)); fitting = false;
    const points = [...pointers.values()];
    if (points.length === 1) view = { ...gesture.view, x: gesture.view.x + points[0].x - gesture.start.x, y: gesture.view.y + points[0].y - gesture.start.y };
    else {
      const midpoint = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
      const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
      view = zoomDiagram(gesture.view, distance / Math.max(1, gesture.distance), gesture.midpoint);
      view.x += midpoint.x - gesture.midpoint.x; view.y += midpoint.y - gesture.midpoint.y;
    }
    paint();
  });
  const release = event => {
    pointers.delete(event.pointerId);
    if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId);
    resetGesture(); stage.classList.toggle('is-panning', pointers.size > 0);
  };
  stage.addEventListener('pointerup', release); stage.addEventListener('pointercancel', release);
  dialog.showModal();
  dialog.querySelector('[data-viewer="close"]').focus();
  try {
    if (doc?.mode === 'graph') stage.innerHTML = graphSVG(doc.graph);
    else {
      const source = block.content || doc?.source;
      if (!source) throw new Error('这张图表还没有内容，请先选择图表或填写 Mermaid 源码。');
      stage.innerHTML = `<pre class="wiki-mermaid"><code>${esc(source)}</code></pre>`;
      await hydrateMermaids(stage);
    }
    if (!dialog.open) return;
    svg = stage.querySelector(':scope > svg, :scope > .mermaid-output > svg');
    if (!svg) throw new Error('图表暂时无法渲染，请返回编辑器检查源码。');
    const bounds = svg.viewBox.baseVal;
    if (!bounds || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height) || bounds.width <= 0 || bounds.height <= 0) throw new Error('无法读取图表尺寸，请检查图表内容。');
    size = { width: bounds.width, height: bounds.height };
    svg.removeAttribute('width'); svg.removeAttribute('height');
    svg.classList.add('diagram-viewer-svg');
    svg.style.width = `${size.width}px`; svg.style.height = `${size.height}px`;
    svg.style.maxWidth = 'none'; svg.style.maxHeight = 'none';
    svg.setAttribute('preserveAspectRatio', 'xMinYMin meet');
    stage.replaceChildren(svg); fit();
    resize = new ResizeObserver(() => { if (fitting) fit(); }); resize.observe(stage);
  } catch (error) {
    if (dialog.open) { stage.innerHTML = `<div class="diagram-viewer-error" role="alert"><strong>暂时无法显示图表</strong><p>${esc(error.message)}</p><button class="button outline" data-viewer="close">返回页面</button></div>`; }
  }
}
