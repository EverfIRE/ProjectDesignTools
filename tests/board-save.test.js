import test from 'node:test';
import assert from 'node:assert/strict';
import {createBoardSave} from '../public/board/board-save.js';

const board = text => ({version: 1, elements: text
  ? [{id: 'n1', kind: 'note', x: 0, y: 0, w: 120, h: 80, text}] : []});

function setup(t, persist, delay = 600, onState) {
  const resource = {id: 'r', board: board()};
  const session = {writable: true, isShared: true, status: 'synced', pending: [],
    authoritative: {resources: [structuredClone(resource)]}};
  const messages = [], updates = [];
  const controls = createBoardSave({session, resourceId: resource.id, initialBoard: resource.board, delay, onState,
    live() {
      if (session.changed) throw new Error('白板页面或资料引用已改变');
      return {resource};
    },
    persist([op]) {
      assert.equal(op.kind, 'resource:update');
      assert.equal(op.resourceId, resource.id);
      assert.deepEqual(op.expected.board, resource.board);
      updates.push(op.patch.board);
      if (persist) return persist(op.patch.board);
      resource.board = op.patch.board;
      return {status: 'saved'};
    },
    onMessage(text, error) { messages.push({text, error}); },
  });
  t.after(controls.destroy);
  return {controls, resource, session, messages, updates};
}

test('board skips unchanged drafts and adopts remote contents only when clean', async t => {
  const {controls, resource, updates} = setup(t);
  controls.change(board('草稿'));
  assert.ok(controls.isDirty());
  controls.change(board());
  assert.ok(!controls.isDirty());
  await controls.save();
  assert.deepEqual(updates, []);
  resource.board = board('新内容');
  const adopted = controls.refresh();
  assert.deepEqual(adopted, resource.board);
  assert.notEqual(adopted, resource.board);
  assert.equal(controls.refresh(), null);
  controls.change({...adopted, extra: 123});
  await controls.save();
  assert.deepEqual(updates, []);
  assert.ok(!controls.isDirty());
});

test('board debounces completed gestures, then automatically saves newer edits after acknowledgement', async t => {
  const first = Promise.withResolvers(), second = Promise.withResolvers();
  const {controls, updates, resource} = setup(t, value => {
    resource.board = value;
    if (updates.length === 1) return first.promise;
    return {status: 'saved'};
  }, 5, () => { if (!controls.isDirty()) second.resolve(); });
  controls.change(board('一'));
  const saving = controls.save();
  controls.change(board('二'));
  controls.change(board('三'));
  assert.ok(controls.isBusy());
  assert.equal(controls.refresh(), null);
  first.resolve({status: 'saved'});
  await saving;
  assert.ok(!controls.isBusy() && controls.isDirty());
  await second.promise;
  assert.deepEqual(updates, [board('一'), board('三')]);
  assert.ok(!controls.isDirty());
});

test('manual flush during a write respects undo back to the original contents', async t => {
  const ack = Promise.withResolvers();
  const {controls, resource, updates} = setup(t, value => {
    resource.board = value;
    return ack.promise;
  });
  controls.change(board('先保存'));
  const first = controls.save();
  controls.change(board());
  const flush = controls.save();
  assert.ok(controls.isDirty());
  assert.equal(updates.length, 1);
  ack.resolve({status: 'saved'});
  await Promise.all([first, flush]);
  assert.deepEqual(updates, [board('先保存'), board()]);
  assert.ok(!controls.isBusy() && !controls.isDirty());
});

