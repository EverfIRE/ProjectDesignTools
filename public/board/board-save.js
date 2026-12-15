import {mergeBoard} from '../collaboration.js';
import {prepareBoardWrite,sameBoardValue as same} from '../core/board-edit.js';
import {observePersistenceOutcomes} from '../automation-session.js';
import {validateProject,removeBoardItems} from '../core/operations.js';

const conflict = '白板已被其他操作修改，当前草稿已保留。请先导出草稿，再重新打开页面。';

// A pure erasure is an ordered subset of a validated board. Reuse unchanged
// elements, checking every survivor and endpoint before taking the short path.
function deletionPlan(resourceId,before,after,expectedRevision) {
  if (after.elements.length>=before.elements.length) return;
  const remove=[];
  let i=0;
  for(const el of before.elements){
    if(el.id!==after.elements[i]?.id)remove.push(el.id);
    else if(!same(el,after.elements[i++]))return;
  }
  if(i!==after.elements.length)return;
  const board=removeBoardItems(before.elements,remove);
  return {target:board,board,op:{kind:'resource:board-edit',resourceId,expectedRevision,upsert:[],remove}};
}

/** Only completed gestures replace draft. An acknowledgement advances the baseline, never the editor. */
export function createBoardSave({session, resourceId, initialBoard, live, persist,
  collaborative = false, onMerged = () => {}, onState = () => {}, onMessage = () => {},
  onSkippedRemoval = () => {}, onLostText = () => {}, delay = 600}) {
  let base = structuredClone(initialBoard), draft = base;
  let dirty = false, disposed = false, partialSave = false, timer;
  let writing = null, pending = null, failedLocal = null;
  const isBusy = () => !disposed && !!(writing || pending);
  const isDirty = () => !disposed && (dirty || isBusy());
  const current = () => live().resource.board;

  let immediate,stopObserving;
  function unschedule() {
    clearTimeout(timer);timer=null;immediate=null;
  }
  function schedule() {
    unschedule();
    if (disposed || writing) return;
    if (pending) {
      // Local failures can update session.status without emitting a project change.
      timer = setTimeout(() => {
        try { reconcile(current()); }
        catch (error) { fail(error); }
      }, 1000);
    } else if (dirty) {
      const flush=()=>save().catch(()=>{ /* save has surfaced the error */ });
      if(collaborative&&delay===0){
        // Coalesce synchronous gesture updates without the browser timer clamp.
        immediate=flush;
        queueMicrotask(()=>{if(immediate===flush)flush();});
      }else timer=setTimeout(flush,delay);
    }
  }

  function change(board) {
    if (disposed) return;
    draft = board;
    dirty = !!failedLocal || !same(draft, base);
    if (!isDirty()) onMessage('', false);
    if(!collaborative||(!timer&&!immediate))schedule();
    onState();
  }

  // Reapply work done since the snapshot to the authoritative board. This
  // handles both ordinary peer changes and transformed in-flight saves.
  function preserveText(previous,latest){
    if(!collaborative||previous===latest)return;
    const retained=new Set(latest.elements.map(el=>el.id));
    let original;
    for(const el of draft.elements){
      if(retained.has(el.id))continue;
      const field=el.kind==='note'?'text':el.kind==='edge'?'label':el.kind==='frame'?'title':null;
      if(!field||!el[field])continue;
      original??=new Map(previous.elements.map(item=>[item.id,item]));
      const prior=original.get(el.id);
      if(prior&&prior[field]!==el[field])onLostText(el.id,el[field]);
    }
  }

  function mergeLatest(previous,latest) {
    const merged=same(previous,draft)?latest:mergeBoard(previous,latest,draft,{onSkippedRemoval});
    if(merged!==draft)preserveText(previous,latest);
    base=latest;draft=merged;dirty=!same(merged,latest);
    onMerged(merged);onMessage('',false);schedule();
  }

  function mergeAcknowledged(batch,latest) {
    // Only the work made after the sent snapshot is still ours to apply.
    // Keep that origin even if a conflicting newer gesture needs review.
    base=batch.value;
    partialSave=!!batch.partial;
    dirty=true;
    mergeLatest(base,latest);
  }

  function acknowledge({value, snapshot, partial}) {
    base = value;
    partialSave = !!partial;
    stopObserving?.();stopObserving=null;
    pending = failedLocal = null;
    dirty = (partial || draft !== snapshot) && !same(draft, base);
    onMessage('', false);
    schedule();
    onState();
  }

  function fail(error, batch = pending) {
    unschedule();
    stopObserving?.();stopObserving=null;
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
    } else if(pending.confirmed&&confirmed&&!same(confirmed,pending.value)){
      const batch=pending;
      stopObserving?.();stopObserving=null;pending=null;
      try{mergeAcknowledged(batch,confirmed);}
      catch(error){fail(error);return false;}
      onState();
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
    unschedule();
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
        unschedule();
      }
      if (!session.writable) throw new Error(session.role === 'reader'
        ? '当前为只读访问，白板草稿已保留。请以编辑身份重新加入。'
        : '当前无法保存白板，草稿已保留。请检查连接和编辑权限后重试。');
      if (!same(board, base) && !same(board, failedLocal)) {
        if(!collaborative)throw new Error(conflict);
        mergeLatest(base,board);
      }
      const plan=(collaborative&&deletionPlan(resourceId,board,draft,session.project?.revision)) ||
        prepareBoardWrite(resourceId,board,draft,session.project?.revision,collaborative,!!failedLocal);
      if(!plan){acknowledge({value:board,snapshot:draft});return;}
      const partial=plan.board!==plan.target;
      if (partial) {
        // Reject a known oversized final project before publishing its first chunk.
        const project = session.project;
        validateProject({...project, resources: project.resources.map(item =>
          item.id === resourceId ? {...item, board: plan.target} : item)}, {compact: true});
      }
      batch = {value: plan.board, snapshot: draft, partial, remove:plan.op.remove};
      onState();
      const previousId=session.pending?.at(-1)?.opId;
      const saving = persist([plan.op]);
      if (collaborative) {
        const own=session.pending?.at(-1);
        if (own?.opId && own.opId!==previousId && own.context?.sharedBoard && own.ops[0].resourceId===resourceId) {
          batch.requestId=own.opId;
          writing.preview=batch;
        }
      }
      const result = await saving;
      if (disposed) return;
      const latest = current();
      if (result.status === 'saved') {
        for(const id of result.skippedBoardRemovals??[])onSkippedRemoval(id,true);
        // A reconnect may acknowledge the write with a newer remote snapshot.
        if (!same(latest, batch.value)){
          if(!collaborative)throw new Error(conflict);
          mergeAcknowledged(batch,latest);
          return partialSave&&dirty;
        }
        acknowledge(batch);
        return batch.partial && dirty && draft === batch.snapshot;
      }
      else {
        pending = {...batch, requestId: result.requestId};
        if(collaborative&&session.callbacks){
          // The observer in commitAutomation timed out. A later transformed
          // acknowledgement is not byte-identical to the requested board.
          // Remember its identity so refresh won't replay an accepted move.
          stopObserving=observePersistenceOutcomes(session,outcome=>{
            if(outcome.opId===pending?.requestId&&outcome.status==='ack'){
              pending.confirmed=true;
              for(const id of outcome.skippedBoardRemovals??[])onSkippedRemoval(id,true);
            }
          });
        }
        onMessage('白板正在等待保存确认，后续修改会在确认后提交。', false);
        schedule();
        onState();
      }
    } catch (error) {
      if (!disposed && collaborative && batch && error.code==='SAVE_REJECTED' && (!error.reason||error.reason==='CONFLICT')) {
        // A concurrent eraser can win while this request is on the wire.
        // Retry only the surviving changes, never recreate an erased item.
        try {
          const latest=current();
          const ids=new Set(latest.elements.map(el=>el.id));
          if (base.elements.some(el=>!ids.has(el.id)) || batch.remove?.length&&!same(base,latest) || same(draft,latest)) {
            mergeLatest(base,latest);
            return dirty;
          }
        } catch (conflict) { error=conflict; }
      }
      if (!disposed) fail(error, batch);
      throw error;
    }
  }

  function refresh() {
    if (disposed) return null;
    if (writing || pending) {
      // The session has already rebased the optimistic operation. Follow
      // unrelated remote edits even while its durable receipt is delayed.
      const sent=writing?.preview??pending;
      if (collaborative && sent && session.pending?.some(item=>item.opId===sent.requestId)) {
        let latest;
        try {latest=current();} catch {return null;}
        const confirmed=session.authoritative?.resources?.find(r=>r.id===resourceId)?.board;
        if (confirmed && sent.remove?.length && confirmed!==sent.observed) {
          sent.observed=confirmed;
          const remaining=new Set(confirmed.elements.map(el=>el.id));
          sent.remove=sent.remove.filter(id=>{
            if(remaining.has(id))return true;
            onSkippedRemoval(id,true);
            return false;
          });
        }
        if (!same(latest,sent.value)) {
          try {
            const merged=mergeBoard(sent.value,latest,draft,{onSkippedRemoval});
            preserveText(base,latest);
            // The optimistic value already contains the peer's displacement.
            // Anchor any later rejection/retry to that same revision.
            if(confirmed)base=confirmed;
            sent.value=latest;
            draft=merged;
            onMerged(merged);
          } catch { /* Let the normal confirmed merge report a conflict. */ }
        }
        return null;
      }
      if(writing)return null;
    }
    let board;
    try { board = current(); }
    catch (error) {
      unschedule();
      stopObserving?.();stopObserving=null;
      pending = null;
      onMessage(error.message, true);
      onState();
      return null;
    }
    if(reconcile(board)===false)return null;
    if (pending || same(board, base) || same(board, failedLocal)) return null;
    if (dirty) {
      if(collaborative){
        try{mergeLatest(base,board);}
        catch(error){fail(error);}
        return null;
      }
      unschedule();
      onMessage(conflict, true);
      return null;
    }
    // The shared session replaces changed items immutably. Local imports
    // retain their independent snapshot and editable copy.
    draft = base = collaborative?board:structuredClone(board);
    partialSave = false;
    onMessage('', false);
    return collaborative?draft:structuredClone(draft);
  }

  return {change, refresh, save, isDirty, isBusy, destroy() { disposed = true; unschedule(); stopObserving?.(); }};
}
