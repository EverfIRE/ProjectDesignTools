const completionType = 'wenshu-wps-auth-complete';
const failure = (code, message) => Object.assign(new Error(message), { code });
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

import { normalizeWpsAvatarUrl, normalizeWpsIdentity } from './core/wps-identity.js';
export { normalizeWpsAvatarUrl, normalizeWpsIdentity };

export async function readWpsStatus({ fetchImpl = globalThis.fetch?.bind(globalThis), signal } = {}) {
  if (typeof fetchImpl !== 'function') throw failure('WPS_UNAVAILABLE', '当前环境无法检查 WPS 登录。');
  const response = await fetchImpl('/api/auth/wps/status', { headers: { Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store', signal });
  const body = await response.json();
  if (!response.ok) throw failure(body?.code || 'WPS_STATUS_FAILED', typeof body?.message === 'string' ? body.message : '无法读取 WPS 登录状态。');
  if (typeof body?.available !== 'boolean' || typeof body?.authenticated !== 'boolean' || body.authenticated && !body.available) throw failure('WPS_INVALID_RESPONSE', '服务返回了无效的 WPS 登录响应。');
  return { available: body.available, authenticated: body.authenticated, ...(body.authenticated ? { identity: normalizeWpsIdentity(body.identity) } : {}), ...(typeof body.message === 'string' ? { message: body.message.slice(0, 1000) } : {}) };
}

/** Popup messages only prompt the original window to recheck its server-owned status. */
function openWpsPopup({ windowImpl = globalThis.window, fetchImpl, isCurrent = () => true, signal, timeoutMs = 180000 },
  { start, type, label, button, readStatus, accepted }) {
  if (!windowImpl?.open || signal?.aborted || !isCurrent()) return Promise.reject(failure('WPS_LOGIN_STALE', '登录表单已关闭或当前工程已改变。'));
  const origin = windowImpl.location.origin;
  const name = `wenshu-wps-${globalThis.crypto?.randomUUID?.() || Date.now().toString(36)}`;
  const popup = windowImpl.open(start, name, 'popup=yes,width=540,height=720,resizable=yes,scrollbars=yes');
  if (!popup) return Promise.reject(failure('WPS_POPUP_BLOCKED', `浏览器阻止了弹窗，请允许弹窗后点击“${button}”重试。`));
  return new Promise((resolve, reject) => {
    let settled = false, verifying = false;
    const cleanup = () => { clearInterval(interval); clearTimeout(timeout); windowImpl.removeEventListener('message', message); signal?.removeEventListener('abort', abort); try { popup.close(); } catch {} };
    const finish = (error, status) => { if (settled) return; settled = true; cleanup(); error ? reject(error) : resolve(status); };
    const valid = () => !signal?.aborted && isCurrent();
    const abort = () => finish(failure('WPS_LOGIN_STALE', '登录表单已关闭或当前工程已改变。'));
    const message = async event => {
      if (event.origin !== origin || event.source !== popup || event.data?.type !== type || typeof event.data.ok !== 'boolean' || settled || verifying) return;
      if (!valid()) { abort(); return; }
      if (!event.data.ok) { finish(failure('WPS_LOGIN_FAILED', `${label}未完成，请重试。`)); return; }
      verifying = true;
      try {
        const status = await readStatus({ fetchImpl, signal });
        if (!valid()) throw failure('WPS_LOGIN_STALE', '登录表单已关闭或当前工程已改变。');
        if (!accepted(status)) throw failure('WPS_LOGIN_UNCONFIRMED', status?.message || `${label}尚未得到服务器确认，请重试。`);
        finish(null, status);
      } catch (error) { finish(error); }
    };
    const interval = setInterval(() => { if (!valid()) abort(); else if (popup.closed && !verifying) finish(failure('WPS_LOGIN_CANCELLED', `${label}窗口已关闭，表单内容已保留。`)); }, 250);
    const timeout = setTimeout(() => finish(failure('WPS_LOGIN_TIMEOUT', `${label}等待超时，表单内容已保留，请重试。`)), timeoutMs);
    windowImpl.addEventListener('message', message); signal?.addEventListener('abort', abort, { once: true });
  });
}

export function openWpsLogin(options = {}) {
  return openWpsPopup(options, { start: '/api/auth/wps/start?returnTo=%2Fwps-auth-complete.html',
    type: completionType, label: 'WPS 登录', button: '登录 WPS',
    readStatus: readWpsStatus, accepted: status => status.available && status.authenticated });
}

export function openWpsCloudFiles({ readStatus, ...options } = {}) {
  return openWpsPopup(options, { start: '/api/auth/wps/cloud-files/start',
    type: 'wenshu-wps-cloud-files-complete', label: 'WPS 云文件授权', button: '授权 WPS 云文件',
    readStatus, accepted: status => status?.available === true && status.authorized === true });
}

export function openWpsCloudRelations({ readStatus, ...options } = {}) {
  return openWpsPopup(options, { start: '/api/auth/wps/cloud-relations/start',
    type: 'wenshu-wps-cloud-relations-complete', label: 'WPS 关联来源授权', button: '授权 WPS 关联来源',
    readStatus, accepted: status => status?.available === true && status.authorized === true });
}

export function openWpsCloudWiki({ readStatus, ...options } = {}) {
  return openWpsPopup(options, { start: '/api/auth/wps/cloud-wiki/start',
    type: 'wenshu-wps-cloud-wiki-complete', label: 'WPS 知识库授权', button: '授权 WPS 知识库',
    readStatus, accepted: status => status?.available === true && status.authorized === true });
}

export function wpsIdentityFields() {
  return '<div class="wps-login-panel" data-wps-identity><p data-wps-status role="status">正在检查 WPS 登录状态…</p><button type="button" class="button outline small" data-wps-login>登录 WPS</button></div>';
}
const sessionScope = session => JSON.stringify([session?.workspace?.workspaceId || session?.workspace?.id || '', session?.project?.id || '', session?.activeLocalProjectId || '', session?.room?.projectId || '', session?.room?.token || '', session?.room?.clientId || '']);

function showProfileAvatar(statusNode, identity) {
  const owner = statusNode.ownerDocument, text = owner.createElement('span');
  text.textContent = statusNode.textContent;
  const avatar = owner.createElement('span');
  avatar.dataset.wpsProfileAvatar = '';
  avatar.dataset.wpsAvatarInitial = Array.from(identity.name.trim() || 'WPS')[0];
  avatar.setAttribute('aria-hidden', 'true');
  if (identity.avatarUrl) {
    const image = owner.createElement('img');
    image.alt = '';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('load', () => image.setAttribute('data-wps-avatar-loaded', ''), { once:true });
    image.addEventListener('error', () => image.remove(), { once:true });
    image.src = identity.avatarUrl;
    avatar.append(image);
  }
  statusNode.replaceChildren(avatar, text);
}

/** Keeps login UI inside its original form without persisting identities or member lists. */
export function bindWpsIdentity(form, { container = form.querySelector?.('[data-wps-identity]'), session, enabled = () => true, isCurrent, getScope = () => '', onAuthenticated, fetchImpl, windowImpl = form.ownerDocument?.defaultView || globalThis.window } = {}) {
  let disposed = false, serial = 0, status = null, flight = null, checking = null;
  const controller = new AbortController(), statusNode = container?.querySelector?.('[data-wps-status]'), button = container?.querySelector?.('[data-wps-login]');
  const current = isCurrent || (() => { const dialog = form.closest?.('dialog'); return !!form.isConnected && (!dialog || dialog.open); });
  const valid = () => !disposed && current() && enabled();
  if (form.ownerDocument && !form.ownerDocument.querySelector('link[data-wps-style]')) { const link = form.ownerDocument.createElement('link'); link.rel = 'stylesheet'; link.href = '/wps-login.css'; link.dataset.wpsStyle = ''; form.ownerDocument.head.append(link); }
  function display(message) {
    if (disposed || !current()) return;
    if (statusNode) {
      statusNode.textContent = message || (status?.authenticated ? `已登录 WPS：${status.identity.name||'WPS 账号'}\n企业 ID：${status.identity.companyId}\n用户 ID：${status.identity.userId}` : status?.available ? '尚未登录 WPS。登录后由服务器按项目成员名单决定权限。' : status?.message || '服务器尚未配置 WPS 登录，当前不能使用此访问方式。');
      if (!message && status?.authenticated && statusNode.ownerDocument) showProfileAvatar(statusNode, status.identity);
    }
    if (button) { button.disabled = !!flight || status?.available === false; button.textContent = status?.authenticated ? '重新登录 WPS' : '登录 WPS'; }
  }
  async function refresh() {
    if (container) container.hidden = !enabled();
    if (!container || !valid()) return null;
    const request = ++serial, scope = sessionScope(session), target = getScope();
    display('正在检查 WPS 登录状态…');
    const work = readWpsStatus({ fetchImpl, signal: controller.signal }).then(value => { if (valid() && request === serial && scope === sessionScope(session) && target === getScope()) { status = value; display(); return value; } return null; }).catch(error => { if (valid() && request === serial) display(error.message); return null; });
    checking = work; return work;
  }
  async function login() {
    if (flight) return flight;
    if (!valid()) throw failure('WPS_LOGIN_STALE', '登录表单已关闭或访问方式已改变。');
    if (status?.available === false) throw failure('WPS_UNAVAILABLE', status.message || '服务器尚未配置 WPS 登录。');
    const scope = sessionScope(session), target = getScope(), original = () => valid() && scope === sessionScope(session) && target === getScope();
    flight = openWpsLogin({ windowImpl, fetchImpl, signal: controller.signal, isCurrent: original }); display('正在等待 WPS 登录，当前表单内容已保留…');
    try { const value = await flight; if (!original()) throw failure('WPS_LOGIN_STALE', '当前工程或表单已改变，请重新操作。'); status = value; return value; }
    finally { flight = null; display(); }
  }
  async function ensureAuthenticated() {
    if (!enabled()) return null;
    if (!valid()) throw failure('WPS_LOGIN_STALE', '当前工程或表单已改变，请重新操作。');
    const scope = sessionScope(session), target = getScope();
    if (!status) await (checking || refresh());
    if (!valid() || scope !== sessionScope(session) || target !== getScope()) throw failure('WPS_LOGIN_STALE', '当前工程或表单已改变，请重新操作。');
    if (status?.authenticated) { const value = await refresh(); if (value?.authenticated) return value; if(!value)throw failure('WPS_LOGIN_REQUIRED','WPS 身份尚未确认，请重试。'); }
    return login();
  }
  const click = async () => { try { const value = await login(); if (valid()) onAuthenticated?.(value); } catch (error) { if (valid()) display(error.message); } };
  button?.addEventListener('click', click);
  return { refresh, ensureAuthenticated, get status() { return status; }, dispose() { if (disposed) return; disposed = true; serial++; controller.abort(); button?.removeEventListener('click', click); } };
}

/** Resume the original submit only after identity is freshly verified in the same context. */
export function bindWpsSubmitGate(form, { enabled, ensureAuthenticated, session, getScope = () => '', isCurrent = () => form.isConnected, onError = () => {} }) {
  let disposed = false, pass = false, pending = false;
  const submit = event => {
    if (disposed || !enabled() || pass) { pass = false; return; }
    event.preventDefault(); event.stopImmediatePropagation();
    if (pending) return;
    pending = true; const submitter = event.submitter, workspace = sessionScope(session), target = getScope();
    Promise.resolve().then(ensureAuthenticated).then(() => {
      if (disposed || !isCurrent() || !enabled() || workspace !== sessionScope(session) || target !== getScope()) return;
      pass = true; form.requestSubmit(submitter?.isConnected && !submitter.disabled ? submitter : undefined);
    }).catch(error => { if (!disposed && isCurrent()) onError(error); }).finally(() => { pending = false; });
  };
  form.addEventListener?.('submit', submit, true);
  return { dispose() { disposed = true; form.removeEventListener?.('submit', submit, true); } };
}
