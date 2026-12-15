import { normalizeSmartDocument } from './core/smart-document.js';
import { normalizeSmartWpsRelationSource, smartWpsRelationSourceId, stableWpsCloudOriginalLink } from './core/smart-document-wps-source.js';
import { captureResourceSession, matchesResourceSession } from './resource-actions.js';
import { openWpsCloudRelations, openWpsCloudWiki } from './wps-login.js';

const refreshInterval = 60_000;
const sameSource = (left, right) => left?.driveId === right?.driveId && left?.fileId === right?.fileId;
const accountKey = account => account && JSON.stringify([account.appId, account.companyId, account.userId]);
const stale = () => new DOMException('WPS 关联来源请求已失效', 'AbortError');

function readSource(result, id, expected) {
  const value = result?.source;
  if (value?.id !== id || !sameSource(value.wpsSource, expected) || typeof value.title !== 'string' || !value.title.trim()) {
    throw Error('WPS 返回的关联来源与所选文件不一致。');
  }
  const url = stableWpsCloudOriginalLink(value.url);
  const updatedAt = typeof value.updatedAt === 'string' && Number.isFinite(Date.parse(value.updatedAt)) ? value.updatedAt : undefined;
  return { id, wpsSource: expected, title: value.title, document: normalizeSmartDocument(value.document),
    updatedAt,
    ...(url ? { url } : {}),
    ...(Array.isArray(value.warnings) ? { warnings: value.warnings.filter(warning => typeof warning === 'string') } : {}) };
}

