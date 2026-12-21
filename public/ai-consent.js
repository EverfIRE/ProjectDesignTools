import { openWpsLogin, readWpsStatus } from './wps-login.js';
import { cleanLoginName, localComputerName } from './computer-name.js';
import { initializeWorkspace, storageKey } from './workspace-context.js';

async function suggestNickname() {
  let name;
  try {
    const workspace = await initializeWorkspace();
    const saved = key=>localStorage.getItem(storageKey('linkweave:'+key,workspace));
    name = cleanLoginName(JSON.parse(saved('wiki-nickname')||'null'),44) || cleanLoginName(saved('nickname'),44);
  } catch { /* Consent also works when the workspace directory or local storage is unavailable. */ }
  name ||= cleanLoginName(await localComputerName(),44);
  const input = field('nickname');
  if (name && input.value===input.defaultValue && document.activeElement!==input) input.value=name;
}

const field = name => document.getElementById(name);
const form = field('consent');
const link = field('project-link');
const approve = field('approve');
const status = field('status');
const password = field('password');
const requestId = new URLSearchParams(location.search).get('request');
const endpoint = `/api/ai/consent/${encodeURIComponent(requestId ?? '')}`;
let selected, busy = false, generation = 0;

function showStatus(message = '', error = false) {
  status.textContent = message;
  status.classList.toggle('error', error);
}

async function api(path = '', options) {
  const response = await fetch(endpoint + path, { cache:'no-store', ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || '无法读取授权申请，请从 AI 客户端重新发起。');
  return data;
}

function updateProject(project, value) {
  selected = project ? { ...project, link:value } : null;
  field('project-name').hidden = !project;
  field('project-name').textContent = project ? `${project.name}（${project.id}）` : '';
  field('nickname-row').hidden = !project || project.accessMode === 'wps';
  field('password-row').hidden = !project?.passwordRequired;
  password.disabled = !project?.passwordRequired;
  password.required = !!project?.passwordRequired;
  password.value = '';
  field('wps-row').hidden = project?.accessMode !== 'wps';
  approve.disabled = busy || !project || project.accessMode === 'wps';
}

async function verifyWps(current, read = readWpsStatus) {
  const identity = field('wps-identity');
  identity.textContent = '正在检查 WPS 登录…';
  try {
    const result = await read();
    if (selected !== current) return;
    identity.textContent = result.authenticated ? `当前账号 ${result.identity.name || 'WPS 用户'}` : '请登录 WPS 后授权。';
    current.wpsReady = result.authenticated;
    approve.disabled = busy || !current.wpsReady;
  } catch (error) {
    if (selected === current) identity.textContent = error.message;
  }
}

async function checkLink() {
  const value = link.value.trim();
  const attempt = ++generation;
  updateProject(null);
  showStatus('正在检查项目链接…');
  try {
    const { project } = await api('?' + new URLSearchParams({ projectLink:value }));
    if (attempt !== generation || link.value.trim() !== value) return;
    if (!project) throw new Error('请输入共享项目链接。');
    updateProject(project, value);
    showStatus();
    if (project.accessMode === 'wps') void verifyWps(selected);
  } catch (error) {
    if (attempt === generation) showStatus(error.message, true);
  }
}

async function decide(decision) {
  if (busy || (decision === 'approve' && (!selected || selected.link !== link.value.trim()))) return;
  busy = true;
  for (const button of form.querySelectorAll('button')) button.disabled = true;
  link.readOnly = true;
  try {
    const body = { decision };
    if (decision === 'approve') {
      body.projectLink = selected.link;
      if (selected.accessMode !== 'wps') body.nickname = field('nickname').value;
      if (selected.passwordRequired) body.password = password.value;
    }
    showStatus('正在提交授权决定…');
    const { redirect } = await api('', { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(body) });
    password.value = '';
    location.replace(redirect);
  } catch (error) {
    busy = false;
    for (const button of form.querySelectorAll('button')) button.disabled = false;
    approve.disabled = !selected || (selected.accessMode === 'wps' && !selected.wpsReady);
    link.readOnly = false;
    showStatus(error.message, true);
  }
}

field('check-project').addEventListener('click', () => void checkLink());
link.addEventListener('input', () => { generation++; updateProject(null); showStatus(); });
field('deny').addEventListener('click', () => void decide('deny'));
field('wps-login').addEventListener('click', () => {
  const current = selected;
  if (current) void verifyWps(current, () => openWpsLogin({ isCurrent:() => selected === current }));
});
form.addEventListener('submit', event => { event.preventDefault(); void decide('approve'); });

try {
  if (!/^ac_[a-f0-9]{32}$/.test(requestId ?? '')) throw new Error('请从 AI 客户端发起授权。');
  const data = await api();
  field('client-name').textContent = data.client;
  field('scope').textContent = data.scope.includes('project:edit')
    ? '该客户端可在你获准的范围内读取和编辑内容，管理者还可归档和取消归档。授权最长有效 24 小时，可在项目访问设置撤销。'
    : '该客户端将获得此项目的内容读取权限。授权最长有效 24 小时，可在项目访问设置撤销。';
  field('callback').textContent = `授权结果将返回 ${data.callbackOrigin}`;
  form.hidden = false;
  if (data.project?.accessMode !== 'wps') void suggestNickname();
  link.value = data.projectLink;
  if (data.project) {
    updateProject(data.project, data.projectLink);
    if (data.project.accessMode === 'wps') void verifyWps(selected);
  } else link.focus();
} catch (error) {
  field('client-name').textContent = '无法继续授权';
  showStatus(error.message, true);
}
