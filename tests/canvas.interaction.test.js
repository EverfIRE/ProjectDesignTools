import test from 'node:test';
import assert from 'node:assert/strict';
import { GraphCanvas } from '../public/canvas.js';

import { Element, installCanvasDOM } from './helpers/canvas-dom.js';

const node = (id, x, y) => ({ id, label: `Node ${id}`, x, y, width: 160, height: 64, shape: 'rect', color: 'mint' });
const graph = () => ({ direction: 'LR', nodes: [node('A', 100, 100), node('B', 450, 300), node('C', -100, -100)], edges: [], groups: [] });
const relation = () => ({ id: 'edge_1', source: 'A', target: 'B', sourcePort: 'right', targetPort: 'top', label: '', style: 'solid', direction: 'forward' });

function harness(t, options = {}, model = graph()) {
  let canvas;
  const env = installCanvasDOM(), { doc, win } = env;
  t.after(() => env.restore());
  doc.elementFromPoint = (clientX, clientY) => {
    // Endpoint controls are painted above node pins. Honor their hit areas so a
    // preview handle cannot silently capture its own drop onto a different node.
    const x = (clientX - 120 - canvas.view.x) / canvas.view.zoom, y = (clientY - 80 - canvas.view.y) / canvas.view.zoom;
    for (const handle of [...canvas.endpointLayer.children].reverse()) {
      if (handle.getAttribute('pointer-events') === 'none') continue;
      const circle = handle.querySelector('circle');
      if (circle && Math.hypot(x - Number(circle.getAttribute('cx')), y - Number(circle.getAttribute('cy'))) <= Number(circle.getAttribute('r'))) return circle;
    }
    return doc.hit;
  };
  const container = new Element('div', doc); canvas = new GraphCanvas(container, options);
  canvas.setGraph(model, 'doc-a');
  canvas.view = { x: 37, y: -22, zoom: 1.75 }; canvas.transform();
  const nodeElement = id => canvas.nodeElements.get(id);
  const pin = (id, side) => nodeElement(id).querySelector(`[data-port="${side}"]`);
  const at = (target, x, y, values = {}) => ({ target, clientX: 120 + 37 + x * 1.75, clientY: 80 - 22 + y * 1.75, ...values });
  const event = (type, target, x, y, values = {}) => canvas.svg.emit(type, at(target, x, y, values));
  const drop = (target, x, y) => { doc.hit = target; return event('pointerup', target, x, y); };
  return { canvas, container, doc, win, nodeElement, pin, event, drop, ...env };
}

test('a dragged connection stays on its chosen source pin while the free endpoint follows transformed pointer coordinates', t => {
  const calls = [], h = harness(t, { onConnect: (...args) => calls.push(args) });
  h.event('pointerdown', h.pin('A', 'right'), 260, 132);
  h.event('pointermove', h.canvas.svg, -60, 205);
  const d = h.canvas.world.querySelector('.ghost-edge').getAttribute('d');
  const values = d.match(/-?\d+(?:\.\d+)?/g).map(Number);
  assert.deepEqual(values.slice(0, 2), [260, 132], 'source must stay on the right pin even with the pointer to its left');
  assert.deepEqual(values.slice(-2), [-60, 205], 'the free endpoint equals the world-space pointer');
  h.drop(h.pin('B', 'bottom'), 530, 364);
  assert.deepEqual(calls, [['A', 'B', { sourcePort: 'right', targetPort: 'bottom' }]]);
  assert.equal(h.canvas.world.querySelector('.ghost-edge'), null);
});

test('box selecting more than half a node and dragging its resize handle uses world geometry',t=>{
  const sizes=[];
  const h=harness(t,{onNodeResize:(id,width,height)=>sizes.push([id,width,height])});
  h.event('pointerdown',h.canvas.svg,140,115);
  h.event('pointermove',h.canvas.svg,266,164);
  h.drop(h.canvas.svg,266,164);
  assert.deepEqual([...h.canvas.selection],['A']);
  const handle=h.nodeElement('A').querySelector('[data-node-resize]');
  assert.ok(handle);
  h.event('pointerdown',handle,250,154);
  h.event('pointermove',h.canvas.svg,310,180);
  h.drop(h.canvas.svg,320,194);
  assert.deepEqual(sizes,[['A',230,104]]);
});

