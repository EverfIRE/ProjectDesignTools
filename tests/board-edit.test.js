import test from 'node:test';
import assert from 'node:assert/strict';
import {applyOperations, LIMITS, validateProject} from '../public/core/operations.js';
import {createResource} from '../public/core/resources.js';
import {createPage} from '../public/core/wiki.js';
import {createVisualBoard} from '../public/core/visual-board.js';
import {planBoardEdit} from '../public/core/board-edit.js';
import {createBoardSave} from '../public/board/board-save.js';

const now = '2026-11-01T00:00:00.000Z';
const empty = createVisualBoard();
const frame = {kind:'frame', id:'f', x:0, y:0, w:600, h:420, title:'分组'};
const note = {kind:'note', id:'n', x:20, y:10, w:200, h:160, text:'保留', parentId:'f'};
const edge = {kind:'edge', id:'e', from:'f', to:'n'};
const example = createVisualBoard({elements:[frame, note, edge]});
const boardOf = project => project.resources[0].board;
const assetId = n => 'a_' + n.toString(16).padStart(32, '0');
function projectWith(board) {
  return validateProject({
    id:'p', name:'资料', revision:3, createdAt:now, updatedAt:now,
    documents:[{id:'d', name:'图', mode:'graph', source:'', graph:{direction:'LR', nodes:[], edges:[], groups:[]}}],
    resources:[createResource('visualBoard', {id:'b', board}), createResource('webgl', {id:'code'})],
    pages:[createPage('参考图', {kind:'board', resourceId:'b', id:'refs'})],
  });
}

test('board edits strictly guard revision, resource, array shapes, identity and references', () => {
  const project = projectWith(example);
  const initial = structuredClone(project);
  const op = {kind:'resource:board-edit', resourceId:'b', expectedRevision:3, remove:[], upsert:[]};
  for (const revision of [undefined, 2, 4, '3']) {
    assert.throws(() => applyOperations(project, [{...op, expectedRevision:revision}]), {code:'CONFLICT'});
  }
  for (const patch of [
    {resourceId:'absent'}, {resourceId:'code'}, {patch:{}}, {remove:null}, {remove:['n','n']}, {remove:['absent']},
    {upsert:{}}, {upsert:[null]}, {upsert:[frame, frame]}, {upsert:[{...note, w:30}]}, {remove:['n'], upsert:[note]},
    {order:null}, {order:['n']}, {order:['n','f','other']}, {order:['n','n','e']}, {order:new Array(3)},
    {remove:['n']}, {remove:['f','e']}, {upsert:[{...frame, parentId:'f'}]}, {upsert:[{...edge, from:'bad'}]},
    {upsert:[{...note, id:'!'}]}, {upsert:new Array(20001).fill(frame)},
  ]) assert.throws(() => applyOperations(project, [{...op,...patch}]), /白板|元素|框架|连线|宽度/);
  assert.throws(() => applyOperations(project, [{...op, upsert:[{...note, text:'x'.repeat(LIMITS.operationBytes)}]}]), /2 MB/);
  assert.throws(() => applyOperations(project, [op, op]), /单独提交/);
  assert.deepEqual(project, initial);
  assert.deepEqual(applyOperations(project, [op], {actor:'不应改署名'}), initial);
});

test('updates stay in place, additions append, and undo restores exact order and page authorship', () => {
  const project = projectWith(example);
  const target = createVisualBoard({elements:[frame, {...note, text:'变更'}, {...note, id:'another'}]});
  const edit = planBoardEdit('b', example, target, project.revision);
  assert.deepEqual(edit.op.remove, ['e']);
  assert.deepEqual(edit.op.upsert.map(item => item.id), ['n','another']);
  assert.ok(!Object.hasOwn(edit.op, 'order'));
  const saved = applyOperations(project, [edit.op], {actor:'编辑者'});
  assert.deepEqual(boardOf(saved), target);
  assert.deepEqual(boardOf(saved), edit.board);
  assert.equal(saved.pages[0].updatedBy, '编辑者');
  assert.equal(saved.resources[0].updatedBy, '编辑者');
  const reordered = createVisualBoard({elements:[edge, note, frame]});
  const undo = planBoardEdit('b', target, reordered, saved.revision);
  assert.deepEqual(undo.op.order, ['e','n','f']);
  assert.deepEqual(boardOf(applyOperations(saved, [undo.op])), reordered);
  assert.deepEqual(boardOf(project), example);
});

function step(project, target) {
  const {op, board} = planBoardEdit('b', boardOf(project), target, project.revision);
  const size = Buffer.byteLength(JSON.stringify([op]));
  assert.ok(size <= 1_800_000 && size <= LIMITS.operationBytes);
  const next = applyOperations(project, [op], {actor:'编辑者'});
  assert.ok(JSON.stringify(boardOf(next)) === JSON.stringify(board), 'the planned acknowledgement must be exact');
  next.revision++;
  return next;
}

function largeDraft(count) {
  return createVisualBoard({elements:Array.from({length:count}, (_, i) => ({
    kind:'note', id:'long'+i, x:0, y:0, w:200, h:160, text:'x'.repeat(4000),
  }))});
}

