import {pens} from '../pen-tools.js';
import {mountAuthorPanel} from '../author-panel.js';
import {authorRows} from '../core/document-authors.js';
import {visibleCanvasWidth} from '../canvas-author-view.js';
import {parseBoardVideo} from '../core/board-video.js';
import {VISUAL_BOARD_LIMITS as LIMITS} from '../core/visual-board.js';
import {makeId} from '../core/graph.js';
import {resolveTypedPage} from '../core/typed-pages.js';
import {exportStandaloneResource} from '../resource-import.js';
import {captureResourceSession, matchesResourceSession} from '../resource-actions.js';
import {commitAutomation} from '../automation-session.js';
import {fileName, toast} from '../wiki-ui.js';
import {beginEdgeRoute, edgeRoutePatch, nearestPort} from '../edge-geometry.js';
import {boundsOf, boxOf, marqueeIntersects, boardNode, pinAt, canConnect, connectionGeometry, connectionHandles, connectionPoints, hitTest, removeElements} from './board-geometry.js';
import {assignFrames, beginScale, duplicateElements, moveElements, scaleElements, scaleGroup, snapMove} from './board-selection.js';
import {createBoardScene} from './board-scene.js';
import {createInkProcessor,sampleInk} from './board-ink.js';
import {bindBoardTags} from './board-tags.js';
import {createBoardViewer, playable} from './board-viewer.js';
import {importBoardFiles} from './board-import.js';
import {boardPalette, boardPNG, drawBoard, handles, INKS, boardTextInk} from './board-render.js';
import {bindBoardText,boardFonts,fontPadding,fontLineHeight,fontShortcut,formatBoardText,textValue} from './board-text.js';
import {boardControls, TOOLS, template, toggleFocus} from './board-controls.js';
import {boardPresence} from './board-peers.js';
import {mergeBoard,mergeText,protectedBoardRemovals,updateTextControl} from '../collaboration.js';
import {createBoardSave} from './board-save.js';
import {sameBoardValue} from '../core/board-edit.js';

const newId = () => makeId('el');
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const coord = v => clamp(Math.round(v), -LIMITS.coordinate, LIMITS.coordinate);
const textItem = el => el?.kind === 'note' || el?.kind === 'frame';
const editableText = el => textItem(el) || el?.kind === 'edge';
const sizeable = el => textItem(el) || el?.kind === 'media' || el?.kind === 'videoLink';
const rectangle = (a, b) => ({x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y)});
const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const midpoint = (a, b) => ({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2});
const directions = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};

function resizeBox(item, corner, dx, dy) {
  let w = clamp(item.w + (corner.includes('w') ? -dx : dx), 40, LIMITS.frameNoteSize);
  let h = clamp(item.h + (corner.includes('n') ? -dy : dy), 40, LIMITS.frameNoteSize);
  if (item.kind === 'media' || item.kind === 'videoLink') {
    const scale = clamp((w * item.w + h * item.h) / (item.w ** 2 + item.h ** 2),
      40 / Math.min(item.w, item.h), LIMITS.frameNoteSize / Math.max(item.w, item.h));
    w = clamp(scale * item.w, 40, LIMITS.frameNoteSize);
    h = clamp(scale * item.h, 40, LIMITS.frameNoteSize);
  }
  if (w === item.w && h === item.h) return item;
  return {...item, w, h,
    x: corner.includes('w') ? coord(item.x + item.w - w) : item.x,
    y: corner.includes('n') ? coord(item.y + item.h - h) : item.y};
}