test('the side shortcut does not replace an occupied port or expose connections on notes',t=>{
  const model=graph();
  model.nodes[2].note={style:'sticky',anchor:{kind:'node',id:'A'}};
  model.edges.push(relation());
  const adds=[],moves=[],connections=[];
  const h=harness(t,{onAddConnected:(...args)=>adds.push(args),onMove:positions=>moves.push(positions),onConnect:(...args)=>connections.push(args)},model);
  assert.equal(h.nodeElement('A').querySelector('[data-node-add-side="right"]').getAttribute('data-port-filled'),'true');
  const add=h.nodeElement('A').querySelector('[data-node-add-side="left"]');
  assert.ok(add);
  h.event('pointerdown',add,87,132);h.drop(add,87,132);
  assert.deepEqual(adds,[['A','left']]);
  assert.equal(h.nodeElement('C').querySelector('[data-port]'),null);
  h.event('pointerdown',h.pin('A','bottom'),180,164);
  h.drop(h.nodeElement('C'),-20,-90);
  assert.deepEqual(connections,[]);
  h.event('pointerdown',h.nodeElement('A'),125,123);
  h.drop(h.nodeElement('A'),165,173);
  assert.deepEqual(moves[0],[{id:'A',x:140,y:150},{id:'C',x:-60,y:-50}]);
});

test('sequential pin clicks complete exactly one edge and retain both chosen sides', t => {
  const calls = [], h = harness(t, { onConnect: (...args) => calls.push(args) });
  h.event('pointerdown', h.pin('A', 'top'), 180, 100); h.drop(h.pin('A', 'top'), 180, 100);
  assert.equal(calls.length, 0);
  h.event('pointermove', h.pin('B', 'left'), 450, 332);
  h.event('pointerdown', h.pin('B', 'left'), 450, 332); h.drop(h.pin('B', 'left'), 450, 332);
  assert.deepEqual(calls, [['A', 'B', { sourcePort: 'top', targetPort: 'left' }]]);
  assert.equal(h.canvas.world.querySelector('.ghost-edge'), null);
});

test('dragging to a node body chooses its nearest explicit pin', t => {
  const calls = [], h = harness(t, { onConnect: (...args) => calls.push(args) });
  h.event('pointerdown', h.pin('A', 'bottom'), 180, 164);
  h.event('pointermove', h.nodeElement('B'), 600, 340); h.drop(h.nodeElement('B'), 600, 340);
  assert.deepEqual(calls, [['A', 'B', { sourcePort: 'bottom', targetPort: 'right' }]]);
});

test('selected edge endpoints reconnect independently and keep the opposite endpoint fixed in the preview', t => {
  const model = graph(); model.edges.push(relation());
  const calls = [], h = harness(t, { onReconnect: (...args) => calls.push(args) }, model);
  h.canvas.select([], 'edge_1');
  const source = h.canvas.world.querySelector('[data-endpoint="source"]');
  const target = h.canvas.world.querySelector('[data-endpoint="target"]');
  assert.ok(source && target, 'selected edges expose both editable endpoint handles');
  h.event('pointerdown', target, 530, 300); h.event('pointermove', h.canvas.svg, -20, -100);
  let values = h.canvas.world.querySelector('.ghost-edge').getAttribute('d').match(/-?\d+(?:\.\d+)?/g).map(Number);
  assert.deepEqual(values.slice(0, 2), [260, 132]); assert.deepEqual(values.slice(-2), [-20, -100]);
  h.drop(h.pin('C', 'top'), -20, -100);
  assert.deepEqual(calls, [['edge_1', { target: 'C', targetPort: 'top' }]]);
  h.event('pointerdown', h.canvas.world.querySelector('[data-endpoint="source"]'), 260, 132);
  h.event('pointermove', h.canvas.svg, -100, -68);
  values = h.canvas.world.querySelector('.ghost-edge').getAttribute('d').match(/-?\d+(?:\.\d+)?/g).map(Number);
  assert.deepEqual(values.slice(0, 2), [-100, -68]); assert.deepEqual(values.slice(-2), [530, 300]);
  h.drop(h.pin('C', 'left'), -100, -68);
  assert.deepEqual(calls[1], ['edge_1', { source: 'C', sourcePort: 'left' }]);
});

