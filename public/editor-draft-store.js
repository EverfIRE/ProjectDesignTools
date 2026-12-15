import {makeId} from './core/graph.js';

const legacyNamespaces = {fields:'wiki-drafts',home:'home-draft',source:'drafts'};
export const isDraftWriter = id => typeof id === 'string' && /^draft_[A-Za-z0-9_]{1,58}$/.test(id);
const prefix = (session,projectId,kind) => session.storageKey(`linkweave:editor-draft:${kind}:${projectId}:`);
const legacyKey = (session,projectId,kind) => session.storageKey(`linkweave:${legacyNamespaces[kind]}:${projectId}`);

// Reload and Back return to their own draft. A new navigation uses a new
// writer and can explicitly recover a copy from a previous editor.
export function editorDraftWriter(history) {
  const navigation=performance.getEntriesByType('navigation')[0]?.type;
  const stored=history.state?.wenshuDraftWriter;
  if(['reload','back_forward'].includes(navigation)&&isDraftWriter(stored))return stored;
  return makeId('draft');
}

export function rememberEditorDraftWriter(history, writer) {
  if (history.state?.wenshuDraftWriter !== writer) history.replaceState({...history.state,wenshuDraftWriter:writer}, '');
}

export function editorDraftStore(session, kind) {
  function key(projectId, writer) {
    return writer === 'legacy' ? legacyKey(session,projectId,kind)
      : isDraftWriter(writer) ? prefix(session,projectId,kind)+writer : null;
  }
  function read(projectId, writer) {
    try {
      const path = key(projectId,writer);
      if (!path) return null;
      const raw = localStorage.getItem(path);
      if (!raw) return null;
      const item = JSON.parse(raw);
      const value = writer === 'legacy' ? item : item?.value;
      if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length) return null;
      if (kind==='home' ? !value.base||!Array.isArray(value.value?.modules)
        : Object.values(value).some(entry=>!entry||typeof entry!=='object')) return null;
      return {writer, raw, value, updatedAt:writer === 'legacy' ? null : item.updatedAt};
    } catch { return null; }
  }
  function write(projectId, writer, value) {
    try {
      const path = key(projectId,writer);
      if (!path) return false;
      if (!value || !Object.keys(value).length) localStorage.removeItem(path);
      else {
        const data = JSON.stringify(value);
        const previous = localStorage.getItem(path);
        if (writer==='legacy' ? previous===data : previous?.startsWith(`{"value":${data},"updatedAt":`)) return true;
        localStorage.setItem(path,writer==='legacy'?data:`{"value":${data},"updatedAt":${Date.now()}}`);
      }
      return true;
    } catch { return false; }
  }
  function* otherWriters(projectId, currentWriter) {
    try {
      const start = prefix(session,projectId,kind);
      if (currentWriter!=='legacy'&&localStorage.getItem(legacyKey(session,projectId,kind))!==null) yield 'legacy';
      for (let i=0;i<localStorage.length;i++) {
        const path=localStorage.key(i);
        if (path?.startsWith(start)) {
          const writer=path.slice(start.length);
          if (writer!==currentWriter&&isDraftWriter(writer)) yield writer;
        }
      }
    } catch { /* A blocked store has no recoverable records. */ }
  }
  function list(projectId, currentWriter) {
    return [...otherWriters(projectId,currentWriter)].map(writer=>read(projectId,writer))
      .filter(Boolean).sort((a,b)=>(b.updatedAt??0)-(a.updatedAt??0)||a.writer.localeCompare(b.writer));
  }
  function discard(projectId, record) {
    try {
      const path=key(projectId,record.writer);
      if (!path||localStorage.getItem(path)!==record.raw) return false;
      localStorage.removeItem(path);
      return true;
    } catch { return false; }
  }
  return {read,write,list,discard,hasOther:(projectId,writer)=>!otherWriters(projectId,writer).next().done};
}