test('pending saves wait for actual confirmation before sending the next draft', async t => {
  const {controls, resource, session, messages, updates} = setup(t, value => {
    resource.board = value;
    if (updates.length === 1) return {status: 'pending', requestId: 'req'};
    return {status: 'saved'};
  });
  session.pending = [{opId: 'req'}];
  controls.change(board('排队'));
  await controls.save();
  assert.ok(controls.isBusy());
  assert.equal(messages.at(-1).error, false);
  controls.change(board('排队之后'));
  controls.refresh();
  await controls.save();
  assert.equal(updates.length, 1);
  session.authoritative.resources[0].board = resource.board;
  session.pending = [];
  assert.equal(controls.refresh(), null);
  assert.ok(!controls.isBusy() && controls.isDirty());
  await controls.save();
  assert.deepEqual(updates, [board('排队'), board('排队之后')]);
  assert.deepEqual(messages.at(-1), {text: '', error: false});
});

test('missing acknowledgement preserves the draft for manual retry', async t => {
  const {controls, messages, updates, resource} = setup(t, value => {
    if (updates.length === 1) return {status: 'pending', requestId: 'req'};
    resource.board = value;
    return {status: 'saved'};
  });
  controls.change(board('等待重试'));
  await controls.save();
  controls.refresh();
  assert.ok(controls.isDirty() && !controls.isBusy());
  assert.equal(messages.at(-1).error, true);
  await controls.save();
  assert.deepEqual(updates, [board('等待重试'), board('等待重试')]);
  assert.ok(!controls.isDirty());
});

test('failed local storage leaves an optimistic project value that can be retried', async t => {
  const {controls, session, resource, updates, messages} = setup(t, value => {
    resource.board = value;
    if (updates.length === 1) {
      session.status = 'local-unsaved';
      throw new Error('存储空间不足');
    }
    session.status = 'local';
    return {status: 'saved'};
  });
  session.isShared = false;
  controls.change(board('重试'));
  await assert.rejects(controls.save(), /存储空间不足/);
  assert.equal(controls.refresh(), null);
  assert.deepEqual(messages.at(-1), {text: '存储空间不足', error: true});
  await controls.save();
  assert.deepEqual(updates, [board('重试'), board('重试')]);
  assert.ok(!controls.isDirty());
  assert.deepEqual(messages.at(-1), {text: '', error: false});
});

test('a separate successful local project write can confirm a previously rejected board', async t => {
  const {controls, session, resource, updates} = setup(t, value => {
    resource.board = value;
    session.status = 'local-unsaved';
    throw new Error('本机未保存');
  });
  session.isShared = false;
  controls.change(board('本地内容'));
  await assert.rejects(controls.save(), /本机未保存/);
  session.authoritative.resources[0].board = resource.board;
  session.status = 'local';
  assert.equal(controls.refresh(), null);
  assert.ok(!controls.isDirty());
  assert.equal(updates.length, 1);
});

test('a late response after a page is rebound cannot acknowledge the wrong draft', async t => {
  const ack = Promise.withResolvers();
  const {controls, session, messages} = setup(t, () => ack.promise);
  controls.change(board('原始页面'));
  const saving = controls.save();
  session.changed = true;
  ack.resolve({status: 'saved'});
  await assert.rejects(saving, /引用已改变/);
  assert.equal(messages.at(-1).error, true);
  assert.ok(controls.isDirty() && !controls.isBusy());
});

test('remote changes, lost permission and stale references cannot overwrite draft or live board', async t => {
  const {controls, session, resource, updates, messages} = setup(t);
  controls.change(board('保留'));
  session.writable = false;
  await assert.rejects(controls.save(), /编辑权限/);
  session.writable = true;
  resource.board = board('其他成员的内容');
  assert.equal(controls.refresh(), null);
  assert.equal(messages.at(-1).error, true);
  await assert.rejects(controls.save(), /已被其他操作修改/);
  session.changed = true;
  await assert.rejects(controls.save(), /引用已改变/);
  assert.ok(controls.isDirty());
  assert.deepEqual(updates, []);
  assert.deepEqual(resource.board, board('其他成员的内容'));
});