test('clicking an endpoint handle does not silently convert a legacy automatic pin into a fixed pin', t => {
  const model = graph(); model.edges.push({ ...relation(), sourcePort: 'auto', targetPort: 'auto' });
  const calls = [], h = harness(t, { onReconnect: (...args) => calls.push(args) }, model);
  h.canvas.select([], 'edge_1');
  h.event('pointerdown', h.canvas.world.querySelector('[data-endpoint="target"]'), 450, 332);
  h.drop(h.canvas.world.querySelector('[data-endpoint="target"]'), 450, 332);
  assert.deepEqual(calls, []);
  assert.equal(h.canvas.world.querySelector('.ghost-edge'), null);
});

test('the connect tool can start a new edge from a pin occupied by the selected edge', t => {
  const model = graph(); model.edges.push(relation());
  const connected = [], reconnected = [], h = harness(t, { onConnect: (...args) => connected.push(args), onReconnect: (...args) => reconnected.push(args) }, model);
  h.canvas.select([], 'edge_1'); h.canvas.setTool('connect'); h.doc.hit = h.pin('A', 'right');
  h.event('pointerdown', h.doc.elementFromPoint(612, 289), 260, 132);
  h.event('pointermove', h.pin('B', 'bottom'), 530, 364); h.drop(h.pin('B', 'bottom'), 530, 364);
  assert.deepEqual(connected, [['A', 'B', { sourcePort: 'right', targetPort: 'bottom' }]]);
  assert.deepEqual(reconnected, []);
});

test('read-only transitions prevent a connection or reconnection that began while writable', t => {
  let readOnly = false; const calls = [], model = graph(); model.edges.push(relation());
  const h = harness(t, { readOnly: () => readOnly, onConnect: (...args) => calls.push(args), onReconnect: (...args) => calls.push(args) }, model);
  h.event('pointerdown', h.pin('A', 'right'), 260, 132); h.event('pointermove', h.pin('B', 'top'), 530, 300);
  readOnly = true; h.drop(h.pin('B', 'top'), 530, 300);
  assert.deepEqual(calls, []); assert.equal(h.canvas.world.querySelector('.ghost-edge'), null);
  readOnly = false; h.canvas.select([], 'edge_1');
  const handle = h.canvas.world.querySelector('[data-endpoint="target"]'); assert.ok(handle);
  h.event('pointerdown', handle, 530, 300); readOnly = true; h.drop(h.pin('C', 'top'), -20, -100);
  assert.deepEqual(calls, []);
});

test('double-click edits on the node and Enter commits the text while Shift+Enter and IME Enter keep editing', t => {
  const changes = [], h = harness(t, { onRename: (...args) => changes.push(args) });
  h.event('dblclick', h.nodeElement('A'), 180, 132);
  const editor = h.container.querySelector('textarea'); assert.ok(editor, 'double-click must open an inline textarea');
  assert.equal(h.doc.activeElement, editor); assert.deepEqual(changes, []);
  assert.equal(editor.style.left, '212px'); assert.equal(editor.style.top, '153px');
  assert.equal(editor.style.width, '280px'); assert.equal(editor.style.height, '112px');
  editor.value = 'First\nSecond';
  const newline = editor.emit('keydown', { key: 'Enter', shiftKey: true });
  assert.ok(!newline.defaultPrevented); assert.equal(newline.propagationStopped, true);
  editor.emit('keydown', { key: 'Enter', isComposing: true }); assert.deepEqual(changes, []);
  const save = editor.emit('keydown', { key: 'Enter', shiftKey: false });
  assert.equal(save.defaultPrevented, true); assert.deepEqual(changes, [['A', 'First\nSecond']]);
  assert.equal(h.container.querySelector('textarea'), null); assert.equal(h.doc.activeElement, h.canvas.svg);
});

test('a native double-click retargeted to the SVG by pointer capture edits the physically hit node instead of adding a node', t => {
  const added = [], renamed = [], h = harness(t, { onAdd: pos => added.push(pos), onRename: (...args) => renamed.push(args) });
  for (let i = 0; i < 2; i++) {
    h.event('pointerdown', h.nodeElement('A'), 180, 132); h.drop(h.nodeElement('A'), 180, 132);
  }
  h.doc.hit = h.nodeElement('A'); h.event('dblclick', h.canvas.svg, 180, 132);
  assert.deepEqual(added, []);
  const editor = h.container.querySelector('textarea'); assert.ok(editor, 'the node under the pointer receives the edit action');
  editor.value = 'Saved in place'; editor.emit('keydown', { key: 'Enter' });
  assert.deepEqual(renamed, [['A', 'Saved in place']]);
});

