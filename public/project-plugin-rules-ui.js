import {readExtensionCatalog} from './extension-resource-ui.js';
import {esc} from './wiki-ui.js';

const date = new Intl.DateTimeFormat('zh-CN', {dateStyle:'medium',timeStyle:'short'});
const phases = Object.freeze({pending:'待执行',sending:'正在执行',done:'已完成',failed:'失败',unknown:'结果待确认',cancelled:'已取消',skipped:'已跳过'});
const keyFor = (pluginId,ruleId) => `${pluginId}:${ruleId}`;

function ruleRows(catalog, state) {
  const rows = new Map();
  for (const rule of state.rules ?? []) rows.set(keyFor(rule.pluginId,rule.ruleId), {...rule,available:false});
  for (const plugin of catalog.plugins ?? []) {
    for (const item of plugin.rules ?? []) {
      const key = keyFor(plugin.id,item.id);
      rows.set(key,{pluginId:plugin.id,ruleId:item.id,...rows.get(key),
        available:true,pluginName:plugin.name,installedVersion:plugin.version,trigger:item.trigger});
    }
  }
  return [...rows.values()];
}

export function renderProjectPluginRules(catalog, state) {
  const rules = ruleRows(catalog,state), jobs = (state.jobs ?? []).slice().sort((left,right)=>right.createdAt-left.createdAt).slice(0,12);
  if (!rules.length && !jobs.length) return '';
  const rows = rules.map(rule => {
    const trigger = rule.trigger?.kind === 'interval' ? `每 ${rule.trigger.minutes} 分钟` : rule.trigger?.kind === 'project.changed' ? '工程内容变更时' : '';
    const running = rule.enabled && rule.available && rule.version === rule.installedVersion;
    const state = !rule.available ? '插件不可用' : running ? '已启用' : rule.enabled ? '插件已更新 · 待启用当前版本' : '已停用';
    const backlog = rule.deferredEvents ? `待处理变更 ${rule.deferredEvents} 次` : rule.deferredSlot !== undefined ? '有待处理的定时任务' : '';
    const button = rule.available || rule.enabled
      ? `<button type="button" class="button outline small" data-plugin-rule-toggle="${esc(keyFor(rule.pluginId,rule.ruleId))}">${running || !rule.available ? '停用' : '启用'}</button>` : '';
    return `<div class="project-row"><span class="project-row-main"><strong>${esc(rule.pluginName||rule.pluginId)} · ${esc(rule.ruleId)}</strong><small>${esc([trigger,state,backlog].filter(Boolean).join(' · '))}</small></span>${button}</div>`;
  }).join('');
  const history = jobs.length ? `<details><summary>最近执行记录</summary><ul>${jobs.map(job=>{
    const created = new Date(job.createdAt);
    const time = Number.isFinite(created.getTime()) ? ` · <time datetime="${created.toISOString()}">${date.format(created)}</time>` : '';
    return `<li>${esc(job.pluginId)} · ${esc(job.ruleId)} · ${esc(phases[job.phase]||job.phase)}${time}${job.coalescedEvents > 1 ? ` · 合并 ${job.coalescedEvents} 次变更` : ''}${job.error ? ` · ${esc(job.error)}` : ''}</li>`;
  }).join('')}</ul></details>` : '<p class="modal-note">暂无执行记录。</p>';
  return `<h3>插件后台规则</h3>${rows}${history}<p data-plugin-rule-status role="status"></p><button type="button" class="button quiet small" data-plugin-rule-refresh>刷新记录</button>`;
}

export async function mountProjectPluginRules(container, {projectId,request,isCurrent}) {
  const path = `/api/projects/${encodeURIComponent(projectId)}/plugin-rules`;
  const live = () => container.isConnected && isCurrent();
  let catalog, busy = false;
  function render(state, message = '') {
    if (!live()) return;
    const html = renderProjectPluginRules(catalog,state);
    container.hidden = !html;
    container.innerHTML = html;
    if (!html) return;
    const status = container.querySelector('[data-plugin-rule-status]');
    status.textContent = message;
    const submit = async (data, updatedMessage) => {
      if (!live() || busy) return;
      busy = true;
      const buttons = container.querySelectorAll('button');
      for (const button of buttons) button.disabled = true;
      status.textContent = '正在读取规则状态…';
      try {render(await request(path,data ? 'POST' : 'GET',data),updatedMessage);}
      catch (error) {if(live())status.textContent = error.message || '操作未完成。';}
      finally {busy = false;for(const button of buttons)button.disabled = false;}
    };
    container.querySelector('[data-plugin-rule-refresh]').onclick = () => void submit(undefined,'执行记录已刷新。');
    const rules = new Map(ruleRows(catalog,state).map(rule=>[keyFor(rule.pluginId,rule.ruleId),rule]));
    for (const button of container.querySelectorAll('[data-plugin-rule-toggle]')) button.onclick = () => {
      const rule = rules.get(button.dataset.pluginRuleToggle);
      if (!rule) return;
      const enabled = rule.available && (!rule.enabled || rule.version !== rule.installedVersion);
      void submit({pluginId:rule.pluginId,ruleId:rule.ruleId,enabled},enabled ? '规则已启用。' : '规则已停用。');
    };
  }
  try {
    const [active, state] = await Promise.all([
      readExtensionCatalog({signal:AbortSignal.timeout(8000)}),
      request(path,'GET'),
    ]);
    catalog = active;render(state);
  } catch (error) {
    if (live() && ![401,403,404].includes(error.status)) {
      container.hidden = false;container.textContent = '暂时无法读取插件后台规则，请重新打开访问设置。';
    }
  }
}
