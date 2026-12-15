const debounceMs = 650;
const snapshot = value => ({ value, key: JSON.stringify(value) });

export function createRichTextAutosave({ initialValue, save, canSave, onState }) {
  let latest = snapshot(initialValue), acknowledged = latest.key;
  let timer, pending, failure, dueAt = 0;
  let suspended = false, flushing = false, stopped = false, flushRevision = 0;

  function paint() {
    if (stopped) return;
    if (pending) onState('saving');
    else if (suspended) onState('paused');
    else if (latest.key === acknowledged) onState('saved');
    else if (failure?.key === latest.key) onState('error', failure.error);
    else onState('queued');
  }
  function schedule() {
    clearTimeout(timer);
    paint();
    if (stopped || suspended || flushing || pending || latest.key === acknowledged || failure?.key === latest.key) return;
    timer = setTimeout(start, Math.max(0, dueAt - Date.now()));
  }
  function start() {
    clearTimeout(timer);
    const request = latest;
    pending = Promise.resolve().then(() => {
      if (stopped || !canSave()) throw Error('编辑权限或记录位置已改变');
      return save(request.value);
    }).then(result => {
      if (result === false) throw Error('富文本尚未保存，请重试');
      acknowledged = request.key;
      failure = undefined;
    }).catch(error => {
      failure = { key: request.key, error };
    }).finally(() => {
      pending = undefined;
      schedule();
    });
    paint();
    return pending;
  }
  function stage(value) {
    const next = snapshot(value);
    if (suspended || next.key !== latest.key) dueAt = Date.now() + debounceMs;
    latest = next;
    suspended = false;
    schedule();
  }
  function pause() {
    suspended = true;
    schedule();
  }
  function retry() {
    if (!stopped && !suspended && !pending && failure?.key === latest.key) return start();
  }
  async function flush(value) {
    const revision = ++flushRevision;
    flushing = true;
    stage(value);
    // A deliberate close can retry a previously observed failure once. A
    // failure first seen while closing stays visible for the user to resolve.
    let retryFailure = !pending && failure?.key === latest.key;
    try {
      while (!stopped && revision === flushRevision) {
        if (pending) { await pending; continue; }
        if (acknowledged === latest.key) return true;
        if (!retryFailure && failure?.key === latest.key) throw failure.error;
        retryFailure = false;
        await start();
      }
      return false;
    } finally {
      if (revision === flushRevision) {
        flushing = false;
        schedule();
      }
    }
  }
  return {
    stage, pause, retry, flush,
    cancelFlush() {
      flushRevision++;
      flushing = false;
      schedule();
    },
    dispose() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
