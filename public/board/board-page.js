import {VISUAL_BOARD_LIMITS as LIMITS} from '../core/visual-board.js';
import {makeId} from '../core/graph.js';
import {resolveTypedPage} from '../core/typed-pages.js';
import {exportStandaloneResource} from '../resource-import.js';
import {captureResourceSession, matchesResourceSession} from '../resource-actions.js';
import {commitAutomation} from '../automation-session.js';
import {fileName, toast} from '../wiki-ui.js';
import {boundsOf, boxOf, edgePath, hitTest, removeElements} from './board-geometry.js';
import {assignFrames, duplicateElements, moveElements, snapMove} from './board-selection.js';
import {createBoardScene} from './board-scene.js';
import {createBoardViewer, playable} from './board-viewer.js';
import {importBoardFiles} from './board-import.js';
import {boardPNG, drawBoard, handles, INKS, NOTE_COLORS, noteInk} from './board-render.js';
import {boardControls, TOOLS, template, toggleFocus} from './board-controls.js';
import {boardPresence} from './board-peers.js';
import {mergeBoard,mergeText,updateTextControl} from '../collaboration.js';
import {createBoardSave} from './board-save.js';

const newId = () => makeId('el');
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const coord = v => clamp(Math.round(v), -LIMITS.coordinate, LIMITS.coordinate);
const textItem = el => el?.kind === 'note' || el?.kind === 'frame';
const sizeable = el => textItem(el) || el?.kind === 'media';
const rectangle = (a, b) => ({x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y)});
const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const midpoint = (a, b) => ({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2});
const directions = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};