test('destroy cancels autosave and ignores late responses', async t => {
  const ack = Promise.withResolvers();
  const {controls, messages, updates} = setup(t, () => ack.promise);
  controls.change(board('先提交'));
  const saving = controls.save();
  controls.change(board('新草稿'));
  controls.destroy();
  ack.resolve({status: 'saved'});
  await saving;
  assert.equal(updates.length, 1);
  assert.ok(!controls.isBusy() && !controls.isDirty());
  assert.deepEqual(messages, []);
  await assert.rejects(controls.save(), /已关闭/);
});

function sharedBoard(t,{delay=600}={}){
  const item={id:'a',kind:'note',x:0,y:0,w:120,h:80,text:'甲'};
  const initialBoard={version:1,elements:[item,{...item,id:'b',text:'乙'}]};
  const resource={id:'r',board:structuredClone(initialBoard)};
  const session={project:{revision:1,resources:[resource]},writable:true,isShared:true,status:'synced',callbacks:{},pending:[]};
  const writes=[],merged=[],messages=[];
  const first=Promise.withResolvers();
  const controls=createBoardSave({session,resourceId:'r',initialBoard,live:()=>({resource}),collaborative:true,delay,
    onMerged:value=>merged.push(value),onMessage:(text,error)=>messages.push({text,error}),
    persist([op]){
      assert.equal(op.kind,'resource:board-edit');
      assert.equal(op.expectedRevision,session.project.revision);
      writes.push(op);
      if(writes.length===1)return first.promise;
      resource.board={...resource.board,elements:resource.board.elements.map(item=>op.upsert.find(el=>el.id===item.id)||item)};
      return {status:'saved'};
    }});
  t.after(controls.destroy);
  const board=(x,other='乙')=>({version:1,elements:[{...item,x},{...item,id:'b',text:other}]});
  return {session,controls,first,writes,merged,resource,messages,board};
}

test('zero delay shared saves coalesce within one turn, with no extra timer or duplicate write',async t=>{
  const {controls,first,writes,resource,board}=sharedBoard(t,{delay:0});
  controls.change(board(1));controls.change(board(2));
  assert.equal(writes.length,0);
  await Promise.resolve();
  assert.equal(writes.length,1);
  assert.deepEqual(writes[0].upsert,[board(2).elements[0]]);
  resource.board=board(2);first.resolve({status:'saved'});
  await controls.save();
  assert.equal(writes.length,1);
  assert.equal(controls.isDirty(),false);
  controls.change(board(3));controls.destroy();await Promise.resolve();
  assert.equal(writes.length,1);
});

test('a simultaneous remote note change is retained while saving a different local note',async t=>{
  const {controls,first,writes,resource,board,merged,session}=sharedBoard(t);
  controls.change(board(5));
  resource.board=board(0,'同事正在写');session.project.revision++;
  const saving=controls.save();
  assert.deepEqual(merged.at(-1),board(5,'同事正在写'));
  assert.deepEqual(writes[0].upsert,[board(5).elements[0]]);
  assert.deepEqual(resource.board,board(0,'同事正在写'));
  controls.change(board(9,'同事正在写'));
  resource.board=board(15,'同事又修改了');session.project.revision++;
  first.resolve({status:'saved'});await saving;
  assert.deepEqual(merged.at(-1),board(19,'同事又修改了'));
  assert.equal(controls.isDirty(),true);
  await controls.save();
  assert.deepEqual(writes[1].upsert,[board(19).elements[0]]);
  assert.deepEqual(resource.board,board(19,'同事又修改了'));
  assert.equal(controls.isDirty(),false);
});

test('a late transformed receipt never applies an acknowledged move twice',async t=>{
  const {controls,first,writes,resource,board,merged,session}=sharedBoard(t);
  controls.change(board(5));
  session.pending=[{opId:'late'}];
  first.resolve({status:'pending',requestId:'late'});
  await controls.save();
  controls.change(board(8));
  session.callbacks.onOutcome({opId:'unrelated',status:'ack'});
  controls.refresh();
  assert.equal(controls.isBusy(),true);
  resource.board=board(15,'同事的内容');
  session.project.revision++;
  session.authoritative=session.project;
  session.pending=[];
  session.callbacks.onOutcome({opId:'late',status:'ack'});
  controls.refresh();
  assert.deepEqual(merged.at(-1),board(18,'同事的内容'));
  await controls.save();
  assert.deepEqual(writes[1].upsert,[board(18).elements[0]]);
  assert.deepEqual(resource.board,board(18,'同事的内容'));
  assert.equal(controls.isDirty(),false);
});