function savingBoard(t, project, persist) {
  const session = {project, writable:true, isShared:true, status:'synced'};
  const messages = [];
  const controls = createBoardSave({session, resourceId:'b', initialBoard:boardOf(project),
    live:() => ({resource:session.project.resources[0]}),
    persist:ops => persist(ops, session),
    onMessage:(text, error) => { if (error) messages.push(text); },
  });
  t.after(controls.destroy);
  return {session, controls, messages};
}

test('concurrent saves share a failed second batch and a manual retry uses the last acknowledged revision', async t => {
  const writes = [];
  const {session, controls, messages} = savingBoard(t, projectWith(empty), (ops, session) => {
    writes.push(ops[0].expectedRevision);
    if (writes.length === 2) throw new Error('连接中断');
    session.project = applyOperations(session.project, ops);
    session.project.revision++;
    return {status:'saved'};
  });
  const draft = largeDraft(540);
  controls.change(draft);
  const results = await Promise.allSettled([controls.save(), controls.save()]);
  assert.ok(results.every(result => result.status === 'rejected' && result.reason.message === '连接中断'));
  assert.match(messages.at(-1), /部分修改已保存.*连接中断/);
  assert.deepEqual(writes, [3, 4]);
  assert.ok(controls.isDirty() && !controls.isBusy());
  const count = boardOf(session.project).elements.length;
  assert.ok(count > 0 && count < 540);
  await controls.save();
  assert.deepEqual(writes, [3, 4, 4]);
  assert.deepEqual(boardOf(session.project), draft);
  assert.equal(controls.isDirty(), false);
});

test('the entire target project is checked before sending any partial edits', async t => {
  const project = projectWith(empty);
  project.resources.push(createResource('visualBoard', {id:'other', board:largeDraft(1580)}));
  let writes = 0;
  const {controls} = savingBoard(t, validateProject(project), () => { writes++; });
  controls.change(largeDraft(540));
  await assert.rejects(controls.save(), /项目总大小/);
  assert.equal(writes, 0);
  assert.equal(controls.isDirty(), true);
});

test('a newer snapshot arriving alongside the final receipt is never treated as the saved draft', async t => {
  const {controls, session} = savingBoard(t, projectWith(empty), (_ops, session) => {
    session.project = projectWith(example);
    return {status:'saved'};
  });
  controls.change(largeDraft(1));
  await assert.rejects(controls.save(), /其他操作修改/);
  assert.ok(controls.isDirty() && !controls.isBusy());
  assert.deepEqual(boardOf(session.project), example);
});

test('20,000 board elements split into bounded valid commits and permit undo at partial and final acknowledgements', () => {
  const elements = Array.from({length:19998}, (_, i) => ({
    kind:'media', id:'m'+i, x:(i%140)*220, y:Math.floor(i/140)*165, w:200, h:140,
    name:`截图「${i}」.png`, mime:'image/png', assetId:assetId(i),
    previewId:assetId(20000 + Math.floor(i/64)), previewIndex:i%64, parentId:'f',
  }));
  // References precede their targets in the requested paint order.
  const target = createVisualBoard({elements:[{...edge, from:'m0', to:'m19997'}, ...elements, frame]});
  let project = step(projectWith(empty), target);
  assert.ok(boardOf(project).elements.length < 20000);
  assert.ok(boardOf(project).elements.some(item => item.id === 'f'));
  assert.deepEqual(boardOf(step(project, empty)), empty);
  const stale = planBoardEdit('b', boardOf(project), target, project.revision).op;
  assert.throws(() => applyOperations({...project, revision:project.revision+1}, [stale]), {code:'CONFLICT'});
  let writes = 1;
  while (JSON.stringify(boardOf(project)) !== JSON.stringify(target)) {
    assert.ok(++writes < 8, 'the plan must make progress');
    project = step(project, target);
  }
  assert.equal(boardOf(project).elements[0].id, 'e');
  assert.deepEqual(boardOf(step(project, empty)), empty);
  // Removing a frame while rewriting thousands of children must leave a valid intermediate tree.
  const detached = createVisualBoard({elements:elements.map(({parentId, ...item}) => item)});
  const partial = step(project, detached);
  assert.ok(boardOf(partial).elements.some(item => item.id === 'f'));
  assert.ok(boardOf(partial).elements.some(item => item.parentId === 'f'));
  assert.ok(boardOf(partial).elements.some(item => item.kind === 'media' && !item.parentId));
});

test('UTF-8 limits split non-ASCII commits even when character count is below the operation budget',()=>{
  const target=createVisualBoard({elements:Array.from({length:170},(_,i)=>({
    kind:'note',id:'u'+i,x:i,y:20,w:150,h:130,text:'测试'.repeat(2000),
  }))});
  const plan=planBoardEdit('b',empty,target,1);
  assert.ok(plan.op.upsert.length>0&&plan.op.upsert.length<target.elements.length);
  assert.ok(Buffer.byteLength(JSON.stringify([plan.op]))<=1_800_000);
  const overLimit=createVisualBoard({elements:Array.from({length:720},(_,i)=>({...target.elements[0],id:'v'+i}))});
  assert.throws(()=>planBoardEdit('b',empty,overLimit,1),/大小限制/);
});