/** Live table projections have no serialization path or shared cache outside their host. */
export function createWpsRelationReader({ session, origin, assertContext, getSavedDocument, onChange, windowImpl = globalThis.window } = {}) {
  if (!session) return undefined;
  origin ??= captureResourceSession(session);
  const room = origin.shared ? session.room : undefined;
  const account = room?.authProvider === 'wps' && accountKey(room.wpsIdentity), token = room?.token;
  if (!account || !token || typeof session.request !== 'function') return undefined;

  const endpoint = `/api/projects/${encodeURIComponent(origin.projectId)}/wps-cloud-relations`;
  const cache = new Map(), tickets = new Map(), manualReads = new Map();
  let scope = new AbortController(), disposed = false, inactive = false, writable = !!session.writable;
  let flight, desiredKey, timer, notificationPending = false, serial = 0;

  function notify() {
    if (!onChange || disposed || notificationPending) return;
    notificationPending = true;
    queueMicrotask(() => {
      notificationPending = false;
      if (!disposed) onChange();
    });
  }

  function forget(id) {
    tickets.delete(id);
    if (cache.delete(id)) notify();
  }

  function invalidate() {
    scope.abort();
    scope = new AbortController();
    flight?.controller.abort();
    flight = undefined;
    desiredKey = undefined;
    clearTimeout(timer);
    tickets.clear();
    manualReads.clear();
    if (cache.size) { cache.clear(); notify(); }
  }

  function isCurrent() {
    if (disposed) return false;
    const live = session.room;
    let current = !session.blocked && session.ready !== false && matchesResourceSession(session, origin)
      && live?.authProvider === 'wps' && live.token === token && accountKey(live.wpsIdentity) === account;
    if (current) {
      try { current = assertContext?.() !== false; }
      catch { current = false; }
    }
    if (!current && !inactive || writable !== !!session.writable) invalidate();
    inactive = !current;
    writable = !!session.writable;
    return current;
  }

  function assertCurrent(edit = false) {
    if (!isCurrent()) throw Error('当前 WPS 账号或项目会话已改变。');
    if (edit && !session.writable) throw Error('当前没有编辑此工程的权限。');
  }

  async function query(suffix, body, { signal, edit } = {}) {
    assertCurrent(edit);
    const activeSignal = signal ? AbortSignal.any([scope.signal, signal]) : scope.signal;
    activeSignal.throwIfAborted();
    let result;
    try {
      result = await session.request(endpoint + suffix, body, { token, signal: activeSignal, method: body === undefined ? 'GET' : 'POST' });
    } catch (error) {
      if (!activeSignal.aborted && isCurrent() && error?.code !== 'WPS_WIKI_REAUTHORIZE'
        && (error?.status === 401 || error?.code === 'WPS_CLOUD_REAUTHORIZE')) invalidate();
      throw error;
    }
    assertCurrent(edit);
    activeSignal.throwIfAborted();
    return result;
  }

  function savedSources() {
    const entries = new Map();
    for (const table of getSavedDocument?.()?.tables ?? []) for (const field of table.fields) {
      const settings = field.recordLinkSettings;
      if (settings?.wpsSource && settings.sourceResourceId) entries.set(settings.sourceResourceId, settings.wpsSource);
    }
    return entries;
  }

  function store({ updatedAt, ...source }, saved) {
    const previous = cache.get(source.id)?.source;
    const current = previous && JSON.stringify(previous) === JSON.stringify(source) ? previous : source;
    cache.set(source.id, { source:current, saved, readAt:updatedAt ?? new Date().toISOString() });
    if (current !== previous) notify();
    return current;
  }

  async function status({ signal } = {}) {
    const current = scope;
    const result = await query('/status', undefined, { signal });
    if (typeof result?.available !== 'boolean' || typeof result.authorized !== 'boolean' || result.authorized && !result.available) {
      throw Error('WPS 关联来源授权状态无效。');
    }
    if (current === scope && !result.authorized) invalidate();
    return result;
  }

  function schedule() {
    clearTimeout(timer);
    if (disposed || inactive || !cache.size && !desiredKey) return;
    timer = setTimeout(async () => {
      if (!isCurrent()) return;
      if (savedSources().size) await refresh(true);
      else {
        try { await status(); } catch {}
        if (cache.size) schedule();
      }
    }, refreshInterval);
  }

  function wikiStatus({ signal } = {}) {
    return query('/wiki/status', undefined, { signal, edit: true });
  }

  function refresh(force = false) {
    if (!isCurrent()) return undefined;
    const entries = savedSources();
    const key = entries.size ? JSON.stringify([...entries].sort(([a], [b]) => a.localeCompare(b))) : '';
    if (key === desiredKey && (!force || flight)) return flight?.promise;
    desiredKey = key;
    flight?.controller.abort();
    flight = undefined;
    clearTimeout(timer);
    for (const [id, value] of cache) {
      if (entries.has(id)) value.saved = true;
      else if (value.saved) forget(id);
    }
    if (!entries.size) { schedule(); return undefined; }

    const controller = new AbortController();
    const load = { controller };
    flight = load;
    const current = () => flight === load && !controller.signal.aborted && isCurrent();
    load.promise = (async () => {
      for (const [id, wpsSource] of entries) {
        if (!current()) return;
        if (manualReads.has(id)) continue;
        const ticket = ++serial;
        tickets.set(id, ticket);
        try {
          const result = await query('/read', { entries: [wpsSource] }, { signal: controller.signal });
          if (current() && tickets.get(id) === ticket && sameSource(savedSources().get(id), wpsSource)) {
            store(readSource(result, id, wpsSource), true);
          }
        } catch {
          if (current() && tickets.get(id) === ticket) forget(id);
        }
      }
    })().finally(() => {
      if (flight !== load) return;
      flight = undefined;
      schedule();
    });
    return load.promise;
  }

  async function refreshSource(id, { signal } = {}) {
    assertCurrent();
    signal?.throwIfAborted();
    const cached = cache.get(id);
    if (!cached) throw Error('WPS 关联来源已不可用');
    const { wpsSource } = cached.source;
    const saved = sameSource(savedSources().get(id), wpsSource);
    if (!saved && cached.saved) throw stale();
    assertCurrent(!saved);
    const ticket = ++serial;
    tickets.set(id, ticket);
    manualReads.set(id, ticket);
    const current = () => isCurrent() && tickets.get(id) === ticket && !signal?.aborted
      && (!saved || sameSource(savedSources().get(id), wpsSource));
    try {
      const result = await query(saved ? '/read' : '/select', {
        entries:[wpsSource], ...(saved ? { refresh:true } : {}),
      }, { signal, edit:!saved });
      if (!current()) throw stale();
      store(readSource(result, id, wpsSource), sameSource(savedSources().get(id), wpsSource));
    } catch (error) {
      if (current()) forget(id);
      throw error;
    } finally {
      if (manualReads.get(id) === ticket) manualReads.delete(id);
      if (!flight) schedule();
    }
  }

  const page = windowImpl?.document;
  function refreshVisibleSources() {
    if (page?.visibilityState === 'visible' && savedSources().size) void refresh(true);
  }
  page?.addEventListener('visibilitychange', refreshVisibleSources);
  windowImpl?.addEventListener('focus', refreshVisibleSources);

  return {
    status,
    wiki: {
      status: wikiStatus,
      authorize({ signal, ...options } = {}) {
        assertCurrent(true);
        const activeSignal = signal ? AbortSignal.any([scope.signal, signal]) : scope.signal;
        return openWpsCloudWiki({ ...options, signal: activeSignal, readStatus: wikiStatus, isCurrent });
      },
      list({ query: keyword, cursor, spaceId, nodeId, signal } = {}) {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries({ query: keyword, cursor, spaceId, nodeId })) {
          if (value !== undefined && value !== null && value !== '') params.set(key, value);
        }
        return query('/wiki?' + params, undefined, { signal, edit: true });
      },
      async select({ spaceId, nodeId }, { signal } = {}) {
        const result = await query('/wiki/select', { spaceId, nodeId }, { signal, edit: true });
        const wpsSource = normalizeSmartWpsRelationSource(result?.source?.wpsSource);
        const id = smartWpsRelationSourceId(wpsSource);
        tickets.set(id, ++serial);
        const source = store(readSource(result, id, wpsSource), savedSources().has(id));
        if (!flight) schedule();
        return { source };
      },
    },
    async authorize({ signal, ...options } = {}) {
      assertCurrent();
      const activeSignal = signal ? AbortSignal.any([scope.signal, signal]) : scope.signal;
      const access = await openWpsCloudRelations({ ...options, signal: activeSignal, readStatus: status, isCurrent });
      assertCurrent();
      activeSignal.throwIfAborted();
      invalidate();
      await refresh(true);
      return access;
    },
    list({ view = 'recent', query: keyword, cursor, driveId, parentId, signal } = {}) {
      const params = new URLSearchParams({ view });
      for (const [key, value] of Object.entries({ query: keyword, cursor, driveId, parentId })) {
        if (value !== undefined && value !== null && value !== '') params.set(key, value);
      }
      return query('?' + params, undefined, { signal, edit: true });
    },
    async select(entries, { signal } = {}) {
      assertCurrent(true);
      if (!Array.isArray(entries) || entries.length !== 1) throw Error('请选择一个 WPS 多维表格。');
      const wpsSource = normalizeSmartWpsRelationSource(entries[0]);
      const id = smartWpsRelationSourceId(wpsSource), ticket = ++serial;
      tickets.set(id, ticket);
      const result = await query('/select', { entries: [wpsSource] }, { signal, edit: true });
      if (tickets.get(id) !== ticket) throw stale();
      const source = store(readSource(result, id, wpsSource), savedSources().has(id));
      if (!flight) schedule();
      return { source };
    },
    resolve(id, wpsSource) {
      if (!isCurrent() || !wpsSource) return undefined;
      const source = cache.get(id)?.source;
      return source && sameSource(source.wpsSource, wpsSource) ? source.document : undefined;
    },
    listCached: () => isCurrent() ? [...cache.values()].map(({ source }) => source) : [],
    info(id) {
      const entry = isCurrent() && cache.get(id);
      return entry ? { title:entry.source.title, readAt:entry.readAt, ...(entry.source.url ? { url:entry.source.url } : {}) } : undefined;
    },
    hasSavedSources: () => isCurrent() && savedSources().size > 0,
    refresh,
    refreshSource,
    destroy() {
      if (disposed) return;
      disposed = true;
      page?.removeEventListener('visibilitychange', refreshVisibleSources);
      windowImpl?.removeEventListener('focus', refreshVisibleSources);
      invalidate();
    },
  };
}