test('single-note changes on a 5,000-note board only submit the modified element', async t => {
  const count = 5000, samples = [];
  const resource = {id:'b', board:{version:1, elements:Array.from({length:count}, (_,i) => ({
    kind:'note', id:'n'+i, x:i, y:i, w:160, h:180, text:'原始正文'.repeat(12),
  }))}};
  const session = {project:{revision:1, resources:[resource]}, writable:true, isShared:true, status:'synced'};
  let editor = structuredClone(resource.board);
  const save = createBoardSave({session, resourceId:'b', initialBoard:editor, live:()=>({resource}), collaborative:true, delay:0,
    persist([op]) {
      assert.equal(op.upsert.length,1);
      assert.equal(op.upsert[0].id,'n4999');
      assert.deepEqual(op.remove,[]);
      assert.equal(op.order,undefined);
      const elements = resource.board.elements.slice();
      elements[count-1] = op.upsert[0];
      resource.board = {version:1,elements};
      session.project.revision++;
      return {status:'saved'};
    },
  });
  t.after(save.destroy);
  for(let run=0;run<35;run++){
    const elements=editor.elements.slice();
    elements[count-1]={...elements[count-1],text:'改动'+run};
    editor={version:1,elements};
    const start=performance.now();
    save.change(editor);await save.save();
    if(run>=5)samples.push(performance.now()-start);
  }
  assert.equal(session.project.revision,36);
  assert.deepEqual(resource.board,editor);
  assert.equal(save.isDirty(),false);
  samples.sort((a,b)=>a-b);
  t.diagnostic('Local board diff and immediate mock receipt only (ms), median '+samples[15].toFixed(2)+', P95 '+samples[28].toFixed(2));
});

test('rebased pending move follows a remote deletion without doubling the peer displacement on retry',async t=>{
  const item={id:'a',kind:'note',x:0,y:0,w:120,h:80,text:'甲'};
  const ink={id:'ink',kind:'stroke',points:[[1,2],[3,4]],width:3,color:'#123456'};
  const board=(x,withInk=false)=>({version:1,elements:[{...item,x},...(withInk?[ink]:[])]});
  const resource={id:'r',board:board(0,true)},session={project:{revision:1,resources:[resource]},writable:true,isShared:true,pending:[]};
  const writes=[],merged=[],first=Promise.withResolvers();
  const controls=createBoardSave({session,resourceId:'r',initialBoard:resource.board,live:()=>({resource}),collaborative:true,
    onMerged:value=>merged.push(value),
    persist(ops){
      writes.push(ops[0]);
      if(writes.length===1){
        session.pending=[{opId:'delayed',ops,context:{sharedBoard:true}}];
        return first.promise;
      }
      resource.board=board(ops[0].upsert[0].x);
      return {status:'saved'};
    }});
  t.after(controls.destroy);
  controls.change(board(5,true));
  const saving=controls.save();
  session.authoritative={resources:[{id:'r',board:board(10)}]};
  resource.board=board(15);session.project.revision++;
  controls.refresh();
  assert.deepEqual(merged.at(-1),board(15));
  resource.board=board(10);session.pending=[];
  first.reject(Object.assign(Error('服务端拒绝'),{code:'SAVE_REJECTED',reason:'STORAGE_ERROR'}));
  await assert.rejects(saving,/拒绝/);
  assert.equal(writes.length,1);
  assert.equal(controls.isDirty(),true);
  await controls.save();
  assert.equal(writes[1].upsert[0].x,15);
  assert.deepEqual(resource.board,board(15));
  assert.equal(controls.isDirty(),false);
});
