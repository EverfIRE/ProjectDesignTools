import {writeClipboardText} from './clipboard.js';
import {esc} from './wiki-ui.js';

const expiryFormat = new Intl.DateTimeFormat('zh-CN', {dateStyle: 'medium', timeStyle: 'short'});
const grantId = /^ai_[a-f0-9]{32}$/u;

export function renderProjectAiDelegations(delegations) {
  if (!delegations.length) return '<p class="modal-note">暂无有效授权。</p>';
  return delegations.map(grant => {
    const client = esc(grant.client);
    const permission = String(grant.scope).split(' ').includes('project:edit') ? '可编辑' : '只读';
    const expiry = Date.parse(grant.expiresAt);
    const time = Number.isFinite(expiry) ? ` · 到期 <time datetime="${esc(grant.expiresAt)}">${esc(expiryFormat.format(expiry))}</time>` : '';
    return `<div class="project-row"><span class="project-row-main"><strong>${client}</strong><small>${permission}${time}</small></span><button type="button" class="button danger small" data-revoke-ai-grant="${esc(grant.id)}" aria-label="撤销 ${client} 的 AI 授权">撤销</button></div>`;
  }).join('');
}

export async function mountProjectAiAccess(container, {projectId, request, projectLink, isCurrent}) {
  const path = `/api/projects/${encodeURIComponent(projectId)}/ai-delegations`;
  const live = () => container.isConnected && isCurrent();
  function render(result) {
    if (!live() || result?.enabled !== true || !Array.isArray(result.delegations)) return;
    const grants = result.delegations.filter(grant => grantId.test(grant?.id));
    container.hidden = false;
    container.innerHTML = `<h3>AI 授权</h3><div>${renderProjectAiDelegations(grants)}</div><p data-ai-grant-status role="status"></p><button type="button" class="button outline small" data-copy-ai-project-link>复制工程链接</button><input type="url" aria-label="工程链接" data-ai-project-link readonly hidden>`;
    const status = container.querySelector('[data-ai-grant-status]');
    container.querySelector('[data-copy-ai-project-link]').onclick = async () => {
      if (!live()) return;
      try { await writeClipboardText(projectLink);if (live()) status.textContent = '工程链接已复制。'; }
      catch {
        if (!live()) return;
        const link = container.querySelector('[data-ai-project-link]');
        link.value = projectLink;link.hidden = false;link.focus();link.select();
        status.textContent = '请复制选中的工程链接。';
      }
    };
    for (const button of container.querySelectorAll('[data-revoke-ai-grant]')) button.onclick = async () => {
      const grant = grants.find(item => item.id === button.dataset.revokeAiGrant);
      if (!grant || !live() || !window.confirm(`撤销“${grant.client}”访问此工程的授权？`)) return;
      const buttons = container.querySelectorAll('[data-revoke-ai-grant]');
      for (const action of buttons) action.disabled = true;
      status.textContent = '正在撤销授权…';
      try {
        const revoked = await request(`${path}/${encodeURIComponent(grant.id)}`, 'DELETE');
        if (revoked?.revoked !== true) throw new Error('撤销结果未确认，请重新打开访问设置。');
        render({...result, delegations: grants.filter(item => item.id !== grant.id)});
        if (live()) container.querySelector('[data-ai-grant-status]').textContent = '授权已撤销。';
      } catch (error) {
        if (live()) status.textContent = error.message;
      } finally {
        for (const action of buttons) action.disabled = false;
      }
    };
  }
  try {
    render(await request(path, 'GET'));
  } catch (error) {
    if (live() && ![401, 403, 404].includes(error.status)) {
      container.hidden = false;
      container.textContent = '暂时无法读取 AI 授权，请重新打开访问设置。';
    }
  }
}
