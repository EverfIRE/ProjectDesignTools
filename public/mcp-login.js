import {mountAvatar} from './member-avatars.js';
import {openWpsLogin} from './wps-login.js';
import {initializeWorkspace, storageKey} from './workspace-context.js';
import {cleanLoginName,localComputerName} from './computer-name.js';
import {workspaceHttpsOrigin,wpsOriginMismatch} from './core/workspace-origin.js';

const field = id => document.getElementById(id);
const form = field('consent');
const password = field('password');
const nickname = field('nickname');
const role = field('role');
const approve = field('approve');
const storage = 'linkweave:mcp-login:pending';
const restart = '请从 MCP 重新发起授权申请。';
const permissions = {reader:'可阅读', editor:'可阅读和编辑'};
const permissionLabel = (role, limited) => limited
  ? role === 'editor' ? '按页面授权范围阅读和编辑' : '仅阅读已获授权的页面'
  : permissions[role];
let project, endpoint, identity, timer, busy = false, done = false;

function forget() {
  try { sessionStorage.removeItem(storage); } catch {}
}
function requestFromLink() {
  const fragment = location.hash.slice(1);
  if (location.hash || location.search) history.replaceState(null, '', location.pathname);
  if (fragment) {
    forget();
    return fragment;
  }
  try {
    const pending = JSON.parse(sessionStorage.getItem(storage));
    if (pending?.until > Date.now()) return pending.id;
  } catch {}
  return '';
}
const requestId = requestFromLink();
function remember(until) {
  try { sessionStorage.setItem(storage, JSON.stringify({id:requestId, until})); } catch {}
}
function message(value = '', error = false) {
  field('status').textContent = value;
  field('status').classList.toggle('error', error);
}
function finish(text, error = false) {
  done = true;
  clearTimeout(timer);
  forget();
  password.value = '';
  identity = null;
  form.hidden = field('warning').hidden = true;
  field('scope').hidden = field('revoke').hidden = true;
  field('login-origin').removeAttribute('href');
  if (!project) field('project-name').textContent = '无法继续授权';
  message(text, error);
}
async function api(path, body) {
  const response = await fetch(path, {
    cache:'no-store', credentials:'same-origin', redirect:'error', signal:AbortSignal.timeout(25000),
    ...(body && {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)}),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.message || '未能核实授权申请。'), {status:response.status});
  return data;
}
const submit = (decision, fields) => api(endpoint, {requestId, decision, ...fields});
function lock(value) {
  busy = value;
  for (const button of form.querySelectorAll('button')) button.disabled = busy;
  approve.disabled = busy || (!identity && field('credentials').hidden);
  nickname.readOnly = password.readOnly = busy;
  role.disabled = busy || field('role-row').hidden;
}
async function suggestNickname() {
  try {
    const workspace = await initializeWorkspace();
    const saved = key => localStorage.getItem(storageKey('linkweave:' + key, workspace));
    const name = cleanLoginName(JSON.parse(saved('wiki-nickname') || 'null')) || cleanLoginName(saved('nickname')) || await localComputerName();
    if (!done && !nickname.value && document.activeElement !== nickname) nickname.value = name;
  } catch { /* The user may still enter a nickname without storage or a workspace listing. */ }
}
function showCredentials() {
  const level = project.role === 'auto' ? role.value : project.role;
  const required = project.accessMode === 'protected' || (project.accessMode === 'public-read' && level === 'editor');
  password.value = '';
  field('password-row').hidden = password.disabled = field('privacy').hidden = !required;
  field('password-label').textContent = level === 'editor' ? '编辑密码' : '阅读密码（未设置时使用编辑密码）';
  field('scope').textContent = '授予 MCP 的权限 · ' + permissions[level];
}
function offerLogin() {
  identity = null;
  field('account').hidden = true;
  if (project.accessMode === 'wps') {
    field('wps-row').hidden = false;
    message('请登录有此工程权限的 WPS 账号，再确认授权。');
  } else {
    field('credentials').hidden = nickname.disabled = false;
    field('role-row').hidden = project.role !== 'auto';
    showCredentials();
    void suggestNickname();
    message();
  }
}
async function check() {
  identity = null;
  field('account').hidden = true;
  message('正在检查工程登录状态…');
  let data;
  try { data = await submit('check'); }
  catch (error) {
    if (!done && [401,403].includes(error.status)) offerLogin();
    throw error;
  }
  if (done) return;
  if (data.signedIn === false) return offerLogin();
  if (data.signedIn !== true || !Object.hasOwn(permissions, data.role) ||
      typeof data.identityKey !== 'string' || !data.identityKey || !data.nickname) {
    throw new Error('无法核实授权身份，请刷新页面重试。');
  }
  if (project.role === 'editor' && data.role !== 'editor') {
    offerLogin();
    message('当前身份只能阅读，请使用有编辑权限的身份。', true);
    return;
  }
  identity = data;
  field('wps-row').hidden = field('credentials').hidden = true;
  field('account').hidden = false;
  field('account').textContent = '当前身份 · ' + data.nickname;
  if (project.accessMode === 'wps') mountAvatar(field('account'), data.avatarUrl);
  field('scope').textContent = '授予 MCP 的权限 · ' + permissionLabel(project.role === 'reader' ? 'reader' : data.role, data.pageScoped);
  message();
}
async function run(action) {
  if (done || busy) return;
  lock(true);
  try { await action(); }
  catch (error) {
    if (done) return;
    if (error.status === 410 || error.status === 404) return finish('申请已失效。' + restart, true);
    message(error instanceof TypeError || error instanceof DOMException || error instanceof SyntaxError
      ? '未收到服务器确认，请检查网络并刷新页面。' : error.message, true);
  } finally { if (!done) lock(false); }
}
async function decide(decision) {
  if (decision === 'approve' && !identity && field('credentials').hidden) return;
  const fields = {};
  if (decision === 'approve') {
    if (identity) fields.identityKey = identity.identityKey;
    else {
      fields.nickname = nickname.value.trim();
      if (!fields.nickname) throw new Error('请填写协作昵称。');
      fields.role = project.role === 'auto' ? role.value : project.role;
      if (!password.disabled) fields.password = password.value;
    }
  }
  password.value = '';
  message('正在提交决定…');
  let result;
  try { result = await submit(decision, fields); }
  catch (error) {
    if (!done && identity && [401,403,409].includes(error.status)) {
      identity = null;
      field('account').hidden = true;
      if (project.accessMode === 'wps') field('wps-row').hidden = false;
      throw new Error('身份或权限可能已变化，请刷新页面重新核对后再确认。');
    }
    throw error;
  }
  if (done) return;
  if (result.approved === false) return finish('已取消授权，可关闭此页。');
  if (result.approved !== true || decision !== 'approve') throw new Error('无法确认授权结果，请回到 MCP 检查。');
  const limited = identity?.pageScoped;
  finish('已授权，请返回 MCP 继续操作。');
  field('scope').hidden = field('revoke').hidden = false;
  if (result.nickname && Object.hasOwn(permissions, result.role)) {
    field('scope').textContent = result.nickname + ' · ' + permissionLabel(result.role, limited);
  }
}

