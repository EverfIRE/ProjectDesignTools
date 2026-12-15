import {mergeBoard} from '../collaboration.js';
import {normalizeVisualBoard} from '../core/visual-board.js';
import {planBoardEdit} from '../core/board-edit.js';
import {validateProject} from '../core/operations.js';

const same = (a, b) => a === b || (a?.elements?.length === b?.elements?.length &&
  JSON.stringify(a) === JSON.stringify(b));
const conflict = '白板已被其他操作修改，当前草稿已保留。请先导出草稿，再重新打开页面。';

/** Only completed gestures replace draft. An acknowledgement advances the baseline, never the editor. */
export function createBoardSave({session, resourceId, initialBoard, live, persist,
  collaborative = false, onMerged = () => {}, onState = () => {}, onMessage = () => {}, delay = 600}) {
  let base = structuredClone(initialBoard), draft = base;
  let dirty = false, disposed = false, partialSave = false, timer;
  let writing = null, pending = null, failedLocal = null;
  const isBusy = () => !disposed && !!(writing || pending);
  const isDirty = () => !disposed && (dirty || isBusy());
  const current = () => live().resource.board;

  function schedule() {
    clearTimeout(timer);timer=null;
    if (disposed || writing) return;
    if (pending) {
      // Local failures can update session.status without emitting a project change.
      timer = setTimeout(() => {
        try { reconcile(current()); }
        catch (error) { fail(error); }
      }, 1000);
    } else if (dirty) {
      timer = setTimeout(() => save().catch(() => { /* save has surfaced the error */ }), delay);
    }
  }

  function change(board) {
    if (disposed) return;
    draft = board;
    dirty = !!failedLocal || !same(draft, base);
    if (!isDirty()) onMessage('', false);
    if(!collaborative||!timer)schedule();
    onState();
  }

  // Reapply work done since the snapshot to the authoritative board. This
  // handles both ordinary peer changes and transformed in-flight saves.
  function mergeLatest(previous,latest) {
    const merged=mergeBoard(previous,latest,draft);
    base=latest;draft=merged;dirty=!same(merged,latest);
    onMerged(merged);onMessage('',false);schedule();
  }

  function acknowledge({value, snapshot, partial}) {
    base = value;
    partialSave = !!partial;
    pending = failedLocal = null;
    dirty = (partial || draft !== snapshot) && !same(draft, base);
    onMessage('', false);
    schedule();
    onState();
  }

  function fail(error, batch = pending) {
    clearTimeout(timer);
    pending = null;
    // commitLocal keeps the rejected write in session.project. Only that exact
    // optimistic value may be used as the expected value on a local retry.
    if (batch && !session.isShared && session.status === 'local-unsaved') {
      failedLocal = batch.value;
      dirty = true;
    }
    onMessage(dirty ? (partialSave ? '部分修改已保存，其余修改仍在当前草稿中。' : '') + error.message : '', dirty);
    onState();
  }

  function reconcile(board) {
    if (!pending && !failedLocal) return;
    const confirmed = session.authoritative?.resources?.find(item => item.id === resourceId)?.board;
    if (!pending) {
      // A subsequent local project save may already have persisted this draft.
      if (session.status === 'local' && same(confirmed, failedLocal)) acknowledge({value: failedLocal});
    } else if (same(confirmed, pending.value) && session.status !== 'local-unsaved') {
      acknowledge(pending);
    } else if (session.pending?.some(item => item.opId === pending.requestId) ||
        ['local-saving', 'saving', 'connecting', 'reconnecting'].includes(session.status)) {
      schedule();
    } else {
      fail(new Error(same(board, base) || !session.isShared
        ? '上次保存未获得确认，当前白板草稿已保留。请重试或导出。' : conflict));
    }
  }

  async function save() {
    if (disposed) throw new Error('白板页面已关闭。');
    if (writing) {
      await writing.promise;
      if (!disposed && !writing && !pending && dirty) return save();
      return;
    }
    clearTimeout(timer);timer=null;
    if (!isDirty()) return;
    // All callers wait for the whole sequence, including yields between chunks.
    // An error rejects every waiter before a new manual retry can start.
    writing = {};
    writing.promise = writeAll();
    return writing.promise;
  }

  async function writeAll() {
    let completed = false;
    try {
      while (await writeNext()) {
        await new Promise(resolve => setTimeout(resolve, 0));
        if (disposed || !dirty) break;
      }
      completed = true;
    } finally {
      writing = null;
      if (!disposed) {
        if (completed) schedule();
        onState();
      }
    }
  }

  async function writeNext() {
    let batch;
    try {
      const board = current();
      if (pending) {
        reconcile(board);
        if (pending || !dirty) return;
        clearTimeout(timer);
      }
      if (!session.writable) throw new Error(session.role === 'reader'
        ? '当前为只读访问，白板草稿已保留。请以编辑身份重新加入。'
        : '当前无法保存白板，草稿已保留。请检查连接和编辑权限后重试。');
      if (!same(board, base) && !same(board, failedLocal)) {
        if(!collaborative)throw new Error(conflict);
        mergeLatest(base,board);
      }
      const value = normalizeVisualBoard(draft);
      if (!failedLocal && same(value, base)) { acknowledge({value, snapshot: draft}); return; }
      // Large boards cannot send both snapshots in a single operation.
      // Preserve the complete draft across revision-checked partial acknowledgments.
      const large = collaborative || board.elements.length + value.elements.length > 2500 ||
        new TextEncoder().encode(JSON.stringify([board, value])).length > 1_800_000;
      const plan = large ? planBoardEdit(resourceId, board, value, session.project.revision)
        : {op: {kind: 'resource:update', resourceId, patch: {board: value}, expected: {board: structuredClone(board)}}, board: value};
      const partial = large && !same(plan.board, value);
      if (partial) {
        // Reject a known oversized final project before publishing its first chunk.
        const project = session.project;
        validateProject({...project, resources: project.resources.map(item =>
          item.id === resourceId ? {...item, board: value} : item)}, {compact: true});
      }
      batch = {value: plan.board, snapshot: draft, partial};
      onState();
      const result = await persist([plan.op]);
      if (disposed) return;
      const latest = current();
      if (result.status === 'saved') {
        // A reconnect may acknowledge the write with a newer remote snapshot.
        if (!same(latest, batch.value)){
          if(!collaborative)throw new Error(conflict);
          mergeLatest(batch.value,latest);
          partialSave=!!batch.partial;
          return partialSave&&dirty;
        }
        acknowledge(batch);
        return batch.partial && dirty && draft === batch.snapshot;
      }
      else {
        pending = {...batch, requestId: result.requestId};
        onMessage('白板正在等待保存确认，后续修改会在确认后提交。', false);
        schedule();
        onState();
      }
    } catch (error) {
      if (!disposed) fail(error, batch);
      throw error;
    }
  }

  function refresh() {
    if (disposed || writing) return null;
    let board;
    try { board = current(); }
    catch (error) {
      clearTimeout(timer);
      pending = null;
      onMessage(error.message, true);
      onState();
      return null;
    }
    reconcile(board);
    if (pending || same(board, base) || same(board, failedLocal)) return null;
    if (dirty) {
      if(collaborative){
        try{mergeLatest(base,board);}
        catch(error){fail(error);}
        return null;
      }
      clearTimeout(timer);
      onMessage(conflict, true);
      return null;
    }
    draft = base = structuredClone(board);
    partialSave = false;
    onMessage('', false);
    return structuredClone(draft);
  }

  return {change, refresh, save, isDirty, isBusy, destroy() { disposed = true; clearTimeout(timer); }};
}
