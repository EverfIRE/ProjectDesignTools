import {mountAvatar} from './member-avatars.js';
import {isWorkspaceDomain, workspaceHttpsOrigin, wpsOriginMismatch} from './core/workspace-origin.js';
const completionType = 'wenshu-wps-auth-complete';
const failure = (code, message) => Object.assign(new Error(message), { code });
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

import { normalizeWpsAvatarUrl, normalizeWpsIdentity } from './core/wps-identity.js';
export { normalizeWpsAvatarUrl, normalizeWpsIdentity };

export const wpsPrincipal = identity => JSON.stringify([identity.appId, identity.companyId, identity.userId]);

export function wpsFailureMessage(code, label = 'WPS 登录', retry = '请返回原窗口重试。') {
  const reason = new Map([
    ['WPS_AUTH_DENIED', '授权已取消，' + retry],
    ['WPS_CODE_INVALID', '授权码无效，请重新登录。'],
    ['WPS_UNAVAILABLE', '服务不可用，请管理员检查应用配置。'],
    ['WPS_IDENTITY_INVALID', '无法验证账号信息，请重新登录。'],
    ['WPS_SESSION_EXPIRED', '登录已过期，请重新登录。'],
    ['WPS_CLOUD_SESSION_INVALID', '登录已过期，请重新登录后再授权。'],
    ['WPS_CLOUD_IDENTITY_MISMATCH', '授权账号与登录账号不一致，请核对后重试。'],
    ['SERVER_BUSY', '服务器繁忙，请稍后重试。'],
    ['WPS_TIMEOUT', '连接 WPS 超时，请重试。'],
    ['WPS_NETWORK_ERROR', '无法连接 WPS，请检查服务器网络。'],
    ['WPS_HTTP_ERROR', 'WPS 服务请求失败，请稍后重试。'],
    ['WPS_OAUTH_REJECTED', '授权被拒绝，请检查授权范围和应用配置。'],
    ['WPS_USER_REJECTED', '无法取得账号资料，请检查应用权限。'],
    ['WPS_RESPONSE_INVALID', 'WPS 返回的账号或授权信息不完整。'],
    ['WPS_CONFIG_INVALID', '请管理员核对应用配置与回调地址。'],
    ['WPS_STATE_INVALID', '授权请求已失效，请在原浏览器重新登录。'],
  ]).get(code);
  return label + '未完成，' + (reason || retry);
}

