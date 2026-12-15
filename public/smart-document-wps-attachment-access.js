import { openWpsCloudFiles } from './wps-login.js';

export function createSmartWpsAttachmentAccess(session, origin, assertContext, windowImpl) {
  const room = session.room, token = room?.token;
  if (!origin.shared || room?.authProvider !== 'wps' || !room.wpsIdentity || !token
    || typeof session.request !== 'function') return;
  const endpoint = '/api/projects/' + encodeURIComponent(origin.projectId) + '/wps-cloud-files';

  function check(requireEditor = false) {
    assertContext();
    const live = session.room;
    if (live?.token !== token || live.projectId !== origin.projectId || live.authProvider !== 'wps') {
      throw Error('当前 WPS 账号或工程会话已改变。');
    }
    if (requireEditor && !session.writable) throw Error('当前没有编辑此工程的权限。');
  }

  async function query(suffix, body, { signal, requireEditor = false } = {}) {
    signal?.throwIfAborted();
    check(requireEditor);
    const result = await session.request(endpoint + suffix, body, { token, signal, method: body === undefined ? 'GET' : 'POST' });
    signal?.throwIfAborted();
    check(requireEditor);
    return result;
  }

  const status = ({ signal } = {}) => query('/status', undefined, { signal });
  return {
    status,
    assertSelectionAccess: () => check(true),
    authorize: ({ signal } = {}) => openWpsCloudFiles({ signal, readStatus: status, windowImpl, isCurrent() {
      try { check(); return true; } catch { return false; }
    } }),
    list({ view, query: keyword, cursor, driveId, parentId, signal }) {
      const params = new URLSearchParams({ view });
      for (const [key, value] of Object.entries({ query: keyword, cursor, driveId, parentId })) if (value) params.set(key, value);
      return query('?' + params, undefined, { signal, requireEditor: true });
    },
    select: (entries, { signal } = {}) => query('/select', { entries }, { signal, requireEditor: true }),
    download: ({ url, wpsSource }, { signal } = {}) => query('/download', { url, wpsSource }, { signal }),
  };
}
