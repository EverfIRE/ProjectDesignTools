const $ = selector => document.querySelector(selector);
const form = $('#authorization'), secretField = $('#admin-secret'), management = $('#management');
const notice = $('#notice'), catalogNotice = $('#catalog-notice');
let adminSecret = '', installed = [], available = [], busy = false;

function report(message, error = false) {
  notice.textContent = message;
  notice.toggleAttribute('data-error', error);
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

async function api(action, body) {
  const headers = { Authorization:`Bearer ${adminSecret}` };
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(`/api/admin/plugins${action ? `/${action}` : ''}`, {
    headers, cache:'no-store', signal:AbortSignal.timeout(30000),
    ...(body && { method:'POST', body:JSON.stringify(body) }),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.message || '插件操作失败'), { status:response.status });
  return result;
}

function change(action, plugin, detail, message) {
  return run(async () => {
    await api(action, { id:plugin.id, ...detail });
    await refresh();
    report(message);
  });
}

function control(label, handle, disabled = false) {
  const button = element('button', label);
  button.type = 'button';
  button.disabled = busy || disabled;
  button.onclick = handle;
  return button;
}

function row(plugin, detail, controls) {
  const article = element('article', '', 'plugin');
  const summary = element('div');
  summary.append(element('h3', plugin.name), element('p', detail), element('p', plugin.description));
  const descriptors = (plugin.resources || []).map(resource => resource.name).join('、');
  const rules = (plugin.rules || []).map(rule => rule.id).join('、');
  if (descriptors) summary.append(element('p', `资料类型：${descriptors}`));
  if (rules) summary.append(element('p', `后台规则：${rules}`));
  const actions = element('div', '', 'actions');
  actions.append(...controls);
  article.append(summary, actions);
  return article;
}

function render() {
  const connected = !!adminSecret && management.dataset.connected === 'true';
  form.hidden = connected;
  management.hidden = !connected;
  for (const control of [secretField, form.querySelector('button'), $('#refresh'), $('#disconnect')]) control.disabled = busy;
  $('#installed').replaceChildren(...(installed.length ? installed.map(plugin => {
    const toggle = plugin.enabled ? '停用' : '启用';
    const controls = [control(toggle, () => change(plugin.enabled ? 'disable' : 'enable', plugin, {}, `已${toggle} ${plugin.name}`), plugin.unverified)];
    if (plugin.previousVersion) controls.push(control(`回滚到 ${plugin.previousVersion}`, () => change('rollback', plugin, {}, `已回滚 ${plugin.name}`)));
    return row(plugin, `${plugin.id} · ${plugin.version} · ${plugin.enabled ? '已启用' : '已停用'}`, controls);
  }) : [element('p', '暂无已安装插件。')]));
  $('#available').replaceChildren(...available.map(plugin => {
    const current = installed.find(record => record.id === plugin.id);
    const same = current?.version === plugin.version;
    const label = same ? (current.unverified ? '重新安装' : '已安装当前版本') : (current ? `切换到 ${plugin.version}` : '安装');
    const verified = same && !current.unverified;
    return row(plugin, `${plugin.id} · ${plugin.version}`, [control(label, () => change('install', plugin, { version:plugin.version }, `已安装 ${plugin.name} ${plugin.version}`), verified)]);
  }));
}

async function refresh() {
  const current = await api('');
  installed = current.plugins;
  management.dataset.connected = 'true';
  try {
    const catalog = await api('catalog');
    available = catalog.plugins;
    catalogNotice.textContent = available.length ? '' : '已签名目录暂无插件。';
  } catch (error) {
    available = [];
    catalogNotice.textContent = error.message;
  }
}

function disconnect() {
  adminSecret = '';
  installed = [];
  available = [];
  management.dataset.connected = 'false';
  render();
}

async function run(task) {
  if (busy) return;
  busy = true;
  render();
  report('正在读取插件状态…');
  try { await task(); }
  catch (error) {
    if (!management.dataset.connected || management.dataset.connected === 'false' || [401, 403].includes(error.status)) disconnect();
    report(error.message, true);
  } finally {
    busy = false;
    render();
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  adminSecret = secretField.value;
  secretField.value = '';
  void run(async () => { await refresh(); report('已连接插件管理。'); });
});
$('#refresh').onclick = () => run(async () => { await refresh(); report('已刷新插件状态。'); });
$('#disconnect').onclick = () => { disconnect(); report(''); secretField.focus(); };
render();
