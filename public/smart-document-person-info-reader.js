import { smartPersonInfoRequests } from './core/smart-document-person-info-runtime.js';
import { captureResourceSession, matchesResourceSession } from './resource-actions.js';

const batchSize = 40;
const refreshMs = 60_000;
const accountScope = identity => identity && JSON.stringify([identity.appId, identity.companyId, identity.userId]);

export function createProjectSmartPersonInfoReader(session, origin = captureResourceSession(session)) {
  const room = origin.shared ? session.room : undefined;
  const account = room?.authProvider === 'wps' && accountScope(room.wpsIdentity);
  const token = room?.token;
  if (!account || !token || typeof session.request !== 'function') return undefined;
  const isCurrent = () => !session.blocked && session.ready !== false && matchesResourceSession(session, origin)
    && session.room?.authProvider === 'wps' && session.room.token === token && accountScope(session.room.wpsIdentity) === account;
  const assertCurrent = () => { if (!isCurrent()) throw Error('当前 WPS 账号或项目会话已改变'); };
  return { isCurrent, async list(requests, { signal } = {}) {
    assertCurrent();
    const endpoint = `/api/projects/${encodeURIComponent(origin.projectId)}/smart-person-info`;
    const result = await session.request(endpoint, { requests }, { token, signal, method: 'POST' });
    assertCurrent();
    return result;
  } };
}

export function createSmartPersonInfoLoader({ reader, getDocument, resolveRelationSource, onChange }) {
  if (!reader) return undefined;
  let values = new Map(), desiredKey = '', pending, controller, timer, disposed = false;
  const replaceValues = next => {
    const changed = next.size !== values.size || [...next].some(([id, row]) => JSON.stringify(row) !== JSON.stringify(values.get(id)));
    values = next;
    if (changed && onChange) queueMicrotask(() => { if (!disposed) onChange(); });
  };
  function refresh(force = false) {
    if (disposed) return;
    const requests = reader.isCurrent() ? smartPersonInfoRequests(getDocument(), resolveRelationSource) : [];
    const key = requests.length ? JSON.stringify(requests) : '';
    if (key === desiredKey && (!force || pending)) return pending;
    desiredKey = key;
    controller?.abort();
    clearTimeout(timer);
    pending = undefined;
    if (!requests.length) { replaceValues(new Map()); return; }
    const retained = new Map(requests.flatMap(({ contactId, parts }) => {
      const existing = values.get(contactId);
      if (!existing) return [];
      const row = Object.fromEntries(parts.filter(part => Object.hasOwn(existing, part)).map(part => [part, existing[part]]));
      return [[contactId, row]];
    }));
    replaceValues(retained);
    const nextController = new AbortController();
    controller = nextController;
    const { signal } = nextController;
    const current = () => !disposed && !signal.aborted && controller === nextController && reader.isCurrent();
    pending = (async () => {
      const next = new Map();
      for (let index = 0; index < requests.length; index += batchSize) {
        if (!current()) return;
        const batch = requests.slice(index, index + batchSize);
        const { people } = await reader.list(batch, { signal });
        if (!current()) return;
        const partsById = new Map(batch.map(({ contactId, parts }) => [contactId, parts]));
        for (const person of people) {
          const parts = partsById.get(person.id);
          if (!parts) continue;
          const row = Object.fromEntries(parts.filter(part => typeof person.values?.[part] === 'string').map(part => [part, person.values[part]]));
          next.set(person.id, row);
        }
      }
      if (current()) replaceValues(next);
    })().catch(() => { if (current()) replaceValues(new Map()); }).finally(() => {
      if (controller !== nextController || disposed) return;
      pending = undefined;
      timer = setTimeout(() => refresh(true), refreshMs);
    });
    return pending;
  }
  return {
    refresh,
    value: (contactId, part) => !disposed && reader.isCurrent() ? values.get(contactId)?.[part] : undefined,
    destroy() { disposed = true; controller?.abort(); clearTimeout(timer); values.clear(); },
  };
}