role.addEventListener('change', showCredentials);
field('deny').onclick = () => run(() => decide('deny'));
form.onsubmit = event => {
  event.preventDefault();
  if (!approve.disabled) void run(() => decide('approve'));
};
field('check').onclick = () => run(check);
field('wps-login').onclick = () => run(async () => {
  message('请在新窗口完成 WPS 登录。');
  await openWpsLogin({isCurrent:() => !done});
  if (!done) await check();
});
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
window.addEventListener('hashchange', () => location.reload());

void run(async () => {
  if (!/^[A-Za-z0-9_-]{43}$/.test(requestId) || window.top !== window) return finish(restart, true);
  remember(Date.now() + 300000);
  const info = await api('/api/mcp-login/info/' + requestId);
  const expiresAt = typeof info.expiresAt === 'string' ? Date.parse(info.expiresAt) : info.expiresAt;
  if (!/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(info.projectId) || typeof info.projectName !== 'string' ||
      !['auto','reader','editor'].includes(info.role) || !['protected','public-read','open','wps'].includes(info.accessMode) ||
      !Number.isFinite(expiresAt)) return finish('申请信息不完整。' + restart, true);
  if (expiresAt <= Date.now()) return finish('申请已过期。' + restart, true);
  remember(expiresAt);
  timer = setTimeout(() => finish('申请已到期，请回到 MCP 确认结果。', true), expiresAt - Date.now());
  project = info;
  endpoint = '/api/projects/' + project.projectId + '/assets/mcp-login';
  field('project-name').textContent = project.projectName || '未公开名称的工程';
  field('project-id').textContent = project.projectId;
  field('scope').textContent = '申请权限 · ' + (permissions[project.role] || '按登录身份确定');
  field('details').hidden = form.hidden = false;
  if (typeof project.loginError === 'string' && project.loginError) {
    approve.hidden = true;
    return message(project.loginError.slice(0, 1000), true);
  }
  if (project.loginOrigin) {
    const target = new URL(project.loginOrigin);
    if (!['https:','http:'].includes(target.protocol) || target.username || target.password ||
        target.href !== target.origin + '/') throw new Error('WPS 登录地址无效，请联系管理员。');
    if (target.origin !== location.origin) {
      if (!workspaceHttpsOrigin(target.origin,location.origin,project.entryMode)) {
        approve.hidden = true;
        return message(wpsOriginMismatch, true);
      }
      field('login-origin').textContent = target.origin;
      field('login-origin').href = target.origin + '/mcp-login.html#' + requestId;
      field('change-site').hidden = false;
      approve.hidden = true;
      return;
    }
  }
  await check();
});
