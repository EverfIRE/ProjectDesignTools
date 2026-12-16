import { readWpsStatus, wpsFailureMessage } from './wps-login.js';
const query = new URLSearchParams(location.search);
const failed = query.has('error');
const flow = query.get('flow');
const cloudLabels = new Map([
  ['cloud-files', 'WPS 云文件授权'], ['cloud-relations', 'WPS 关联来源授权'], ['cloud-wiki', 'WPS 知识库授权'],
]);
const label = cloudLabels.get(flow);
const status = document.querySelector('[data-wps-complete]');
if (label) {
  document.title = label + ' · 络简';
  document.querySelector('h1').textContent = label;
}
const type = label ? `wenshu-wps-${flow}-complete` : 'wenshu-wps-auth-complete';
const error = query.get('error');
let notified = false;
try {
  if (window.opener && !window.opener.closed) {
    window.opener.postMessage({ type, ok: !failed, ...(failed ? {error} : {}) }, location.origin);
    notified = true;
  }
} catch {}
const closeButton = document.querySelector('[data-wps-complete-close]');
if (notified || label) {
  closeButton.addEventListener('click', () => window.close());
  if (failed) status.textContent = wpsFailureMessage(error, label);
  else if (!notified) status.textContent = '授权已返回，请回到原窗口重新检查权限。';
  else status.textContent = label ? '授权已返回，原窗口将重新检查权限。' : '授权已返回，原窗口将重新检查 WPS 登录状态。';
} else {
  // A direct sign-in or a browser that detached the opener has no form to verify the session.
  closeButton.hidden = true;
  const retry = document.querySelector('[data-wps-complete-retry]');
  if (failed) {
    // A previous session can still be active after a failed account switch.
    status.textContent = wpsFailureMessage(error, 'WPS 登录', '请重新登录。');
    retry.hidden = false;
  } else {
    void checkSession();
    window.addEventListener('pageshow', event => { if (event.persisted) void checkSession(); });
  }
}

async function checkSession() {
  const workspace = document.querySelector('[data-wps-complete-workspace]');
  const retry = document.querySelector('[data-wps-complete-retry]');
  workspace.hidden = retry.hidden = true;
  status.textContent = '正在检查 WPS 登录状态…';
  try {
    const session = await readWpsStatus();
    if (session.authenticated) {
      const name = session.identity.name.trim();
      status.textContent = name ? `已登录 WPS（${name}）。` : '已登录 WPS。';
      workspace.hidden = false;
    } else {
      status.textContent = session.message || (session.available ? '当前浏览器尚未登录 WPS。' : '服务器尚未配置 WPS 登录。');
      retry.hidden = !session.available;
      workspace.hidden = session.available;
    }
  } catch (err) {
    status.textContent = err.message;
    retry.hidden = false;
  }
}