export function mountBoardPage(container, {
  session, pageId, resourceId: directId, commit,
  persist = ops => commitAutomation({session, ops, commit, sharedBoard:session.isShared}),
  onState = () => {}, onMessage = () => {}, confirmLeave = message => window.confirm(message),
} = {}) {
  const origin = captureResourceSession(session);
  const sameSession = () => matchesResourceSession(session, origin);
  const currentPage = () => session.project?.pages.find(p => p.id === pageId && !p.archived);
  const resourceId = pageId ? currentPage()?.resourceId : directId;
  function live() {
    if (!sameSession()) throw new Error('工程或工作空间已改变，当前白板仍可导出。');
    const page = pageId && currentPage();
    if (pageId && (page?.kind !== 'board' || page.resourceId !== resourceId))
      throw new Error('白板页面或资料引用已改变，当前草稿仍可导出。');
    const resource = page ? resolveTypedPage(session.project, page).resource : session.project?.resources?.find(r => r.id === resourceId);
    if (resource?.type !== 'visualBoard') throw new Error('找不到这份白板资料。');
    return {page, resource};
  }
  const initial = live();
  let board = structuredClone(initial.resource.board), selected = new Set();
  let disposed = false, writable = !!session.writable, editing = null, drag = null, hover = '', space = false;
  let tool = 'select', source = '', sourcePort = 'auto', pointer = null, ink = INKS[0], penWidth = 4, penType = 'pencil', paper;
  let palette = boardPalette(document.documentElement);
  let grid = true, popup = '', raf = 0, starter = true, saveError = false;
  let importing = null, exporting = false, refreshDue = false;
  const undo = [], redo = [], pointers = new Map();
  const view = document.createElement('section');
  view.className = 'board-view';
  view.innerHTML = `<div class="board-stage">
    <canvas class="board-canvas" tabindex="0" aria-label="视觉白板画布" data-keyboard-owner></canvas>
    <div class="board-edit-overlay"></div>
  </div>${boardControls()}`;
  container.append(view);
  const get = selector => view.querySelector(selector);
  const action = key => get('[data-board="' + key + '"]');
  const stage = get('.board-stage'), canvas = get('canvas'), ctx = canvas.getContext('2d');
  const scene = createBoardScene({session, mark, sameSession});
  const viewer = createBoardViewer({session, sameSession, stage, mark, resourceId});
  const context = get('.board-context'), hint = get('.board-hint');
  const host = container.closest('.board-page-view') || view;
  const focusCanvas = () => canvas.focus({preventScroll: true});
  const hasFocusMode = () => host.classList.contains('board-focused');
  const find = id => board.elements.find(el => el.id === id);
  const single = () => selected.size === 1 ? find(selected.values().next().value) : null;
  let cachedGroup;
  function groupSelection() {
    if (selected.size < 2) return null;
    if (cachedGroup?.board !== board || cachedGroup.selected !== selected)
      cachedGroup = {board,selected,group:scaleGroup(board.elements,selected)};
    return cachedGroup.group;
  }
  const access = () => !importing && writable && session.writable && sameSession();
  const draftChanged = () => !!editing && editing.input.value !== (editing.item[editing.field] ?? '');
  let indexedElements, index;
  function byId() {
    if (indexedElements !== board.elements) {
      indexedElements = board.elements;
      index = new Map(indexedElements.map(el => [el.id,el]));
    }
    return index;
  }
  let released=null, projection=null;
  const skipped=new Set();
  let notifySkipped=false;
  function skipRemoval(id,alreadyRemoved=false){
    notifySkipped||=!alreadyRemoved;
    if(!skipped.size)queueMicrotask(()=>{
      if(disposed)return;
      // Remove only the conflicting part of this gesture from undo. A
      // stale erase cannot own, or later restore, another person's removal.
      for(let i=undo.length-1;i>=0&&skipped.size;i--){
        const step=undo[i];
        const afterIds=new Set(step.after.elements.map(el=>el.id));
        const omitted=new Set();
        for(const el of step.board.elements){
          if(skipped.has(el.id)&&!afterIds.has(el.id)){
            omitted.add(el.id);skipped.delete(el.id);
          }
        }
        if(!omitted.size)continue;
        step.board={version:1,elements:removeElements(step.board.elements,omitted)};
        if(sameBoardValue(step.board,step.after))undo.splice(i,1);
      }
      if(notifySkipped)toast('已保留协作者刚修改的元素，其他操作继续同步。');
      skipped.clear();notifySkipped=false;mark();
    });
    skipped.add(id);
  }
  const saves = createBoardSave({session, resourceId, initialBoard: board, live, persist,
    collaborative:session.isShared, delay:session.isShared?0:600, onMerged:adoptBoard,
    onState() { if(!saves.isDirty()||saveError)released=null;onState();mark(); },
    onSkippedRemoval:skipRemoval,
    onLostText(id,value){if(editing?.item.id!==id)retainText(value);},
    onMessage(text, error) { saveError = error; onMessage(text, error); mark(); },
  });

  // Immutable snapshots share unaffected elements. Pointer previews never enter history or autosave.
  function replace(next, ids) {
    released=null;
    if (viewer.playing() && !ids.has(viewer.playing())) viewer.close();
    if (!next.elements.length) starter = true;
    board = next; selected = ids; source = hover = '';
    saves.change(board);
    mark();
  }
  function change(elements, ids = selected) {
    if (!access() || elements === board.elements) return false;
    if (elements.length > LIMITS.elements) {
      toast('白板最多可放置 ' + LIMITS.elements + ' 个元素，请先删除部分内容。', 'error');
      return false;
    }
    undo.push({board, selected, after:{version:1,elements}});
    if (undo.length > 80) undo.shift();
    redo.length = 0;
    replace({version: 1, elements}, ids);
    return true;
  }
  function travel(from, to) {
    if (!access() || !from.length) return;
    const state = from.at(-1);
    try{
      const next=session.isShared?mergeBoard(state.after,board,state.board):state.board;
      from.pop();to.push({board,selected,after:next});
      setTool('select');
      const ids=new Set(next.elements.map(e=>e.id));
      const conflicted = saveError && session.isShared;
      replace(next,new Set([...state.selected].filter(id=>ids.has(id))));
      if (conflicted) refresh();
    }catch(error){toast(error.message,'error');}
  }
  function setTool(next) {
    released=null;
    if (!access() && !['select','pan'].includes(next)) return;
    tool = next; source = hover = ''; pointer = null;
    canvas.style.cursor = ''; viewer.close();
    if (next === 'select') starter = true;
    if (next !== 'select') selected = new Set();
    mark();
  }
  function addNote(point, edit = false, plain = false) {
    const w = 220, h = plain ? 48 : 158;
    const note = {id: newId(), kind: 'note', x: coord(point.x - w / 2), y: coord(point.y - h / 2), w, h,
      ...(plain ? {text:'文字',plain:true} : {text:'便签',...(paper ? {color: paper} : {})})};
    const ids = new Set([note.id]);
    if (!change(assignFrames([...board.elements, note], ids), ids)) return;
    setTool('select');
    if (edit) openEditor(find(note.id));
  }
  function duplicate() {
    const result = duplicateElements(board.elements, selected, newId);
    if (!result.ids.size) return;
    const copies = result.elements.slice(board.elements.length);
    const parents = new Set(copies.filter(item => item.kind === 'frame').map(item => item.id));
    const detached = new Set(copies.filter(item => !parents.has(item.parentId)).map(item => item.id));
    change(assignFrames(result.elements, detached), result.ids);
  }
  function remove() {
    if (selected.size) change(removeElements(board.elements, selected), new Set());
  }
  const penSelect = get('[data-board-pen]');
  const tags = bindBoardTags(get('.board-tags'),action('tags'),{
    state:()=>({board,selected}),canEdit:()=>access() && !drag && !editing && tool === 'select',
    change,close:()=>{ closePopup(); focusCanvas(); },onError:message=>toast(message,'error'),
  });
  const smoothing = get('[data-board-smoothing]');
  const inkProcessor = createInkProcessor(()=>drag,mark);
  const preference = 'wenshu.board.ink.smoothing';
  try {
    const mode = localStorage.getItem(preference);
    if (['raw','natural','soft'].includes(mode)) smoothing.value = mode;
  } catch { /* Session-only preference when storage is disabled. */ }
  smoothing.onchange = () => {
    try { localStorage.setItem(preference,smoothing.value); } catch { /* Keep the current setting. */ }
    focusCanvas();
  };
  penSelect.onchange = () => {
    if (!access() || drag || !pens[penSelect.value]) return;
    if (tool==='stroke' && ink===INKS[0] && penSelect.value==='highlighter') ink=INKS.at(-1);
    else if (penType==='highlighter' && ink===INKS.at(-1)) ink=INKS[0];
    penType = penSelect.value;
    penWidth = pens[penType].widths[1];
    if (tool === 'select' && selected.size) {
      change(board.elements.map(el => selected.has(el.id) && el.kind === 'stroke'
        ? {...el, pen:penType, width:penWidth} : el));
    }
    mark();
  };
  function styleElements(key, value) {
    const targets = tool === 'select' ? board.elements.filter(el => selected.has(el.id)) : [];
    const kind = targets[0]?.kind || tool;
    if (key === 'width') penWidth = value;
    else if (kind === 'note') paper = value;
    else ink = value;
    if (targets.some(el => el[key] !== value)) {
      change(board.elements.map(el => selected.has(el.id) ? {...el, [key]: value} : el));
      if (editing) editing.item=find(editing.item.id);
    }
    mark();
  }

  const textOptions=get('.board-text-options');
  const hasText=item=>textItem(item)||item?.kind==='edge'&&(editing?.item.id===item.id||!!item.label);
  const textTargets=()=>tool==='select'?[...selected].map(id=>byId().get(id)).filter(hasText):[];
  const focusEditor=()=>editing ? editing.input.focus({preventScroll:true}) : focusCanvas();
  const formatting=bindBoardText(textOptions,{
    targets:textTargets,focusEditor,ink:item=>boardTextInk(item,palette),
    apply(key,value){
      if(!access()||drag||editing?.composing||tool!=='select')return;
      const next=board.elements.map(el=>selected.has(el.id)&&hasText(el)?formatBoardText(el,key,value):el);
      if(next.every((el,i)=>el===board.elements[i]))return;
      if(change(next)&&editing){
        editing.item=byId().get(editing.item.id);
        placeEditor();
      }
    },
  });
  // Keep the editor mounted across font-picker focus changes. Buttons should
  // also preserve the textarea's caret and current composition.
  const formatControl=target=>target?.closest?.('.board-text-options,.board-note-colors');
  context.addEventListener('mousedown',event=>{
    if(editing&&formatControl(event.target)&&event.target.closest('button'))event.preventDefault();
  });
  context.addEventListener('focusout',event=>{
    if(editing&&formatControl(event.target)&&event.relatedTarget!==editing.input&&!formatControl(event.relatedTarget))finishEditor();
  });

  function updateEdge(edge, patch) {
    if (!access() || drag || edge?.kind !== 'edge' || edge !== single()) return;
    if (Object.entries(patch).every(([key,value]) => edge[key] === value)) return;
    change(board.elements.map(el => el === edge ? {...edge,...patch} : el));
  }
  const edgeOptions = get('.board-edge-options');
  const edgeDefaults = {lineType:'auto',style:'solid',direction:'forward',get stroke(){return palette.edge;},sourcePort:'auto',targetPort:'auto'};
  edgeOptions.addEventListener('change', event => {
    const input = event.target, key = input.dataset.edgeField;
    if (Object.hasOwn(edgeDefaults,key) && input.dataset.id === single()?.id) updateEdge(single(),{[key]:input.value});
  });

  // Camera coordinates and toolbar positions are CSS pixels, independent of backing resolution.
  const camera = {x: 0, y: 0, zoom: 1};
  let width = 0, height = 0;
  const world = ({x, y}) => ({x: (x - camera.x) / camera.zoom, y: (y - camera.y) / camera.zoom});
  const screen = ({x, y}) => ({x: x * camera.zoom + camera.x, y: y * camera.zoom + camera.y});
  const peers=boardPresence({stage,session,pageId,resourceId,camera,screen,mark,get:()=>({editing,drag:drag||released,selected})});
  const center = () => ({x: width / 2, y: height / 2});
  function zoomAt(point, zoom, anchor = world(point)) {
    camera.zoom = clamp(zoom, .001, 4);
    camera.x = point.x - anchor.x * camera.zoom;
    camera.y = point.y - anchor.y * camera.zoom;
    mark();
  }
  function fit(elements = board.elements, selection = false, availableWidth = width) {
    const bounds = boundsOf(elements, selection ? byId() : undefined);
    if (!bounds) { Object.assign(camera, {x: 0, y: 0, zoom: 1}); mark(); return; }
    zoomAt({x:availableWidth/2,y:height/2}, Math.min(selection ? 2.5 : 1, Math.max(40, availableWidth - 88) / bounds.w, Math.max(40, height - 200) / bounds.h),
      {x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2});
  }
  // Resolve the canonical resource at read time. A second page may have
  // changed the same board, and a pointer preview is not a saved edit.
  const authors = mountAuthorPanel(get('.board-options'), {
    rows() {
      if(session.blocked)return [];
      try { live(); } catch { return []; }
      const saved=session.authoritative??session.project;
      const page=pageId&&saved.pages.find(p=>p.id===pageId&&!p.archived);
      const resource=saved.resources?.find(r=>r.id===resourceId);
      if(!resource||pageId&&page?.resourceId!==resourceId)return [];
      const rows = [...(page ? authorRows(page,'page') : []), ...authorRows(resource,'resource')];
      for (const row of rows) row.selectable = row.key.startsWith('element:');
      return rows;
    },
    savedOnly:()=>!!(session.pending?.length||editing),
    select({key}) {
      if (disposed || drag || importing || !sameSession()) return;
      const item = byId().get(key.slice('element:'.length));
      if (!item) return;
      closePopup();
      setTool('select');
      selected = new Set([item.id]);
      fit([item],true,visibleCanvasWidth(stage,authors));
      if (!authors.open) focusCanvas();
    },
  });
  function fitSelection() {
    if (!selected.size || importing) return fit(importing?.preview);
    fit(board.elements.filter(el => selected.has(el.id)), true);
  }
  function measure() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    const initial = !width;
    if (!initial) { camera.x += (w - width) / 2; camera.y += (h - height) / 2; }
    width = w; height = h;
    if (initial && board.elements.length) fit();
    mark();
  }
  const observer = new ResizeObserver(measure);
  observer.observe(stage);
  function mark() {
    if (!disposed && !raf) raf = requestAnimationFrame(render);
  }
  function render() {
    raf = 0;
    if (!width || !height || disposed) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(width * dpr), h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const {zoom, x, y} = camera;
    let spacing = 24 * zoom;
    while (spacing < 15) spacing *= 2;
    while (spacing > 42) spacing /= 2;
    stage.classList.toggle('board-grid', grid);
    stage.style.backgroundSize = spacing + 'px ' + spacing + 'px';
    stage.style.backgroundPosition = (x % spacing - spacing / 2) + 'px ' + (y % spacing - spacing / 2) + 'px';
    ctx.translate(x, y); ctx.scale(zoom, zoom);
    if (drag?.mode === 'stroke') inkProcessor.update(drag);
    const local=drag?.preview || importing?.preview || board.elements;
    const visible=session.isShared?peers.project(local,drag?.preview?(drag.scale?.ids ?? selected):null):local;
    const frame = scene.prepare(visible, camera, width, height, dpr, palette);
    projection=visible!==local?{local,visible,index:frame.index}:null;
    if(drag?.mode==='eraser')drag.targets=null;
    drawBoard(ctx, frame.elements, zoom, {palette, guides: drag?.guides, index: frame.index, paintMedia: frame.paintMedia, paintVideo:viewer.preview,
      selected, hover, source, sourcePort, pointer, draft: drag?.draft,
      groupBox: !drag || drag.mode === 'scale' ? drag?.scaled?.box ?? groupSelection()?.box : null,
      connecting: tool === 'edge' || drag?.mode === 'reconnect',
      looseEnd: drag?.mode === 'reconnect' && !drag.patch ? drag.pathPoints : null,
      marquee: drag?.marquee, canResize: access() && tool === 'select' && !editing, erasing: tool === 'eraser'});
    viewer.place(frame.index, camera, width, height);
    renderControls();
    if (editing) placeEditor(frame.index);
    peers.paint(frame.index);
  }

  function renderControls() {
    const canWrite = access();
    view.classList.toggle('board-readonly', !canWrite);
    canvas.dataset.tool = space ? 'pan' : tool;
    canvas.classList.toggle('panning', drag?.mode === 'pan');
    const empty = !board.elements.length && !drag;
    get('.board-starters').hidden = !(canWrite && starter && empty && tool === 'select');
    get('.board-empty').hidden = canWrite || !empty || !!importing;
    action('undo').disabled = !undo.length;
    action('redo').disabled = !redo.length;
    action('retry').hidden = !saveError || !saves.isDirty() || saves.isBusy();
    action('grid').setAttribute('aria-pressed', grid);
    action('png').disabled = exporting || !board.elements.length;
    action('export').disabled = !!importing;
    get('.board-export small').hidden = !board.elements.some(el => el.kind === 'media');
    const fitLabel = selected.size ? '聚焦所选对象' : '适应全部内容';
    action('fit').setAttribute('aria-label',fitLabel);
    action('fit').title = fitLabel + '（1）';
    action('out').disabled = camera.zoom <= .001;
    action('in').disabled = camera.zoom >= 4;
    action('reset').textContent = (camera.zoom < .01 ? (camera.zoom * 100).toFixed(1) : Math.round(camera.zoom * 100)) + '%';
    for (const [id] of TOOLS) {
      action(id).classList.toggle('active', tool === id);
      action(id).setAttribute('aria-pressed', tool === id);
    }
    const tip = drag?.scaled ? '等比缩放 ' + Math.round(drag.scaled.factor*100) + '%' + (drag.scaled.limited ? ' · 已到尺寸或坐标限制' : '')
      : tool === 'edge' ? (source ? '选择连接终点' : '选择便签、媒体或分组框作为起点')
      : tool === 'eraser' ? '拖动擦除笔画和连线' : tool === 'frame' ? '拖动绘制分组框' : '';
    hint.hidden = !tip || (!!drag && !drag.scaled);
    if (hint.textContent !== tip) hint.textContent = tip;
    const selection = tool === 'select' && selected.size > 0;
    context.hidden = !canWrite || !!drag || (!selection && !['note', 'stroke'].includes(tool));
    if (popup === 'tags' && (context.hidden || !selection || editing)) closePopup();
    if (context.hidden) return;
    const items = selection ? [...selected].map(id=>byId().get(id)).filter(Boolean) : [];
    const all = kind => selection ? items.every(item => item.kind === kind) : tool === kind;
    const note = all('note'), stroke = all('stroke');
    get('.board-note-colors').hidden = !note || items.some(item=>item.plain);
    formatting.update(items.filter(hasText));
    get('.board-ink-colors').hidden = get('.board-widths').hidden = !stroke;
    smoothing.hidden = tool !== 'stroke';
    get('.board-selection-actions').hidden = !selection || !!editing;
    const target = single();
    const edge = target?.kind === 'edge';
    edgeOptions.hidden = !edge || !!editing;
    if (edge) {
      for (const input of edgeOptions.querySelectorAll('[data-edge-field]')) {
        const key = input.dataset.edgeField, value = target[key] ?? edgeDefaults[key];
        input.dataset.id = target.id;
        if (input.value !== value) input.value = value;
      }
      action('reset-edge').disabled = !target.bend && !target.curveControls && !target.waypoints?.length;
    }
    const editLabel = edge ? '编辑连线说明' : '编辑文字';
    action('edit').title = editLabel + '（Enter）';
    action('edit').setAttribute('aria-label',editLabel);
    action('edit').hidden = !!editing || !editableText(target);
    action('view').hidden = target?.kind !== 'media';
    action('play').hidden = !playable(target) || !!viewer.playing();
    action('stop').hidden = !viewer.playing();
    action('duplicate').hidden = all('edge');
    get('.board-selection-count').textContent = items.length > 1 ? '已选 ' + items.length : '';
    for (const el of context.querySelectorAll('[data-color]')) {
      const active = selection ? items.every(item => (item.color || palette.note).toLowerCase() === el.dataset.color)
        : el.dataset.color === (note ? paper || palette.note : ink);
      el.setAttribute('aria-pressed', active);
    }
    const currentPen = selection && stroke ? items[0]?.pen || 'pencil' : penType;
    penSelect.value = selection && stroke && items.some(item => (item.pen || 'pencil') !== currentPen) ? '' : currentPen;
    let widthIndex = 0;
    for (const el of context.querySelectorAll('[data-width]')) {
      const w = pens[currentPen].widths[widthIndex++];
      el.dataset.width = w;
      el.title = w+' px';
      el.setAttribute('aria-label','笔宽 '+w+' 像素');
      el.setAttribute('aria-pressed', selection ? items.every(item => item.width === +el.dataset.width) : penWidth === +el.dataset.width);
    }
    const cw = context.offsetWidth, ch = context.offsetHeight;
    let left = (width - cw) / 2, top = get('.board-tools').offsetTop + get('.board-tools').offsetHeight + 10;
    const box = groupSelection()?.box ?? boundsOf(edge ? [...items,byId().get(target.from),byId().get(target.to)] : items, byId());
    if (box && width > 650) {
      const pos = screen(box), bottom = pos.y + box.h * camera.zoom;
      left = pos.x + box.w * camera.zoom / 2 - cw / 2;
      if (pos.y - ch - 16 >= top) top = pos.y - ch - 16;
      else if (bottom + ch + 16 <= height - 60) top = bottom + 16;
    }
    context.style.left = clamp(left, 6, width - cw - 6) + 'px';
    context.style.top = clamp(top, 6, height - ch - 6) + 'px';
    if (selection && !editing) tags.update(items,view,context);
  }

  // Text editing shares the canvas origin. At very low zoom the editor stays readable.
  function placeEditor(sceneIndex=byId()) {
    const {input,field}=editing;
    const item=sceneIndex.get(editing.item.id)??editing.item;
    const label = field === 'label', z = clamp(camera.zoom, .85, 4), title = field === 'title';
    const size=textValue(item,'fontSize'), pad=item.kind==='note'?fontPadding(item):12;
    const lineHeight=fontLineHeight(item);
    const w = Math.min(width - 12, label ? Math.max(300,size*6)*z : Math.max(146, item.w * camera.zoom));
    const h = Math.min(height - 12, Math.max((lineHeight+2*pad)*z,label ? 80*z : title ? 46 * z : item.h*camera.zoom));
    const pos = label ? screen(connectionGeometry(item,sceneIndex)?.label ?? world(center())) : screen(item);
    if (label) {pos.x -= w/2; pos.y -= h/2;}
    Object.assign(input.style, {
      backgroundColor: item.kind === 'note'&&!item.plain ? item.color || palette.note : palette.surface,
      color: boardTextInk(item,palette),
      left: clamp(pos.x, 6, width - w - 6) + 'px', top: clamp(pos.y, 6, height - h - 6) + 'px',
      width: w + 'px', height: h + 'px', fontSize: size*z+'px',lineHeight:lineHeight*z+'px',
      padding: Math.max(0,pad*z-2)+'px', fontWeight: textValue(item,'fontWeight'),
      fontStyle:textValue(item,'fontStyle'),fontFamily:boardFonts[textValue(item,'fontFamily')],
      textDecoration:textValue(item,'textDecoration'),textAlign:textValue(item,'textAlign'),
    });
  }
  function finishEditor(cancel = false) {
    if (!editing) return;
    const {item, field, input} = editing;
    if(cancel&&editing.entry&&undo.at(-1)===editing.entry){
      editing=null;input.remove();travel(undo,[]);refresh();return;
    }
    const value = input.value.slice(0, input.maxLength);
    editing = null; input.remove();
    if (!input.readOnly && !cancel && value !== (item[field] ?? '')) {
      const next = board.elements.map(el => el.id === item.id ? {...el, [field]: value} : el);
      if (access()) change(next);
      else {
        // Keep text begun before the permission change available for export only.
        replace({version: 1, elements: next}, selected);
      }
    } else onState();
    refresh(); mark();
  }
  function openEditor(item) {
    if (item?.kind === 'videoLink') { viewer.play(item); return; }
    if (item?.kind === 'media') { viewer.open(item, board.elements); return; }
    if (!editableText(item) || editing) return;
    if (access()) selected = new Set([item.id]);
    const field = item.kind === 'note' ? 'text' : item.kind === 'edge' ? 'label' : 'title';
    const input = document.createElement('textarea');
    input.className = 'board-edit-input';
    input.readOnly = !access();
    input.setAttribute('aria-label', (input.readOnly ? '查看' : '编辑') + ({text:item.plain?'文字':'便签文本',label:'连线说明',title:'分组标题'}[field]));
    input.maxLength = {text:LIMITS.noteText,label:LIMITS.edgeLabel,title:LIMITS.frameTitle}[field];
    input.value = item[field] ?? '';
    editing = {item, input, field};
    get('.board-edit-overlay').append(input);
    placeEditor();
    function type(){
      if(!editing||editing.input!==input||editing.composing)return;
      if(!session.isShared||!access()||input.readOnly){onState();return;}
      const text=input.value.slice(0,input.maxLength);
      if(text===(editing.item[field] ?? ''))return;
      const updated={...editing.item,[field]:text};
      const elements=board.elements.map(el=>el.id===updated.id?updated:el);
      if(editing.entry&&editing.entry===undo.at(-1)){
        editing.entry.after={version:1,elements};replace(editing.entry.after,selected);
      }else{
        change(elements);editing.entry=undo.at(-1);
      }
      editing.item=updated;peers.publish();
    }
    input.addEventListener('compositionstart',()=>{
      if(editing?.input!==input)return;
      editing.composing=true;
      editing.compositionBase=editing.item[field]??'';
    });
    input.addEventListener('compositionend',()=>{
      if(editing?.input!==input)return;
      const latest=editing.item[field]??'';
      if(editing.composing&&session.isShared&&editing.compositionBase!==latest){
        updateTextControl(input,mergeText(editing.compositionBase,latest,input.value));
      }
      editing.composing=false;type();refresh();
    });
    input.addEventListener('input',type);
    input.addEventListener('selectionchange',()=>peers.publish());
    input.addEventListener('scroll',peers.queue);
    input.addEventListener('blur', event => {if(!formatControl(event.relatedTarget))finishEditor();});
    input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.isComposing || e.keyCode === 229) return;
      const command = e.ctrlKey || e.metaKey;
      const shortcut=command&&!e.altKey&&!e.shiftKey&&fontShortcut(e.key.toLowerCase());
      if(shortcut&&access()){e.preventDefault();formatting.toggle(shortcut);return;}
      const save = command && e.key.toLowerCase() === 's';
      if (e.key === 'Escape' || save || (e.key === 'Enter' && (command || (field !== 'text' && !e.shiftKey)))) {
        e.preventDefault(); finishEditor(e.key === 'Escape'); focusCanvas();
        if (save) manualSave();
      }
    });
    input.focus({preventScroll: true});
    if (!input.readOnly) input.select();
    mark();
  }

  const localPoint = e => {
    const rect = canvas.getBoundingClientRect();
    return {x: e.clientX - rect.x, y: e.clientY - rect.y};
  };
  // Pick at rendered coordinates, but only edit the underlying stable IDs.
  const projected = () => projection?.local===board.elements ? projection : null;
  function hit(p,nodesOnly=false) {
    const scene=projected();
    const item=hitTest(scene?.visible??board.elements,p,camera.zoom,{nodesOnly,index:scene?.index??byId()});
    return item&&byId().get(item.id);
  }
  function handleAt(point) {
    if (tool === 'select' && access() && selected.size > 1) {
      const group = groupSelection();
      return group && handles(group.box).find(h=>distance(h,point)*camera.zoom < 10);
    }
    const item = single();
    if (tool === 'select' && access() && item?.kind === 'edge') {
      const path = connectionGeometry(item,byId());
      return path && connectionHandles(path,camera.zoom,item).find(h => distance(h,point)*camera.zoom < 10);
    }
    if (tool === 'select' && access() && sizeable(item))
      return handles(item).find(h => distance(h, point) * camera.zoom < 10);
  }
  function erase(p) {
    // Reuse the projected geometry for the whole interpolated pointer segment.
    const frame=projection?.local===drag.preview?projection:null;
    const targets=frame?.visible??drag.targets??drag.preview;
    const item = hitTest(targets, p, camera.zoom,{index:frame?.index});
    if ((item?.kind === 'stroke' || item?.kind === 'edge') && !drag.protected?.has(item.id)) {
      drag.erased.add(item.id);
      const removed=new Set([item.id]);
      drag.targets=targets===drag.preview?null:removeElements(targets,removed);
      drag.preview = removeElements(drag.preview,removed);
    }
  }
  function onPlay(item, point) {
    return item?.kind === 'videoLink' && distance(point,{x:item.x+item.w/2,y:item.y+item.h/2}) <=
      Math.max(12/camera.zoom,Math.min(item.w,item.h)*.14);
  }
  function updateHover(point) {
    const handle = handleAt(point);
    const item = ['select','edge','eraser'].includes(tool) && !space ? hit(point, tool === 'edge') : null;
    const id = tool === 'eraser' && sizeable(item) ? '' : item?.id || '';
    canvas.style.cursor = space ? '' : handle?.endpoint ? 'crosshair' : handle?.segment != null ? 'move' : handle ? handle.corner + '-resize' :
      tool === 'select' && id ? (access() && !onPlay(item,point) ? 'move' : 'pointer') : '';
    if (hover !== id || source || (tool === 'edge' && id)) { hover = id; pointer = point; mark(); }
  }
  function cancelDrag() {
    if (drag?.mode === 'marquee') selected = drag.previous;
    drag = null; pointers.clear(); hover = ''; canvas.style.cursor = ''; mark();
  }
  function begin(e) {
    if (e.button > 1 || editing) return;
    e.preventDefault();
    focusCanvas(); closePopup();released=null;
    const p = localPoint(e), start = world(p);
    if (viewer.playing() && !space && e.button === 0) viewer.close();
    pointers.set(e.pointerId, p);
    try { canvas.setPointerCapture(e.pointerId); } catch { /* Synthetic pointers have no capture. */ }
    if (pointers.size > 1) {
      if (pointers.size === 2) {
        const [a, b] = pointers.values();
        if (drag?.mode === 'marquee') selected = drag.previous;
        drag = {mode: 'pinch', zoom: camera.zoom, anchor: world(midpoint(a, b)), distance: Math.max(1, distance(a, b))};
        source = ''; mark();
      }
      return;
    }
    hover = '';
    const gesture = {id: e.pointerId, start, p};
    const target = tool === 'select' && !space && !e.button ? hit(start) : null;
    if (!e.shiftKey && !e.metaKey && !e.ctrlKey && onPlay(target,start)) gesture.play = target;
    if (tool === 'pan' || space || e.button === 1 || !access()) {
      drag = {...gesture, mode: 'pan', x: camera.x, y: camera.y};
    } else if (tool === 'select') {
      const handle = handleAt(start), item = target, additive = e.shiftKey || e.ctrlKey || e.metaKey;
      if (handle?.endpoint) drag = {...gesture, mode:'reconnect', item:single(), endpoint:handle.endpoint};
      else if (handle?.segment != null) {
        const edge = single(), path = connectionGeometry(edge,byId());
        drag = {...gesture, mode:'route', item:edge, path, ...beginEdgeRoute(edge,path,handle.segment)};
      } else if (handle && selected.size > 1) {
        drag = {...gesture, mode:'scale', scale:beginScale(board.elements,groupSelection(),handle.corner)};
        canvas.style.cursor = handle.corner + '-resize';
      } else if (handle) drag = {...gesture, mode: 'resize', item: single(), corner: handle.corner};
      else if (item) {
        if (additive) {
          selected = new Set(selected);
          if (selected.has(item.id)) selected.delete(item.id); else selected.add(item.id);
        } else if (!selected.has(item.id)) selected = new Set([item.id]);
        if (selected.has(item.id) && item.kind !== 'edge') drag = {...gesture, mode: 'move', item};
      } else {
        drag = {...gesture, mode: 'marquee', previous: selected, additive};
        if (!additive) selected = new Set();
      }
    } else if (tool === 'edge') {
      const target = hit(start, true);
      if (target) {
        drag = {...gesture, mode: 'edge', hadSource: !!source};
        if (!source) {source = target.id;sourcePort = pinAt(target,start,camera.zoom);}
        pointer = start; hover = target.id;
      } else source = '';
    } else if (tool === 'stroke') {
      const samples = [[clamp(start.x,-LIMITS.coordinate,LIMITS.coordinate),clamp(start.y,-LIMITS.coordinate,LIMITS.coordinate),e.pressure || .5]];
      const stroke = {id: newId(), kind:'stroke', points:samples, color:ink, pen:penType, width:penWidth};
      const options = {mode:smoothing.value,zoom:camera.zoom,pen:penType,width:penWidth};
      drag = {...gesture, mode:'stroke', stroke, samples, options, preview:[...board.elements,stroke]};
    } else if (tool === 'eraser') {
      drag = {...gesture, mode: 'eraser', erased:new Set(), preview: board.elements};
      erase(start);
    } else drag = {...gesture, mode: tool};
    mark();
  }
  function previewLink(point, moved) {
    drag.preview = drag.pathPoints = drag.patch = null;
    hover = '';
    if (!moved) return;
    const {item, endpoint} = drag;
    let patch;
    if (endpoint) {
      pointer = point;
      const target = hit(point,true);
      if (!target) {
        const path = connectionGeometry(item,byId());
        drag.pathPoints = [endpoint === 'from' ? path.end : path.start,point];
        return;
      }
      hover = target.id;
      patch = {[endpoint]:target.id, [endpoint === 'from' ? 'sourcePort' : 'targetPort']:nearestPort(boardNode(target),point)};
    } else patch = edgeRoutePatch(item,drag.path,drag,point);
    const preview = {...item,...patch};
    drag.patch = patch;
    drag.preview = board.elements.map(el => el.id === item.id ? preview : el);
    drag.pathPoints = connectionPoints(connectionGeometry(preview,byId()));
  }
  function move(e) {
    const p = localPoint(e), point = world(p);
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
    if (drag?.mode === 'pinch') {
      const [a, b] = pointers.values();
      if (b) zoomAt(midpoint(a, b), drag.zoom * distance(a, b) / drag.distance, drag.anchor);
      return;
    }
    if (!drag) { if (!pointers.size) updateHover(point); return; }
    if (drag.id !== e.pointerId) return;
    const {mode, start} = drag;
    if (drag.play && distance(p,drag.p) > 4) drag.play = null;
    if (drag.play && ['pan','move'].includes(mode)) return;
    const dx = Math.round(point.x - start.x), dy = Math.round(point.y - start.y);
    if (mode === 'pan') {
      camera.x = drag.x + p.x - drag.p.x;
      camera.y = drag.y + p.y - drag.p.y;
    } else if (mode === 'frame') {
      drag.draft = rectangle(start, point);
    } else if (mode === 'edge') {
      pointer = point; hover = hit(point, true)?.id || '';
      const node = byId().get(source);
      const targetPort = pinAt(byId().get(hover),point,camera.zoom);
      if (node && canConnect(source,hover,sourcePort,targetPort)) {
        const link = {from:source,to:hover,sourcePort,targetPort,lineType:'auto'};
        drag.pathPoints = hover ? connectionPoints(connectionGeometry(link,byId())) : [drag.start,point];
      } else drag.pathPoints = null;
    } else if (mode === 'route' || mode === 'reconnect') {
      previewLink(point,distance(p,drag.p)>4);
    } else if (mode === 'move') {
      const align = !e.altKey && selected.size === 1 && sizeable(drag.item) && (dx || dy);
      const result = align ? snapMove(drag.item, board.elements, dx, dy, camera.zoom) : {dx, dy};
      drag.delta={dx:result.dx,dy:result.dy};drag.guides = result.guides;
      drag.preview = moveElements(board.elements, selected, result.dx, result.dy);
    } else if (mode === 'scale') {
      drag.delta = {dx:point.x-start.x,dy:point.y-start.y};
      drag.scaled = scaleElements(board.elements,drag.scale,drag.delta.dx,drag.delta.dy);
      drag.preview = drag.scaled.elements;
    } else if (mode === 'resize') {
      const item = resizeBox(drag.item, drag.corner, dx, dy);
      drag.bounds={x:item.x,y:item.y,w:item.w,h:item.h};
      drag.preview = item === drag.item ? board.elements : board.elements.map(el => el.id === item.id ? item : el);
    } else if (mode === 'marquee' && (drag.marquee || p.x !== drag.p.x || p.y !== drag.p.y)) {
      const rect = drag.marquee = rectangle(start, point);
      selected = new Set(drag.additive ? drag.previous : []);
      const scene=projected(),index = scene?.index??byId();
      for (const item of scene?.visible??board.elements) if (marqueeIntersects(item, rect, index)) selected.add(item.id);
    } else if (mode === 'eraser') {
      const steps = Math.ceil(distance(p, drag.p) / 5);
      for (let i = 1; i <= steps; i++) erase(world({
        x: drag.p.x + (p.x - drag.p.x) * i / steps,
        y: drag.p.y + (p.y - drag.p.y) * i / steps,
      }));
      drag.p = p;
    }
    else if (mode === 'stroke') {
      for (const sample of e.getCoalescedEvents?.() ?? []) {
        sampleInk(drag,point.x+(sample.clientX-e.clientX)/camera.zoom,
          point.y+(sample.clientY-e.clientY)/camera.zoom,sample.pressure,false);
      }
      sampleInk(drag,point.x,point.y,e.pressure,e.type==='pointerup');
    }
    mark();
  }
  function finish(e) {
    if (!pointers.has(e.pointerId)) return;
    if (drag?.id === e.pointerId) move(e);
    pointers.delete(e.pointerId);
    if (drag?.mode === 'pinch' && pointers.size) return;
    const gesture = drag;
    drag = null; hover = ''; canvas.style.cursor = '';
    if (gesture?.play && ['pan','move'].includes(gesture.mode)) viewer.play(gesture.play);
    if (gesture && access()) {
      const {mode, draft, preview, stroke, start, item} = gesture;
      if (gesture.patch) updateEdge(item,gesture.patch);
      if (mode === 'note') addNote(world(localPoint(e)));
      if (mode === 'text') addNote(world(localPoint(e)),true,true);
      if (mode === 'stroke') {
        inkProcessor.update(gesture,true);
        change(assignFrames(preview, new Set([stroke.id])));
      }
      if (mode === 'eraser') change(preview);
      if (mode === 'scale' && preview) change(preview);
      if ((mode === 'resize' || mode === 'move') && preview && preview !== board.elements) {
        const ids = mode === 'resize' && item?.kind === 'frame' ? frameContents(preview, item.id) : selected;
        change(assignFrames(preview, ids));
      }
      if (mode === 'move' && item.mime === 'image/gif' && selected.size === 1 && preview === board.elements) viewer.play(item);
      if (mode === 'frame') {
        const box = draft && draft.w >= 40 && draft.h >= 40 ? draft
          : {x: start.x - 170, y: start.y - 120, w: 340, h: 240};
        const frame = {id: newId(), kind: 'frame', x: coord(box.x), y: coord(box.y),
          w: Math.min(LIMITS.frameNoteSize, Math.round(box.w)), h: Math.min(LIMITS.frameNoteSize, Math.round(box.h)), title: '分组'};
        const next = [...board.elements, frame];
        change(assignFrames(next, frameContents(next, frame.id)), new Set([frame.id]));
        setTool('select');
      }
      if (mode === 'edge') {
        const point = world(localPoint(e)), target = hit(point,true), to = target?.id;
        const targetPort = pinAt(target,point,camera.zoom);
        if (to && source && canConnect(source,to,sourcePort,targetPort)) {
          const edge = {id: newId(), kind: 'edge', from: source, to, lineType:'auto'};
          if (sourcePort !== 'auto') edge.sourcePort = sourcePort;
          if (targetPort !== 'auto') edge.targetPort = targetPort;
          change([...board.elements, edge], new Set([edge.id])); setTool('select');
        } else if (gesture.hadSource || !to) source = '';
      }
    }
    if(session.isShared && gesture?.preview && saves.isDirty() && ['move','resize','eraser'].includes(gesture.mode))released=gesture;
    if (refreshDue) refresh();
    mark();
  }
  function frameContents(elements, id) {
    const frame = elements.find(el => el.id === id);
    return new Set(elements.filter(el => {
      if (el.kind === 'edge' || el.kind === 'frame') return false;
      const box = boxOf(el);
      return el.parentId === id || (box.x >= frame.x && box.y >= frame.y &&
        box.x + box.w <= frame.x + frame.w && box.y + box.h <= frame.y + frame.h);
    }).map(el => el.id));
  }
  canvas.addEventListener('pointerdown', begin);
  canvas.addEventListener('pointermove', e=>{move(e);peers.point(world(localPoint(e)));});
  canvas.addEventListener('pointerup', finish);
  for (const event of ['pointercancel', 'lostpointercapture']) canvas.addEventListener(event, e => {
    if (pointers.has(e.pointerId)) { cancelDrag(); source = ''; refresh(); }
  });
  canvas.addEventListener('pointerleave', () => { peers.point(null);hover = ''; mark(); });
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    if (!drag && e.deltaY) zoomAt(localPoint(e), camera.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
  }, {passive: false});
  canvas.addEventListener('dblclick', e => {
    if (tool !== 'select' || drag || importing) return;
    const point = world(localPoint(e)), item = hit(point);
    if (!item && access()) addNote(point, true);
    else openEditor(item);
  });

  function showPopup(key) {
    popup = popup === key ? '' : key;
    get('.board-export').hidden = popup !== 'export';
    get('.board-shortcuts').hidden = popup !== 'help';
    tags.toggle(popup === 'tags');
    for (const name of ['export', 'help','tags']) action(name).setAttribute('aria-expanded', name === popup);
    mark();
  }
  function closePopup() { if (popup) showPopup(''); }
  function focusMode(enable) {
    host.classList.toggle('board-focused', enable);
    toggleFocus(action('focus'), enable);
    if (enable && selected.size) {measure();fitSelection();}
  }
  const manualSave = () => saves.save().catch(() => { /* The save controller reports the actual failure. */ });
  function exportNames() {
    try {
      const {page, resource} = live();
      return {title: page?.title || resource.name, name: resource.name};
    } catch {
      return {title: initial.page?.title || initial.resource.name, name: initial.resource.name};
    }
  }
  function download(blob, extension) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = fileName(exportNames().title) + '.' + extension;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  function exportJSON() {
    finishEditor();
    const json = exportStandaloneResource({type: 'visualBoard', name: exportNames().name, board});
    download(new Blob([json], {type: 'application/json'}), 'wenshu-resource.json');
  }
  function run(key, button) {
    if (drag && key !== 'cancel-import') return;
    if (key === 'help' || key === 'export' || (key === 'tags' && access())) { showPopup(key); return; }
    closePopup();
    if (key === 'grid') { grid = !grid; mark(); }
    if (key === 'focus') focusMode(!hasFocusMode());
    if (key === 'json') exportJSON();
    if (key === 'png' && !exporting) {
      exporting = true; mark();
      boardPNG(board.elements, scene.media).then(blob => { if (!disposed) download(blob, 'png'); })
        .catch(error => { if (!disposed) toast(error.message, 'error'); })
        .finally(() => { exporting = false; mark(); });
    }
    if (key === 'cancel-import') importing?.controller.abort();
    if (key === 'fit') fitSelection();
    if (key === 'in' || key === 'out' || key === 'reset') zoomAt(center(), key === 'reset' ? 1 : camera.zoom * (key === 'in' ? 1.25 : .8));
    if (button?.dataset.tool) setTool(key);
    if (!access()) return;
    if (key === 'media') get('.board-files').click();
    if (key === 'view') openEditor(single());
    if (key === 'play') viewer.play(single());
    if (key === 'stop') viewer.close();
    if (key === 'retry') manualSave();
    if (key === 'undo') travel(undo, redo);
    if (key === 'redo') travel(redo, undo);
    if (key === 'delete') remove();
    if (key === 'duplicate') duplicate();
    if (key === 'edit') openEditor(single());
    if (key === 'reverse-edge' && single()?.kind === 'edge') {
      const edge = single();
      updateEdge(edge, {from:edge.to,to:edge.from,sourcePort:edge.targetPort ?? 'auto',targetPort:edge.sourcePort ?? 'auto',
        ...(edge.curveControls ? {curveControls:edge.curveControls.slice().reverse()} : {}),
        ...(edge.waypoints ? {waypoints:edge.waypoints.slice().reverse()} : {})});
    }
    if (key === 'reset-edge') updateEdge(single(),{bend:null,curveControls:null,waypoints:[]});
    if (key === 'color') styleElements('color', button.dataset.color);
    if (key === 'width') styleElements('width', Number(button.dataset.width));
    if (key === 'quick' && !board.elements.length) addNote(world(center()), true);
    if ((key === 'ideas' || key === 'tasks') && !board.elements.length) {
      change(template(key, newId)); fit();
    }
  }
  view.addEventListener('click', e => {
    const button = e.target.closest('button[data-board]');
    if (!button || button.disabled) return;
    if(!editing||!formatControl(button))focusCanvas();
    run(button.dataset.board, button);
  });
  const bindings = new AbortController(), signal = bindings.signal;
  document.addEventListener('wenshu:themechange', () => {
    palette = boardPalette(document.documentElement);
    mark();
  }, {signal});
  document.addEventListener('pointerdown', e => {
    if (popup && (!view.contains(e.target) || (popup === 'tags' && !e.target.closest('.board-tags,[data-board="tags"]')))) closePopup();
  }, {signal});
  const importPanel = get('.board-import');
  async function addFiles(files, point = world(center())) {
    if (!files.length || drag) return;
    if (!access()) { toast(importing ? '请等当前导入完成。' : '当前没有编辑权限。', 'error'); return; }
    if (files.length + board.elements.length > LIMITS.elements) {
      toast('白板还可添加 ' + (LIMITS.elements - board.elements.length) + ' 个元素，请减少所选文件。', 'error'); return;
    }
    closePopup(); finishEditor(); setTool('select'); focusCanvas();
    const controller = new AbortController();
    const added = [];
    const distance = 122 * Math.sqrt(files.length);
    importing = {controller, preview: board.elements};
    importPanel.hidden = false;
    const progress = importPanel.querySelector('progress');
    const onProgress = ({processed, total, waiting}) => {
      progress.max = total; progress.value = processed;
      importPanel.querySelector('span').textContent = (waiting ? '达到上传频率限制，等待重试' : '正在导入媒体') + '  ' + processed + ' / ' + total;
    };
    onProgress({processed: 0, total: files.length}); onState(); mark();
    const check = () => {
      if (disposed || !session.writable || !sameSession()) throw new Error('工程或编辑权限已改变，已停止导入。');
      live();
    };
    try {
      await saves.save();
      if (saves.isBusy() || saves.isDirty()) throw new Error('请等白板保存确认后再导入。');
      const result = await importBoardFiles({files, session, signal: controller.signal, check, makeId: newId,
        origin: {x: point.x - distance, y: point.y - distance}, onProgress,
        onBatch(batch) {
          added.push(...batch);
          importing.preview = board.elements.concat(added);
          if (!board.elements.length) fit(importing.preview);
          mark();
        },
      });
      if (result.failed) toast('已添加 ' + result.added + ' 个，未导入 ' + result.failed + ' 个。' + result.errors.join(' / '), 'error');
    } catch (error) {
      if (!disposed) toast(controller.signal.aborted ? '已停止导入，保留已完成的 ' + added.length + ' 个元素。' : error.message, 'error');
    } finally {
      importing = null;
      if (!disposed) {
        importPanel.hidden = true;
        cancelDrag();
        if (added.length && access()) {
          const empty = !board.elements.length;
          const ids = new Set(added.map(el => el.id));
          const next = assignFrames(board.elements.concat(added), ids);
          change(next, added.length === 1 ? ids : new Set());
          if (empty) fit();
          else if (added.length > 1) fit(added);
        }
        refresh(); onState(); mark();
      }
    }
  }
  const input = get('.board-files'), dropping = get('.board-dropping');
  input.addEventListener('change', () => {
    const files = [...input.files]; input.value = ''; void addFiles(files);
  });
  view.addEventListener('dragover', e => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault(); e.stopPropagation();
    e.dataTransfer.dropEffect = access() ? 'copy' : 'none';
    dropping.hidden = !access();
  });
  view.addEventListener('dragleave', e => { if (!view.contains(e.relatedTarget)) dropping.hidden = true; });
  view.addEventListener('drop', e => {
    dropping.hidden = true;
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault(); e.stopPropagation();
    void addFiles([...e.dataTransfer.files], world(localPoint(e)));
  });
  document.addEventListener('paste', e => {
    if (e.defaultPrevented || editing || !access() || document.querySelector('dialog[open]') ||
        (e.target !== document.body && !view.contains(e.target))) return;
    const files = [...(e.clipboardData?.files || [])].filter(file => /^(image|video)\//.test(file.type));
    if (files.length) { e.preventDefault(); void addFiles(files); return; }
    if (drag || e.target.isContentEditable || e.target.closest?.('input,textarea,select')) return;
    const data = e.clipboardData;
    const video = parseBoardVideo(data?.getData('text/plain').trim()) ||
      parseBoardVideo(data?.getData('text/uri-list').split(/\r?\n/).find(line => line && !line.startsWith('#'))?.trim());
    if (!video) return;
    e.preventDefault();
    closePopup(); setTool('select'); focusCanvas();
    const point = world(center());
    let x = coord(point.x-200), y = coord(point.y-112);
    const occupied = new Set(board.elements.filter(item => item.kind === 'videoLink').map(item => item.x+','+item.y));
    for (let i=0; i<5 && occupied.has(x+','+y); i++) { x=coord(x+32); y=coord(y+32); }
    const item = {kind:'videoLink',id:newId(),url:video.url,x,y,w:400,h:225};
    const ids = new Set([item.id]);
    change(assignFrames([...board.elements,item],ids),ids);
  }, {signal});
  document.addEventListener('visibilitychange', () => { if (document.hidden) viewer.close(); }, {signal});
  function keyDown(e) {
    if (e.key === 'Escape' && viewer.playing()) { viewer.close(); focusCanvas(); e.preventDefault(); return; }
    if (e.target.matches?.('video,input,textarea,select') || e.target.closest?.('.author-toggle,.author-panel,.board-tags') || e.isComposing || e.defaultPrevented || e.altKey || editing || document.querySelector('dialog[open]')) return;
    if (e.target !== document.body && !view.contains(e.target)) return;
    const key = e.key.toLowerCase(), command = e.metaKey || e.ctrlKey;
    const selectedTool = TOOLS.find(([, , shortcut]) => shortcut.toLowerCase() === key);
    if (key === 'escape') {
      if (popup) closePopup();
      else if (drag?.mode === 'marquee' || drag?.mode === 'scale') { cancelDrag(); refresh(); }
      else if (drag || source || tool !== 'select' || selected.size) {
        cancelDrag(); selected = new Set(); setTool('select'); refresh();
      } else if (hasFocusMode()) focusMode(false);
      else { starter = false; mark(); }
    } else if (drag) return;
    else if (command && key === 's') manualSave();
    else if (command&&!e.shiftKey&&fontShortcut(key)&&access()&&textTargets().length) formatting.toggle(fontShortcut(key));
    else if (command && (key === 'z' || key === 'y')) run(key === 'y' || e.shiftKey ? 'redo' : 'undo');
    else if (command && key === 'a' && access()) {
      setTool('select'); selected = new Set(board.elements.map(item => item.id)); mark();
    } else if (command && key === 'd' && selected.size) run('duplicate');
    else if (key === '0' || key === '·') run('reset');
    else if (command) return;
    else if (selectedTool) { setTool(selectedTool[0]); focusCanvas(); }
    else if (key === '1') run('fit');
    else if (key === '?' || key === '？') run('help');
    else if (key === '+' || key === '=') run('in');
    else if (key === '-') run('out');
    else if (key === ' ' && !e.target.closest('button')) { space = true; canvas.style.cursor = ''; mark(); }
    else if (key === 'delete' || key === 'backspace') run('delete');
    else if (key === 'enter' && !e.target.closest('button') && single()) openEditor(single());
    else if (directions[e.key] && selected.size && access()) {
      const [x, y] = directions[e.key], amount = e.shiftKey ? 10 : 1;
      const moved = moveElements(board.elements, selected, x * amount, y * amount);
      if (moved !== board.elements) change(assignFrames(moved, selected));
    } else return;
    e.preventDefault();
  }
  document.addEventListener('keydown', keyDown, {capture: true, signal});
  window.addEventListener('keyup', e => { if (e.key === ' ') { space = false; mark(); } }, {signal});
  window.addEventListener('blur', () => { space = false; cancelDrag(); refresh(); }, {signal});
  window.addEventListener('resize', measure, {signal});

  // Keep a deleted label's unsent text accessible without freezing the
  // canvas or implicitly recreating an item another person removed.
  function retainText(value) {
    const bar=document.createElement('div');
    bar.className='board-removed-text';
    bar.innerHTML='<span>原元素已删除</span><textarea readonly aria-label="已删除元素的文字"></textarea><button class="button small outline">另存为便签</button><button class="button small quiet">关闭</button>';
    bar.querySelector('textarea').value=value;
    const [save,close]=bar.querySelectorAll('button');
    save.onclick=()=>{
      if(!access()){toast('当前无法编辑，可以复制文字。');return;}
      const {x,y}=world(center()),id=newId();
      if(change([...board.elements,{kind:'note',id,x:coord(x-110),y:coord(y-79),w:220,h:158,text:value}],new Set([id])))bar.remove();
    };
    close.onclick=()=>bar.remove();
    stage.append(bar);
  }
  let lastCollaborativeDraw=-Infinity;
  function adoptBoard(updated){
    if(disposed)return;
    if(!session.isShared){viewer.close();undo.length=redo.length=0;selected=new Set();}
    const first=!board.elements.length,items=new Map(updated.elements.map(e=>[e.id,e]));
    if(viewer.playing()&&!items.has(viewer.playing()))viewer.close();
    if (drag?.mode === 'route' || drag?.mode === 'reconnect') {
      const latest = items.get(drag.item.id);
      if (!sameBoardValue(latest,drag.item)) {
        cancelDrag();toast('协作者已修改这条连线，请重新调整。');
      } else {
        drag.item = latest;
        if (drag.preview) drag.preview = updated.elements.map(el => el === latest ? {...el,...drag.patch} : el);
      }
    } else if (drag?.mode === 'scale') {
      const group = scaleGroup(updated.elements,selected);
      const previous = byId();
      if (!group || group.ids.size !== drag.scale.ids.size ||
          [...group.ids].some(id=>!drag.scale.ids.has(id) || !sameBoardValue(previous.get(id),items.get(id)))) {
        cancelDrag();toast('选区内容已更新，请重新缩放。');
      } else if (drag.delta) {
        drag.scaled = scaleElements(updated.elements,drag.scale,drag.delta.dx,drag.delta.dy);
        drag.preview = drag.scaled.elements;
      }
    } else if(drag?.mode==='stroke'){
      drag.preview=[...updated.elements,drag.stroke];
    } else if(drag?.mode==='eraser'){
      // Only remove items touched by the pointer, never a whole stale
      // snapshot. Another user's new ink is visible immediately.
      const protectedIds=protectedBoardRemovals(board.elements,updated.elements,drag.erased);
      for(const id of drag.erased)if(!items.has(id)||protectedIds.has(id))drag.erased.delete(id);
      if(protectedIds.size){
        drag.protected??=new Set();
        for(const id of protectedIds)drag.protected.add(id);
        toast('已保留协作者刚修改的元素和相关连线。');
      }
      drag.targets=null;
      drag.preview=drag.erased.size?removeElements(updated.elements,drag.erased):updated.elements;
    } else if(drag?.mode==='move'||drag?.mode==='resize'){
      const latest=items.get(drag.item.id);
      if(!latest||latest.kind!==drag.item.kind)cancelDrag();
      else{
        drag.item=latest;
        if(drag.mode==='move'&&drag.delta)drag.preview=moveElements(updated.elements,selected,drag.delta.dx,drag.delta.dy);
        if(drag.mode==='resize'&&drag.bounds)drag.preview=updated.elements.map(el=>el===latest?{...el,...drag.bounds}:el);
      }
    }
    if(editing){
      const {input,item,field,entry}=editing,next=items.get(item.id);
      if(!next){
        const keep=input.value&&(entry||draftChanged()||editing.composing);
        editing=null;input.remove();
        if(keep)retainText(input.value);else toast('这项内容已被协作者删除。');
        if(entry&&undo.at(-1)===entry)undo.pop();
      }else{
        if(entry&&entry===undo.at(-1)){
          const original=entry.board.elements.find(el=>el.id===item.id);
          const prior=mergeText(item[field] ?? '',next[field] ?? '',original[field] ?? '');
          entry.after=updated;
          entry.board={version:1,elements:updated.elements.map(el=>el.id===item.id?{...next,[field]:prior}:el)};
        }
        if(!editing.composing)updateTextControl(input,next[field] ?? '');
        editing.item=next;
      }
    }
    board=updated;selected=new Set([...selected].filter(id=>items.has(id)));
    if(!items.has(hover))hover='';
    if(!items.has(source))source='';
    if(first)fit();
    // Draw an isolated remote commit in this task. Bursts, active gestures
    // and expensive scenes still coalesce at the next animation frame.
    const now=performance.now();
    if(session.isShared&&!drag&&!importing&&!document.hidden&&board.elements.length<=512&&now-lastCollaborativeDraw>=16){
      lastCollaborativeDraw=now;
      if(raf)cancelAnimationFrame(raf);
      render();
    }else mark();
  }
  function refresh() {
    if (disposed) return;
    let valid = true;
    try { live(); } catch { valid = false; }
    if (valid) authors.refresh();
    else authors.close();
    const enabled = valid && !!session.writable;
    const accessChanged=writable!==enabled;
    if (accessChanged) {
      writable = enabled; cancelDrag(); setTool('select'); selected = new Set();
      if (!enabled && editing) finishEditor();
    }
    // Project remote edits through an active gesture instead of holding the
    // entire board until pointer-up. Never interrupt text composition.
    refreshDue = !!(importing || (!session.isShared&&(drag||editing)));
    if (refreshDue) return;
    const updated = saves.refresh();
    if (updated) adoptBoard(updated);
    else if(accessChanged)mark();
  }
  measure(); mark();
  const save = () => { finishEditor(); return saves.save(); };
  return {
    kind: 'board', sendPresence:()=>peers.publish(true),renderPeers:peers.queue, pageId, resourceId, projectId: origin.projectId, container, sameSession, refresh, exportJSON,
    isInteracting: () => !disposed && !!(drag || editing),
    isDirty: () => !disposed && (draftChanged() || saves.isDirty()),
    isImporting: () => !!importing,
    isBusy: () => !!importing || saves.isBusy(), save, flushSave: save,
    canLeave() {
      if (disposed) return true;
      finishEditor();
      if (importing) { toast('正在导入媒体，请等待完成或取消导入。'); return false; }
      if (saves.isBusy()) { toast('正在保存白板，请等待完成后离开。'); return false; }
      return !saves.isDirty() || confirmLeave('白板尚未保存。离开会丢弃当前修改，是否仍要离开？');
    },
    destroy() {
      if (disposed) return;
      disposed = true;
      inkProcessor.destroy();
      authors.destroy();
      peers.destroy();bindings.abort(); observer.disconnect(); cancelAnimationFrame(raf);
      importing?.controller.abort(); viewer.destroy(); scene.destroy();
      saves.destroy(); editing = null; host.classList.remove('board-focused'); view.remove();
    },
  };
}
