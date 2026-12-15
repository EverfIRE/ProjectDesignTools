import { wpsFailureMessage } from './wps-login.js';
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
  status.textContent = failed ? label + '未完成，请返回原窗口重试。' : '授权已返回，原窗口将重新检查权限。';
} else {
  status.textContent = failed ? 'WPS 登录未完成，请返回原窗口重试。' : '授权已返回，原窗口将重新检查 WPS 登录状态。';
}
const type = label ? `wenshu-wps-${flow}-complete` : 'wenshu-wps-auth-complete';
const error = query.get('error');
if (failed) status.textContent = wpsFailureMessage(error, label);
let notified = false;
try {
  if (window.opener && !window.opener.closed) {
    window.opener.postMessage({ type, ok: !failed, ...(failed ? {error} : {}) }, location.origin);
    notified = true;
  }
} catch {}
if (!notified && !failed) status.textContent = label
  ? '授权已返回，请回到原窗口重新检查权限。'
  : '授权已返回，请在原窗口点击“重新检查登录”，核对账号后提交。';
document.querySelector('[data-wps-complete-close]').addEventListener('click', () => window.close());