async function authRequest(action, { fetchImpl = globalThis.fetch?.bind(globalThis), signal, identity } = {}) {
  if (typeof fetchImpl !== 'function') throw failure('WPS_UNAVAILABLE', '当前环境无法检查 WPS 登录。');
  const headers = { Accept: 'application/json' };
  if (identity) headers['X-WPS-Expected-Principal'] = encodeURIComponent(wpsPrincipal(normalizeWpsIdentity(identity)));
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once:true });
  if (signal?.aborted) cancel();
  const timer = setTimeout(cancel, 15000);
  try {
    const response = await fetchImpl('/api/auth/wps/' + action, { method: identity ? 'POST' : 'GET', headers, credentials: 'same-origin', redirect:'error', cache: 'no-store', signal: controller.signal });
    if (response.status === 409) throw failure('WPS_ACCOUNT_CHANGED', '当前登录的 WPS 账号已改变，请核对后重试。');
    const body = await response.json();
    if (!response.ok) throw failure(body?.code || 'WPS_STATUS_FAILED', typeof body?.message === 'string' ? body.message : '无法确认 WPS 登录状态。');
    return body;
  } catch (error) {
    if (typeof error?.code === 'string') throw error;
    throw failure('WPS_STATUS_FAILED', '无法确认 WPS 登录状态，请检查网络和服务器后重试。');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

export async function logoutWps(identity, { fetchImpl } = {}) {
  if (!identity) throw failure('WPS_INVALID_RESPONSE', '缺少 WPS 账号信息。');
  const body = await authRequest('logout', { fetchImpl, identity });
  if (body?.ok !== true) throw failure('WPS_LOGOUT_FAILED', '服务器未确认退出，请重新检查登录状态。');
}

export async function readWpsStatus({ fetchImpl, signal, origin = globalThis.location?.origin, secureOrigin } = {}) {
  const body = await authRequest('status', { fetchImpl, signal });
  if (typeof body?.available !== 'boolean' || typeof body?.authenticated !== 'boolean' || body.authenticated && !body.available) throw failure('WPS_INVALID_RESPONSE', '服务返回了无效的 WPS 登录响应。');
  // Older services only advertised the login destination on the workspace.
  if (body.secureLogin === true && origin && isWorkspaceDomain(new URL(origin))
    && !workspaceHttpsOrigin(body.secureOrigin ?? secureOrigin, origin,body.entryMode)) {
    return { available:false, authenticated:false, message:wpsOriginMismatch };
  }
  return { available: body.available, authenticated: body.authenticated, ...(body.secureLogin===true&&{secureLogin:true}), ...(body.authenticated ? { identity: normalizeWpsIdentity(body.identity) } : {}), ...(typeof body.message === 'string' ? { message: body.message.slice(0, 1000) } : {}) };
}

/** Popup messages only prompt the original window to recheck its server-owned status. */
function openWpsPopup({ windowImpl = globalThis.window, fetchImpl, isCurrent = () => true, signal, timeoutMs = 180000, recoverLogin = false },
  { start, type, label, button, readStatus, accepted }) {
  if (!windowImpl?.open || signal?.aborted || !isCurrent()) return Promise.reject(failure('WPS_LOGIN_STALE', '登录表单已关闭或当前工程已改变。'));
  const origin = windowImpl.location.origin;
  const name = `wenshu-wps-${globalThis.crypto?.randomUUID?.() || Date.now().toString(36)}`;
  const popup = windowImpl.open(start, name, 'popup=yes,width=540,height=720,resizable=yes,scrollbars=yes');
  if (!popup) return Promise.reject(failure('WPS_POPUP_BLOCKED', `浏览器阻止了弹窗，请允许弹窗后点击“${button}”重试。`));
  return new Promise((resolve, reject) => {
    let settled = false, verifying = false, notified = false, nextCheck = 0, closedAt;
    const recover = recoverLogin && type === completionType;
    const checks = new AbortController();
    function finish(error, status) {
      if (settled) return;
      settled = true;
      clearInterval(interval); clearTimeout(timeout); checks.abort();
      windowImpl.removeEventListener('message', message);
      windowImpl.removeEventListener('focus', focus);
      windowImpl.document?.removeEventListener('visibilitychange', focus);
      signal?.removeEventListener('abort', abort);
      try { popup.close(); } catch {}
      error ? reject(error) : resolve(status);
    }
    const valid = () => !signal?.aborted && isCurrent();
    const abort = () => finish(failure('WPS_LOGIN_STALE', '登录表单已关闭或当前工程已改变。'));
    const cancelled = () => finish(failure('WPS_LOGIN_CANCELLED', label + '窗口已关闭，服务器尚未确认授权，表单内容已保留。'));
    // The callback may set the session cookie even if the browser severs window.opener.
    // Never let a previous account satisfy an account switch or a cloud permission request.
    async function verify() {
      if (settled || verifying) return;
      if (!valid()) return abort();
      verifying = true;
      const explicit = notified;
      try {
        const status = await readStatus({ fetchImpl, signal:checks.signal });
        if (!valid()) return abort();
        if (accepted(status)) return finish(null, status);
        if(recover&&status?.available===false&&status.message)return finish(failure('WPS_UNAVAILABLE',status.message));
        if (explicit) return finish(failure('WPS_LOGIN_UNCONFIRMED', status?.message || label + '尚未得到服务器确认，请重试。'));
        if (closedAt && Date.now() - closedAt >= 1800 && !notified) cancelled();
      } catch (error) {
        if (explicit || (closedAt && Date.now() - closedAt >= 1800 && !notified)) finish(error);
      } finally {
        verifying = false;
        if (!explicit && notified && !settled) void verify();
      }
    }
    function message(event) {
      if (event.origin !== origin || event.source !== popup || event.data?.type !== type || typeof event.data.ok !== 'boolean' || settled || notified) return;
      if (!valid()) return abort();
      if (!event.data.ok) return finish(failure('WPS_LOGIN_FAILED', wpsFailureMessage(event.data.error, label)));
      notified = true;
      void verify();
    }
    function focus() {
      if (!windowImpl.document?.hidden) void verify();
    }
    const interval = setInterval(() => {
      if (!valid()) return abort();
      if (!recover) {
        if (popup.closed && !verifying) cancelled();
        return;
      }
      const now = Date.now();
      if (popup.closed && !closedAt) { closedAt = now; nextCheck = 0; }
      if (now >= nextCheck) {
        nextCheck = now + (closedAt ? 500 : 1500);
        void verify();
      }
    }, 250);
    if (recover) {
      windowImpl.addEventListener('focus', focus);
      windowImpl.document?.addEventListener('visibilitychange', focus);
    }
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
  return '<div class="wps-login-panel" data-wps-identity><p data-wps-status role="status">正在检查 WPS 登录状态…</p><button type="button" class="button outline small" data-wps-login>登录 WPS</button> <button type="button" class="button quiet small" data-wps-recheck>重新检查登录</button></div>';
}
const sessionScope = session => JSON.stringify([session?.workspace?.workspaceId || session?.workspace?.id || '', session?.project?.id || '', session?.activeLocalProjectId || '', session?.room?.projectId || '', session?.room?.token || '', session?.room?.clientId || '']);

export function showProfileAvatar(statusNode, identity) {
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
export function bindWpsIdentity(form, { container = form.querySelector?.('[data-wps-identity]'), session, enabled = () => true, isCurrent, getScope = () => '', onAuthenticated, compact = false, hideVerifiedRecheck = compact, fetchImpl, windowImpl = form.ownerDocument?.defaultView || globalThis.window } = {}) {
  let disposed = false, serial = 0, status = null, flight = null, checking = null;
  const controller = new AbortController(), statusNode = container?.querySelector?.('[data-wps-status]'), button = container?.querySelector?.('[data-wps-login]');
  const recheck = container?.querySelector?.('[data-wps-recheck]');
  const current = isCurrent || (() => { const dialog = form.closest?.('dialog'); return !!form.isConnected && (!dialog || dialog.open); });
  const valid = () => !disposed && current() && enabled();
  if (form.ownerDocument && !form.ownerDocument.querySelector('link[data-wps-style]')) { const link = form.ownerDocument.createElement('link'); link.rel = 'stylesheet'; link.href = '/wps-login.css'; link.dataset.wpsStyle = ''; form.ownerDocument.head.append(link); }
  function display(message) {
    if (disposed || !current()) return;
    const verified = !message && status?.authenticated;
    if (hideVerifiedRecheck && recheck) recheck.hidden = !!status?.authenticated;
    if (statusNode) {
      const details = verified && !compact ? `\n企业 ID：${status.identity.companyId}\n用户 ID：${status.identity.userId}` : '';
      if (message) statusNode.textContent = message;
      else if (verified) statusNode.textContent = `已登录 WPS（${status.identity.name||'WPS 账号'}）${details}`;
      else if (status?.secureLogin) statusNode.textContent='请在新打开的 HTTPS 工作空间继续登录和操作。当前表单会保留。';
      else if (status?.available) statusNode.textContent = compact ? '尚未登录 WPS。' : '尚未登录 WPS。登录后由服务器按项目成员名单决定权限。';
      else {
        const later = compact && form.elements?.wpsLater ? ' 可勾选“创建后再登录 WPS”，先用编辑密码创建工程。' : '';
        statusNode.textContent = (status?.message || '服务器尚未配置 WPS 登录。') + later;
      }
      if (!message && status?.authenticated && statusNode.ownerDocument) showProfileAvatar(statusNode, status.identity);
    }
    if (recheck) recheck.disabled = !!flight;
    if (button) { button.disabled = !!flight || status?.available === false&&!status.secureLogin; button.textContent = status?.secureLogin?'在 HTTPS 工作空间登录 WPS':status?.authenticated ? '重新登录 WPS' : '登录 WPS'; }
  }
  async function refresh() {
    if (container) container.hidden = !enabled();
    if (!container || !valid()) { serial++; status = checking = null; return null; }
    if (flight) return null;
    const request = ++serial, scope = sessionScope(session), target = getScope();
    const original = () => valid() && request === serial && scope === sessionScope(session) && target === getScope();
    display('正在检查 WPS 登录状态…');
    try {
      checking = readWpsStatus({ fetchImpl, signal: controller.signal, origin:windowImpl?.location?.origin, secureOrigin:session?.workspace?.secureOrigin });
      const value = await checking;
      if (!original()) return null;
      status = value; display(); return value;
    } catch (error) {
      if (original()) { status = null; display(error.message); }
      return null;
    } finally { if (request === serial) checking = null; }
  }
  async function login() {
    if (flight) return flight;
    if (!valid()) throw failure('WPS_LOGIN_STALE', '登录表单已关闭或访问方式已改变。');
    if(status?.secureLogin){
      windowImpl.open('/api/auth/wps/workspace','_blank','noopener,noreferrer');
      throw failure('WPS_SECURE_WORKSPACE','请在 HTTPS 工作空间完成登录后继续操作。若未打开，请允许浏览器打开新标签页。');
    }
    if (status?.available === false) throw failure('WPS_UNAVAILABLE', status.message || '服务器尚未配置 WPS 登录。');
    const request = ++serial, scope = sessionScope(session), target = getScope();
    const original = () => valid() && request === serial && scope === sessionScope(session) && target === getScope();
    checking = null;
    flight = openWpsLogin({ windowImpl, fetchImpl, recoverLogin:status?.authenticated === false, signal: controller.signal, isCurrent: original }); display('正在等待 WPS 登录，当前表单内容已保留…');
    try { const value = await flight; if (!original()) throw failure('WPS_LOGIN_STALE', '当前工程或表单已改变，请重新操作。'); status = value; return value; }
    finally { flight = null; if (original()) display(); else if (valid()) void refresh(); }
  }
  async function ensureAuthenticated() {
    if (!enabled()) return null;
    if (!valid()) throw failure('WPS_LOGIN_STALE', '当前工程或表单已改变，请重新操作。');
    if (flight) return flight;
    if (status?.available && !status.authenticated && !checking) return login();
    const previous = status?.identity;
    const value = await refresh();
    if (!value) throw failure('WPS_LOGIN_REQUIRED', 'WPS 身份尚未确认，请重试。');
    if (!value.authenticated) return login();
    if (previous && wpsPrincipal(previous) !== wpsPrincipal(value.identity)) {
      throw failure('WPS_ACCOUNT_CHANGED', 'WPS 账号已切换，请核对当前账号后重新提交。');
    }
    return value;
  }
  const click = async () => { try { const value = await login(); if (valid()) onAuthenticated?.(value); } catch (error) { if (valid()) display(error.message); } };
  button?.addEventListener('click', click);
  recheck?.addEventListener('click', refresh);
  return { refresh, ensureAuthenticated, get status() { return status; }, dispose() { if (disposed) return; disposed = true; serial++; controller.abort(); button?.removeEventListener('click', click); recheck?.removeEventListener('click', refresh); } };
}

// Capture the verified account synchronously in the submit handler, before any draft guard.
const confirmed = new WeakMap();
export const confirmedWpsIdentity = form => confirmed.get(form);

/** Resume the original submit only after identity is freshly verified in the same context. */
export function bindWpsSubmitGate(form, { enabled, ensureAuthenticated, session, getScope = () => '', isCurrent = () => form.isConnected, onError = () => {} }) {
  let disposed = false, pass = false, pending = false;
  const submit = event => {
    if (disposed || !enabled() || pass) { pass = false; return; }
    event.preventDefault(); event.stopImmediatePropagation();
    if (pending) return;
    pending = true; const submitter = event.submitter, workspace = sessionScope(session), target = getScope();
    Promise.resolve().then(ensureAuthenticated).then(status => {
      if (disposed || !isCurrent() || !enabled() || workspace !== sessionScope(session) || target !== getScope()) return;
      if (status?.identity) confirmed.set(form, status.identity);
      pass = true;
      try { form.requestSubmit(submitter?.isConnected && !submitter.disabled ? submitter : undefined); }
      finally { pass = false; confirmed.delete(form); }
    }).catch(error => { if (!disposed && isCurrent()) onError(error); }).finally(() => { pending = false; });
  };
  form.addEventListener?.('submit', submit, true);
  return { dispose() { disposed = true; form.removeEventListener?.('submit', submit, true); } };
}

/** Both document and graph editors must flush their own drafts before signing out. */
export function showWpsAccount(session, show, projectManager, rejoin) {
  const room = session.room;
  const identity = room.wpsIdentity;
  show('当前 WPS 账号', '', `<div class="project-storage"><div>
    <strong>${escapeHtml(identity.name || room.nickname || 'WPS 账号')}</strong>
    <p>${({deny:'仅限已分享页面',reader:'可阅读',downloader:'可下载',editor:'可编辑',manager:'可管理'})[room.access?.permission]||(room.role === 'reader' ? '阅读者' : '编辑者')} · ${escapeHtml(session.project?.name)}</p>
    <p>企业 ID：${escapeHtml(identity.companyId)}<br>用户 ID：${escapeHtml(identity.userId)}<br>应用 ID：${escapeHtml(identity.appId)}</p>
    </div></div><p class="hint-note">退出后，此浏览器中使用该账号的络简项目都需要重新登录。请先保存其他标签页的修改。</p>
    <p role="alert" class="form-error" data-wps-logout-error></p>
    <div class="modal-actions"><button type="button" class="button outline" data-wps-logout>退出 WPS 登录</button>
    <button type="button" class="button outline" id="profile-rejoin">查看账号与重新加入</button></div>`);
  const accountName = document.querySelector('[data-wps-logout]')?.closest('dialog')?.querySelector('.project-storage strong');
  mountAvatar(accountName, identity.avatarUrl);
  const logout = document.querySelector('[data-wps-logout]');
  const error = document.querySelector('[data-wps-logout-error]');
  const join = document.querySelector('#profile-rejoin');
  join.onclick = () => rejoin(room.projectId, room.role);
  logout.onclick = async () => {
    if (logout.disabled) return;
    join.disabled = logout.disabled = true;
    error.textContent = '';
    try {
      const signedOut = await projectManager.perform(async () => {
        if (!logout.isConnected || !logout.closest('dialog[open]') || session.room !== room) return;
        await logoutWps(identity);
        return session.room === room;
      });
      // beforeunload also guards an active project switch. Navigate after the guard is released.
      if (signedOut && session.room === room) {
        session.leave();
        location.replace('/');
      }
    } catch (cause) {
      error.textContent = cause.message;
    } finally { join.disabled = logout.disabled = false; }
  };
}