test('inline editing cancels on Escape, commits once on blur, and never invokes canvas shortcuts while typing', t => {
  const changes = [], h = harness(t, { onRename: (...args) => changes.push(args) });
  h.event('dblclick', h.nodeElement('A'), 180, 132);
  let editor = h.container.querySelector('textarea'); assert.ok(editor);
  editor.value = 'discard'; const canceled = editor.emit('keydown', { key: 'Escape' });
  assert.equal(canceled.propagationStopped, true); assert.deepEqual(changes, []);
  h.event('dblclick', h.nodeElement('A'), 180, 132); editor = h.container.querySelector('textarea');
  const key = editor.emit('keydown', { key: 'Delete' }); assert.equal(key.propagationStopped, true);
  const space = h.win.emit('keydown', { target: editor, code: 'Space' }); assert.equal(h.canvas.space, false); assert.ok(!space.defaultPrevented);
  editor.value = 'blur save'; h.canvas.svg.focus(); editor.emit('blur');
  assert.deepEqual(changes, [['A', 'blur save']]); assert.equal(h.container.querySelector('textarea'), null);
});

test('an inline draft survives graph rerenders and moves with the node and viewport', t => {
  const h = harness(t); h.event('dblclick', h.nodeElement('A'), 180, 132);
  const editor = h.container.querySelector('textarea'); assert.ok(editor); editor.value = 'Local draft'; editor.setSelectionRange(3, 7);
  const next = graph(); next.nodes[0].x = 200; next.nodes[1].label = 'Remote unrelated change'; h.canvas.setGraph(next, 'doc-a');
  assert.equal(h.container.querySelector('textarea'), editor); assert.equal(editor.value, 'Local draft');
  assert.equal(editor.selectionStart, 3); assert.equal(editor.selectionEnd, 7); assert.equal(editor.style.left, '387px');
  h.canvas.view = { x: -20, y: 40, zoom: .5 }; h.canvas.transform();
  assert.equal(editor.style.left, '80px'); assert.equal(editor.style.top, '90px'); assert.equal(editor.style.width, '80px');
});

test('untouched inline text reconciles a remote label update, and document switches never commit to a different document', t => {
  const changes = [], h = harness(t, { onRename: (...args) => changes.push(args) });
  h.event('dblclick', h.nodeElement('A'), 180, 132); const editor = h.container.querySelector('textarea'); assert.ok(editor);
  const next = graph(); next.nodes[0].label = 'Remote label'; h.canvas.setGraph(next, 'doc-a');
  assert.equal(editor.value, 'Remote label'); editor.value = 'unsaved old document';
  h.canvas.setGraph(graph(), 'doc-b'); editor.emit('blur');
  assert.equal(h.container.querySelector('textarea'), null); assert.deepEqual(changes, []);
});

test('deleted nodes and read-only access safely cancel an inline draft', t => {
  let readOnly = false; const changes = [], h = harness(t, { readOnly: () => readOnly, onRename: (...args) => changes.push(args) });
  h.event('dblclick', h.nodeElement('A'), 180, 132); let editor = h.container.querySelector('textarea'); assert.ok(editor); editor.value = 'deleted draft';
  const next = graph(); next.nodes = next.nodes.filter(n => n.id !== 'A'); h.canvas.setGraph(next, 'doc-a'); editor.emit('blur');
  assert.equal(h.container.querySelector('textarea'), null); assert.deepEqual(changes, []);
  h.event('dblclick', h.nodeElement('B'), 530, 332); editor = h.container.querySelector('textarea'); editor.value = 'forbidden';
  readOnly = true; h.canvas.setGraph(next, 'doc-a'); editor.emit('blur');
  assert.deepEqual(changes, []); assert.equal(h.container.querySelector('textarea'), null);
  h.event('dblclick', h.nodeElement('B'), 530, 332); assert.equal(h.container.querySelector('textarea'), null);
});

test('an access status change closes an inline draft without waiting for a graph rerender', t => {
  let readOnly = false; const changes = [], h = harness(t, { readOnly: () => readOnly, onRename: (...args) => changes.push(args) });
  h.event('dblclick', h.nodeElement('A'), 180, 132); const editor = h.container.querySelector('textarea');
  editor.value = 'must not save after access loss'; readOnly = true; h.canvas.refreshAccess(); editor.emit('blur');
  assert.deepEqual(changes, []); assert.equal(h.container.querySelector('textarea'), null);
  assert.equal(h.canvas.svg.getAttribute('data-readonly'), 'true');
});