function resizeBox(item, corner, dx, dy) {
  let w = clamp(item.w + (corner.includes('w') ? -dx : dx), 40, LIMITS.frameNoteSize);
  let h = clamp(item.h + (corner.includes('n') ? -dy : dy), 40, LIMITS.frameNoteSize);
  if (item.kind === 'media') {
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
  let tool = 'select', source = '', pointer = null, ink = INKS[0], penWidth = 4, paper = NOTE_COLORS[0];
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
  const viewer = createBoardViewer({session, sameSession, stage, mark});
  const context = get('.board-context'), hint = get('.board-hint');
  const host = container.closest('.board-page-view') || view;
  const focusCanvas = () => canvas.focus({preventScroll: true});
  const hasFocusMode = () => host.classList.contains('board-focused');
  const find = id => board.elements.find(el => el.id === id);
  const single = () => selected.size === 1 ? find(selected.values().next().value) : null;
  const access = () => !importing && writable && session.writable && sameSession();
  const draftChanged = () => !!editing && editing.input.value !== editing.item[editing.field];
  const saves = createBoardSave({session, resourceId, initialBoard: board, live, persist,
    collaborative:session.isShared, delay:session.isShared?140:600, onMerged:adoptBoard,
    onState() { onState(); mark(); },
    onMessage(text, error) { saveError = error; onMessage(text, error); mark(); },
  });

  // Immutable snapshots share unaffected elements. Pointer previews never enter history or autosave.
  function replace(next, ids) {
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
      replace(next,new Set([...state.selected].filter(id=>ids.has(id))));
    }catch(error){toast(error.message,'error');}
  }
  function setTool(next) {
    if (!access() && !['select','pan'].includes(next)) return;
    tool = next; source = hover = ''; pointer = null;
    canvas.style.cursor = ''; viewer.close();
    if (next === 'select') starter = true;
    if (next !== 'select') selected = new Set();
    mark();
  }
  function addNote(point, edit = false) {
    const w = 220, h = 158;
    const note = {id: newId(), kind: 'note', x: coord(point.x - w / 2), y: coord(point.y - h / 2), w, h, text: '便签', color: paper};
    const ids = new Set([note.id]);
    if (!change(assignFrames([...board.elements, note], ids), ids)) return;
    setTool('select');
    if (edit) openEditor(note);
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
  function styleElements(key, value) {
    const targets = tool === 'select' ? board.elements.filter(el => selected.has(el.id)) : [];
    const kind = targets[0]?.kind || tool;
    if (key === 'width') penWidth = value;
    else if (kind === 'note') paper = value;
    else ink = value;
    if (targets.some(el => (el[key] ?? NOTE_COLORS[0]) !== value)) {
      change(board.elements.map(el => selected.has(el.id) ? {...el, [key]: value} : el));
    }
    mark();
  }

  // Camera coordinates and toolbar positions are CSS pixels, independent of backing resolution.
  const camera = {x: 0, y: 0, zoom: 1};
  let width = 0, height = 0;
  const world = ({x, y}) => ({x: (x - camera.x) / camera.zoom, y: (y - camera.y) / camera.zoom});
  const screen = ({x, y}) => ({x: x * camera.zoom + camera.x, y: y * camera.zoom + camera.y});
  const peers=boardPresence({stage,session,pageId,resourceId,camera,screen,get:()=>({editing,drag,selected})});
  const center = () => ({x: width / 2, y: height / 2});
  function zoomAt(point, zoom, anchor = world(point)) {
    camera.zoom = clamp(zoom, .001, 4);
    camera.x = point.x - anchor.x * camera.zoom;
    camera.y = point.y - anchor.y * camera.zoom;
    mark();
  }
  function fit(elements = board.elements) {
    const bounds = boundsOf(elements);
    if (!bounds) { Object.assign(camera, {x: 0, y: 0, zoom: 1}); mark(); return; }
    zoomAt(center(), Math.min(1, Math.max(40, width - 88) / bounds.w, Math.max(40, height - 200) / bounds.h),
      {x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2});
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
    const frame = scene.prepare(drag?.preview || importing?.preview || board.elements, camera, width, height, dpr);
    drawBoard(ctx, frame.elements, zoom, {guides: drag?.guides, index: frame.index, paintMedia: frame.paintMedia,
      selected, hover, source, pointer, draft: drag?.draft,
      marquee: drag?.marquee, canResize: access() && tool === 'select' && !editing, erasing: tool === 'eraser'});
    viewer.place(frame.index, camera, width, height);
    renderControls();
    if (editing) placeEditor();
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
    action('out').disabled = camera.zoom <= .001;
    action('in').disabled = camera.zoom >= 4;
    action('reset').textContent = (camera.zoom < .01 ? (camera.zoom * 100).toFixed(1) : Math.round(camera.zoom * 100)) + '%';
    for (const [id] of TOOLS) {
      action(id).classList.toggle('active', tool === id);
      action(id).setAttribute('aria-pressed', tool === id);
    }
    const tip = tool === 'edge' ? (source ? '选择连接终点' : '选择便签、媒体或分组框作为起点')
      : tool === 'eraser' ? '拖动擦除笔画和连线' : tool === 'frame' ? '拖动绘制分组框' : '';
    hint.hidden = !tip || !!drag;
    if (hint.textContent !== tip) hint.textContent = tip;
    const selection = tool === 'select' && selected.size > 0;
    context.hidden = !canWrite || !!editing || !!drag || (!selection && !['note', 'stroke'].includes(tool));
    if (context.hidden) return;
    const items = selection ? board.elements.filter(item => selected.has(item.id)) : [];
    const all = kind => selection ? items.every(item => item.kind === kind) : tool === kind;
    const note = all('note'), stroke = all('stroke');
    get('.board-note-colors').hidden = !note;
    get('.board-ink-colors').hidden = get('.board-widths').hidden = !stroke;
    get('.board-selection-actions').hidden = !selection;
    const target = single();
    action('edit').hidden = !textItem(target);
    action('view').hidden = target?.kind !== 'media';
    action('play').hidden = !playable(target) || !!viewer.playing();
    action('stop').hidden = !viewer.playing();
    action('duplicate').hidden = all('edge');
    get('.board-selection-count').textContent = items.length > 1 ? '已选 ' + items.length : '';
    for (const el of context.querySelectorAll('[data-color]')) {
      const active = selection ? items.every(item => (item.color || NOTE_COLORS[0]).toLowerCase() === el.dataset.color)
        : el.dataset.color === (note ? paper : ink);
      el.setAttribute('aria-pressed', active);
    }
    for (const el of context.querySelectorAll('[data-width]')) {
      el.setAttribute('aria-pressed', selection ? items.every(item => item.width === +el.dataset.width) : penWidth === +el.dataset.width);
    }
    const cw = context.offsetWidth, ch = context.offsetHeight;
    let left = (width - cw) / 2, top = get('.board-tools').offsetTop + get('.board-tools').offsetHeight + 10;
    const box = boundsOf(items);
    if (box && width > 650) {
      const pos = screen(box), bottom = pos.y + box.h * camera.zoom;
      left = pos.x + box.w * camera.zoom / 2 - cw / 2;
      if (pos.y - ch - 16 >= top) top = pos.y - ch - 16;
      else if (bottom + ch + 16 <= height - 60) top = bottom + 16;
    } else if (!box && items.length === 1 && width > 650) {
      const curve = edgePath(items[0], new Map(board.elements.map(item => [item.id, item])));
      if (curve) {
        const pos = screen(midpoint(midpoint(curve.start, curve.end), curve.control));
        left = pos.x - cw / 2; top = Math.max(top, pos.y - ch - 20);
      }
    }
    context.style.left = clamp(left, 6, width - cw - 6) + 'px';
    context.style.top = clamp(top, 6, height - ch - 6) + 'px';
  }

  // Text editing shares the canvas origin. At very low zoom the editor stays readable.
  function placeEditor() {
    const {input, item, field} = editing;
    const pos = screen(item), z = clamp(camera.zoom, .85, 2), title = field === 'title';
    const w = Math.min(width - 12, Math.max(146, item.w * camera.zoom));
    const h = Math.min(height - 12, title ? 46 * z : Math.max(88, item.h * camera.zoom));
    Object.assign(input.style, {
      left: clamp(pos.x, 6, width - w - 6) + 'px', top: clamp(pos.y, 6, height - h - 6) + 'px',
      width: w + 'px', height: h + 'px', fontSize: (title ? 14 : 16) * z + 'px',
      padding: (title ? 10 : 15) * z + 'px', fontWeight: title ? '600' : '400',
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
    if (!input.readOnly && !cancel && value !== item[field]) {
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
    if (item?.kind === 'media') { viewer.open(item, board.elements); return; }
    if (!textItem(item) || editing) return;
    if (access()) selected = new Set([item.id]);
    const field = item.kind === 'note' ? 'text' : 'title';
    const input = document.createElement('textarea');
    input.className = 'board-edit-input';
    input.readOnly = !access();
    input.setAttribute('aria-label', (input.readOnly ? '查看' : '编辑') + (field === 'text' ? '便签文本' : '分组标题'));
    input.maxLength = field === 'text' ? LIMITS.noteText : LIMITS.frameTitle;
    input.value = item[field];
    input.style.backgroundColor = item.kind === 'note' ? item.color || NOTE_COLORS[0] : '#eff7f3';
    input.style.color = item.kind === 'note' ? noteInk(item.color || NOTE_COLORS[0]) : '#365448';
    editing = {item, input, field};
    get('.board-edit-overlay').append(input);
    placeEditor();
    function type(){
      if(!editing||editing.input!==input||editing.composing)return;
      if(!session.isShared||!access()||input.readOnly){onState();return;}
      const text=input.value.slice(0,input.maxLength);
      if(text===editing.item[field])return;
      const updated={...editing.item,[field]:text};
      const elements=board.elements.map(el=>el.id===updated.id?updated:el);
      if(editing.entry&&editing.entry===undo.at(-1)){
        editing.entry.after={version:1,elements};replace(editing.entry.after,selected);
      }else{
        change(elements);editing.entry=undo.at(-1);
      }
      editing.item=updated;peers.publish();
    }
    input.addEventListener('compositionstart',()=>{if(editing)editing.composing=true;});
    input.addEventListener('compositionend',()=>{if(editing){editing.composing=false;type();refresh();}});
    input.addEventListener('input',type);
    input.addEventListener('selectionchange',()=>peers.publish());
    input.addEventListener('scroll',peers.queue);
    input.addEventListener('blur', () => finishEditor());
    input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.isComposing || e.keyCode === 229) return;
      const command = e.ctrlKey || e.metaKey;
      const save = command && e.key.toLowerCase() === 's';
      if (e.key === 'Escape' || save || (e.key === 'Enter' && (command || (field === 'title' && !e.shiftKey)))) {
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
  const hit = (p, nodesOnly = false) => hitTest(board.elements, p, camera.zoom, {nodesOnly});
  function handleAt(point) {
    const item = single();
    if (tool === 'select' && access() && sizeable(item))
      return handles(item).find(h => distance(h, point) * camera.zoom < 10);
  }
  function erase(p) {
    const item = hitTest(drag.preview, p, camera.zoom);
    if (item?.kind === 'stroke' || item?.kind === 'edge') drag.preview = removeElements(drag.preview, new Set([item.id]));
  }
  function updateHover(point) {
    const handle = handleAt(point);
    const item = ['select','edge','eraser'].includes(tool) && !space ? hit(point, tool === 'edge') : null;
    const id = tool === 'eraser' && sizeable(item) ? '' : item?.id || '';
    canvas.style.cursor = space ? '' : handle ? handle.corner + '-resize' :
      tool === 'select' && id ? (access() && item.kind !== 'edge' ? 'move' : 'pointer') : '';
    if (hover !== id || source) { hover = id; pointer = point; mark(); }
  }
  function cancelDrag() {
    if (drag?.mode === 'marquee') selected = drag.previous;
    drag = null; pointers.clear(); hover = ''; canvas.style.cursor = ''; mark();
  }
  function begin(e) {
    if (e.button > 1 || editing) return;
    e.preventDefault();
    focusCanvas(); closePopup();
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
    if (tool === 'pan' || space || e.button === 1 || !access()) {
      drag = {...gesture, mode: 'pan', x: camera.x, y: camera.y};
    } else if (tool === 'select') {
      const handle = handleAt(start), item = hit(start), additive = e.shiftKey || e.ctrlKey || e.metaKey;
      if (handle) drag = {...gesture, mode: 'resize', item: single(), corner: handle.corner};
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
        source ||= target.id;
        pointer = start; hover = target.id;
      } else source = '';
    } else if (tool === 'stroke') {
      const stroke = {id: newId(), kind: 'stroke', points: [[coord(start.x), coord(start.y), e.pressure || .5]], color: ink, width: penWidth};
      drag = {...gesture, mode: 'stroke', stroke, preview: [...board.elements, stroke]};
    } else if (tool === 'eraser') {
      drag = {...gesture, mode: 'eraser', preview: board.elements};
      erase(start);
    } else drag = {...gesture, mode: tool};
    mark();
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
    const dx = Math.round(point.x - start.x), dy = Math.round(point.y - start.y);
    if (mode === 'pan') {
      camera.x = drag.x + p.x - drag.p.x;
      camera.y = drag.y + p.y - drag.p.y;
    } else if (mode === 'frame') {
      drag.draft = rectangle(start, point);
    } else if (mode === 'edge') {
      pointer = point; hover = hit(point, true)?.id || '';
    } else if (mode === 'move') {
      const align = !e.altKey && selected.size === 1 && sizeable(drag.item) && (dx || dy);
      const result = align ? snapMove(drag.item, board.elements, dx, dy, camera.zoom) : {dx, dy};
      drag.delta={dx:result.dx,dy:result.dy};drag.guides = result.guides;
      drag.preview = moveElements(board.elements, selected, result.dx, result.dy);
    } else if (mode === 'resize') {
      const item = resizeBox(drag.item, drag.corner, dx, dy);
      drag.bounds={x:item.x,y:item.y,w:item.w,h:item.h};
      drag.preview = item === drag.item ? board.elements : board.elements.map(el => el.id === item.id ? item : el);
    } else if (mode === 'marquee' && (drag.marquee || distance(p, drag.p) > 3)) {
      const rect = drag.marquee = rectangle(start, point);
      selected = new Set(drag.additive ? drag.previous : []);
      for (const item of board.elements) {
        const box = boxOf(item);
        if (box && box.x >= rect.x && box.y >= rect.y && box.x + box.w <= rect.x + rect.w && box.y + box.h <= rect.y + rect.h)
          selected.add(item.id);
      }
    } else if (mode === 'eraser') {
      const steps = Math.ceil(distance(p, drag.p) / 5);
      for (let i = 1; i <= steps; i++) erase(world({
        x: drag.p.x + (p.x - drag.p.x) * i / steps,
        y: drag.p.y + (p.y - drag.p.y) * i / steps,
      }));
      drag.p = p;
    }
    else if (mode === 'stroke') {
      const points = drag.stroke.points, last = points.at(-1);
      const x = clamp(point.x, -LIMITS.coordinate, LIMITS.coordinate);
      const y = clamp(point.y, -LIMITS.coordinate, LIMITS.coordinate);
      if (Math.hypot(x - last[0], y - last[1]) * camera.zoom > .5) {
        if (points.length >= LIMITS.strokePoints) {
          // Thin a long stroke rather than dropping its beginning.
          drag.stroke.points = points.filter((_, i) => i % 2 === 0);
        }
        drag.stroke.points.push([x, y, e.pressure || last[2]]);
      }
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
    if (gesture && access()) {
      const {mode, draft, preview, stroke, start, item} = gesture;
      if (mode === 'note') addNote(world(localPoint(e)));
      if (mode === 'stroke') change(assignFrames(preview, new Set([stroke.id])));
      if (mode === 'eraser') change(preview);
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
        const to = hit(world(localPoint(e)), true)?.id;
        if (to && source && to !== source) {
          const edge = {id: newId(), kind: 'edge', from: source, to};
          change([...board.elements, edge], new Set([edge.id])); setTool('select');
        } else if (gesture.hadSource || !to) source = '';
      }
    }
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
    for (const name of ['export', 'help']) action(name).setAttribute('aria-expanded', name === popup);
  }
  function closePopup() { if (popup) showPopup(''); }
  function focusMode(enable) {
    host.classList.toggle('board-focused', enable);
    toggleFocus(action('focus'), enable);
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
    if (key === 'help' || key === 'export') { showPopup(key); return; }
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
    if (key === 'fit') fit(importing?.preview);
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
    focusCanvas();
    run(button.dataset.board, button);
  });
  const bindings = new AbortController(), signal = bindings.signal;
  document.addEventListener('pointerdown', e => {
    if (popup && !view.contains(e.target)) closePopup();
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
    if (files.length) { e.preventDefault(); void addFiles(files); }
  }, {signal});
  document.addEventListener('visibilitychange', () => { if (document.hidden) viewer.close(); }, {signal});
  function keyDown(e) {
    if (e.target.tagName === 'VIDEO' || e.isComposing || e.defaultPrevented || e.altKey || editing || document.querySelector('dialog[open]')) return;
    if (e.target !== document.body && !view.contains(e.target)) return;
    const key = e.key.toLowerCase(), command = e.metaKey || e.ctrlKey;
    const selectedTool = TOOLS.find(([, , shortcut]) => shortcut.toLowerCase() === key);
    if (key === 'escape') {
      if (popup) closePopup();
      else if (drag || source || tool !== 'select' || selected.size) {
        cancelDrag(); selected = new Set(); setTool('select'); refresh();
      } else if (hasFocusMode()) focusMode(false);
      else { starter = false; mark(); }
    } else if (drag) return;
    else if (command && key === 's') manualSave();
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

  function adoptBoard(updated){
    if(disposed)return;
    if(!session.isShared){viewer.close();undo.length=redo.length=0;selected=new Set();}
    const first=!board.elements.length,items=new Map(updated.elements.map(e=>[e.id,e]));
    if(viewer.playing()&&!items.has(viewer.playing()))viewer.close();
    if(drag?.preview)drag.preview=mergeBoard(board,updated,{version:1,elements:drag.preview}).elements;
    if(editing){
      const {input,item,field,entry}=editing,next=items.get(item.id);
      if(!next){
        editing=null;input.remove();toast('这项内容已被协作者删除。');
      }else{
        if(entry&&entry===undo.at(-1)){
          const original=entry.board.elements.find(el=>el.id===item.id);
          const prior=mergeText(item[field],next[field],original[field]);
          entry.after=updated;
          entry.board={version:1,elements:updated.elements.map(el=>el.id===item.id?{...next,[field]:prior}:el)};
        }
        if(!editing.composing)updateTextControl(input,next[field]);
        editing.item=next;
      }
    }
    board=updated;selected=new Set([...selected].filter(id=>items.has(id)));hover=source='';
    if(first)fit();mark();
  }
  function refresh() {
    if (disposed) return;
    let valid = true;
    try { live(); } catch { valid = false; }
    const enabled = valid && !!session.writable;
    if (writable !== enabled) {
      writable = enabled; cancelDrag(); setTool('select'); selected = new Set();
      if (!enabled && editing) finishEditor();
    }
    // Session changes during a gesture are reconciled on release. An ordinary
    // camera pan need not serialize two complete board snapshots to compare them.
    refreshDue = !!(drag || (editing&&(!session.isShared||editing.composing)) || importing);
    if (refreshDue) return;
    const updated = saves.refresh();
    if (updated) adoptBoard(updated);
    mark();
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
      peers.destroy();bindings.abort(); observer.disconnect(); cancelAnimationFrame(raf);
      importing?.controller.abort(); viewer.destroy(); scene.destroy();
      saves.destroy(); editing = null; host.classList.remove('board-focused'); view.remove();
    },
  };
}