test('pointerup commits its final coordinates exactly once before a pending drag paint and preserves both explicit pins', t => {
  const changes = [], model = graph(); model.edges.push(relation());
  const h = harness(t, { onMove: positions => changes.push(positions) }, model);
  h.canvas.select(['A', 'C']);
  h.event('pointerdown', h.nodeElement('A'), 180, 132);
  h.event('pointermove', h.canvas.svg, 205, 147);
  assert.equal(h.frames.size, 1, 'pointer moves are already frame-coalesced');
  h.drop(h.canvas.svg, 221.4, 161.6);
  assert.deepEqual(changes, [[{ id: 'A', x: 141, y: 130 }, { id: 'C', x: -59, y: -70 }]], 'mouseup may be newer than the final pointermove');
  assert.equal(h.frames.size, 0, 'the deferred paint is drained before final delivery');
  const painted = h.nodeElement('A').getAttribute('transform').match(/-?\d+(?:\.\d+)?/g).map(Number);
  assert.ok(Math.abs(painted[0] - 141.4) < 1e-9 && Math.abs(painted[1] - 129.6) < 1e-9, 'the final paint retains subpixel drag geometry');
  assert.deepEqual(h.canvas.graph.edges[0], relation());
  h.flushFrames(); assert.equal(changes.length, 1, 'a delayed animation frame cannot recommit or overwrite the gesture');
});

test('a drag without an intermediate pointermove still commits the release position', t => {
  const changes = [], h = harness(t, { onMove: positions => changes.push(positions) });
  h.event('pointerdown', h.nodeElement('A'), 180, 132);
  h.drop(h.canvas.svg, 200, 162);
  assert.deepEqual(changes, [[{ id: 'A', x: 120, y: 130 }]]);
});

test('wheel pan and zoom during a stationary node press leave no uncommitted displacement on release', t => {
  const changes = [], model = graph(); model.edges.push(relation());
  const h = harness(t, { onMove: positions => changes.push(positions) }, model);
  h.canvas.select(['A', 'C']);
  const down = h.event('pointerdown', h.nodeElement('A'), 180, 132);
  const screen = { clientX: down.clientX, clientY: down.clientY, target: h.canvas.svg };
  h.canvas.svg.emit('wheel', { ...screen, deltaX: 70, deltaY: 35 });
  h.canvas.svg.emit('wheel', { ...screen, ctrlKey: true, deltaX: 0, deltaY: -40 });
  h.canvas.svg.emit('pointerup', screen); h.flushFrames();
  assert.deepEqual(changes, [], 'viewport changes alone remain a click, not a graph mutation');
  assert.deepEqual(h.canvas.graph.nodes, model.nodes, 'all selected nodes retain their pre-gesture world coordinates');
  assert.equal(h.nodeElement('A').getAttribute('transform'), 'translate(100 100)');
  assert.equal(h.nodeElement('C').getAttribute('transform'), 'translate(-100 -100)');
  assert.deepEqual(h.canvas.graph.edges[0], relation());
  assert.equal(h.frames.size, 0);
});

test('releasing within the click threshold restores a painted drag after the viewport changes', t => {
  const changes = [], h = harness(t, { onMove: positions => changes.push(positions) });
  const down = h.event('pointerdown', h.nodeElement('A'), 180, 132);
  h.event('pointermove', h.canvas.svg, 210, 172); h.flushFrames();
  assert.equal(h.nodeElement('A').getAttribute('transform'), 'translate(130 140)');
  const screen = { clientX: down.clientX, clientY: down.clientY, target: h.canvas.svg };
  h.canvas.svg.emit('wheel', { ...screen, deltaX: -35, deltaY: 70 });
  h.canvas.svg.emit('pointerup', { ...screen, clientX: screen.clientX + 1, clientY: screen.clientY + 1 });
  assert.deepEqual(changes, [], 'the existing threshold is based on the final screen displacement');
  assert.equal(h.canvas.graph.nodes[0].x, 100); assert.equal(h.canvas.graph.nodes[0].y, 100);
  assert.equal(h.nodeElement('A').getAttribute('transform'), 'translate(100 100)');
});

test('a real drag after wheel panning still commits the newest release position once', t => {
  const changes = [], h = harness(t, { onMove: positions => changes.push(positions) });
  const down = h.event('pointerdown', h.nodeElement('A'), 180, 132);
  const screen = { clientX: down.clientX, clientY: down.clientY, target: h.canvas.svg };
  h.canvas.svg.emit('wheel', { ...screen, deltaX: 70, deltaY: 35 });
  h.canvas.svg.emit('pointermove', { ...screen, clientX: screen.clientX + 17.5, clientY: screen.clientY + 17.5 });
  h.canvas.svg.emit('pointerup', { ...screen, clientX: screen.clientX + 35, clientY: screen.clientY + 35 });
  // Initial world (180,132), pan (+40,+20 world), then release (+20,+20 world).
  assert.deepEqual(changes, [[{ id: 'A', x: 160, y: 140 }]]);
  assert.equal(h.nodeElement('A').getAttribute('transform'), 'translate(160 140)');
  assert.equal(h.frames.size, 0); h.flushFrames(); assert.equal(changes.length, 1);
});

test('cancel and access loss discard pending drag paint and never commit a released gesture', t => {
  let readOnly = false; const changes = [];
  const h = harness(t, { readOnly: () => readOnly, onMove: positions => changes.push(positions) });
  h.event('pointerdown', h.nodeElement('A'), 180, 132); h.event('pointermove', h.canvas.svg, 210, 172);
  h.canvas.clear();
  assert.equal(h.frames.size, 0); assert.equal(h.nodeElement('A').getAttribute('transform'), 'translate(100 100)');
  h.drop(h.canvas.svg, 220, 182); h.flushFrames(); assert.deepEqual(changes, []);
  h.event('pointerdown', h.nodeElement('A'), 180, 132); h.event('pointermove', h.canvas.svg, 210, 172);
  readOnly = true; h.drop(h.canvas.svg, 220, 182); h.flushFrames();
  assert.deepEqual(changes, []); assert.equal(h.nodeElement('A').getAttribute('transform'), 'translate(100 100)');
});

test('a remote snapshot during a drag keeps the local offset and final release without stale graph references', t => {
  const changes = [], model = graph(); model.edges.push(relation());
  const h = harness(t, { onMove: positions => changes.push(positions) }, model);
  h.event('pointerdown', h.nodeElement('A'), 180, 132); h.event('pointermove', h.canvas.svg, 200, 142);
  const remote = structuredClone(model); remote.nodes[1].x = 700; remote.nodes[1].label = 'Remote';
  h.canvas.setGraph(remote, 'doc-a');
  h.drop(h.canvas.svg, 230, 172); h.flushFrames();
  assert.deepEqual(changes, [[{ id: 'A', x: 150, y: 140 }]]);
  assert.equal(h.nodeElement('B').getAttribute('transform'), 'translate(700 300)');
  const path = h.canvas.edgeElements.get('edge_1').path.getAttribute('d');
  assert.match(path, /^M 310 172 C /); assert.match(path, / 780 300$/);
  assert.deepEqual(h.canvas.graph.edges[0], relation());
});

test('inline edge and group editors follow geometry, cancel on switches and never open for readers',t=>{
 const model=graph(),saved=[];
 model.edges.push(relation());
 model.groups.push({id:'group',label:'第一组',nodeIds:['A','B'],color:'mint'});
 let reader=false;
 const h=harness(t,{readOnly:()=>reader,onRenameLabel:(...args)=>saved.push(args)},model);
 h.canvas.editEdge('edge_1');
 const input=h.canvas.editing.input,first=input.style.left;
 input.value='说明';
 input.emit('compositionstart');input.emit('keydown',{key:'Enter'});assert.equal(saved.length,0);
 input.emit('compositionend');
 h.canvas.view.x-=140;h.canvas.transform();assert.notEqual(first,input.style.left);
 input.emit('keydown',{key:'Enter'});
 assert.deepEqual(saved,[['edge','edge_1','说明','']]);
 h.canvas.editGroup('group');h.canvas.editing.input.value='本地草稿';
 h.canvas.setGraph(model,'doc-b');assert.equal(h.canvas.editing,null);
 reader=true;h.canvas.editGroup('group');h.canvas.editEdge('edge_1');
 assert.equal(h.canvas.editing,null);assert.equal(saved.length,1);
});
