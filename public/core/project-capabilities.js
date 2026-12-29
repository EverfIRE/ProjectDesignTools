// Read this from the process that validates writes. Static files can already
// be on a newer release while an older Node process is still accepting edits.
import { APP_VERSION } from './app-version.js';

const labels = Object.freeze({
  aiWriteLimits:'AI 标签与正文限制',
  documentArchive: '文档归档', pdf: 'PDF 文档组件', flow: '智能表格流程图', flowPositions: '流程图节点位置', aiRules: '项目 AI 写入规则', duplicateCheck: '相似内容检查',
});
const features = Object.freeze(Object.keys(labels));
export const projectCapabilities = Object.freeze({ version: APP_VERSION, features });

export function serverCapabilities(value) {
  const version = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(value?.version) ? value.version : '';
  if (Array.isArray(value?.features)) {
    const supported = features.filter(key => value.features.includes(key));
    return supported.length === features.length ? projectCapabilities : { version, features:supported };
  }
  // The last 1.25.0 installers predated task flow. PDF blocks shipped in
  // 1.27.0. Newer transports must explicitly advertise the remaining types.
  const [major,minor] = version.split('.').map(Number);
  const supported = [];
  if (major === 1 && minor >= 26) supported.push('flow');
  if (major === 1 && minor >= 27) supported.push('pdf');
  return { version, features:supported };
}

// Only inspect the values to be written. A mention of "flow" in ordinary
// text, an attachment MIME type or another editor's data is not a dependency.
function requiredFeature(ops, supported) {
  const missing = name => !supported.includes(name) && name;
  const component = value => {
    if (value?.type === 'pdf') return missing('pdf');
    for (const table of value?.smartTable?.tables ?? []) {
      for (const view of table.views ?? []) {
        if (view.type === 'flow' && missing('flow')) return 'flow';
        if (view.options?.flowPositions !== undefined && missing('flowPositions')) return 'flowPositions';
      }
    }
  };
  const page = value => {
    for (const block of value?.blocks ?? []) {
      const feature = component(block);
      if (feature) return feature;
    }
  };
  const home = value => {
    for (const item of value?.modules ?? []) {
      const feature = component(item.block);
      if (feature) return feature;
    }
  };
  for (const op of ops) {
    if (['page:store','page:unstore'].includes(op.kind) && missing('documentArchive')) return 'documentArchive';
    if (op.kind === 'project:ai-rules' && missing('aiRules')) return 'aiRules';
    if (op.kind === 'project:ai-rules' && op.rules?.writeLimits && missing('aiWriteLimits')) return 'aiWriteLimits';
    if (op.kind === 'project:ai-rules' && (op.rules?.duplicateCheck || op.rules?.duplicateTerms) && missing('duplicateCheck')) return 'duplicateCheck';
    const feature = component(op.block) || component(op.resource) || component(op.patch) || page(op.page) || home(op.home);
    if (feature) return feature;
    if (op.kind === 'history:apply') {
      const changedHome = home(op.changes?.home);
      if (changedHome) return changedHome;
      for (const entry of op.changes?.pages ?? []) {
        const changed = page(entry.value);
        if (changed) return changed;
      }
      for (const entry of op.changes?.resources ?? []) {
        const changed = component(entry.value);
        if (changed) return changed;
      }
    }
  }
}

export function incompatibleWrite(peer, ops, enforceRules = false) {
  if (!peer || peer === projectCapabilities) return;
  const key = enforceRules && !peer.features.includes('aiRules') ? 'aiRules' : requiredFeature(ops,peer.features);
  if (!key) return;
  if (peer.checking) return '正在核对服务器版本，请稍后重试保存' + labels[key] + '。';
  const reason = peer.version ? '服务器 ' + peer.version + ' 不支持' : '无法确认当前服务器是否支持';
  return reason + '「' + labels[key] + '」，本次修改未提交。请管理员更新并重启工作空间服务，保留草稿后重新加载网页。';
}

export function schemaErrorMessage(error, ops) {
  const message = error?.message ?? '';
  if (!/内容块类型的值不受支持|不支持的视图类型|flowPositions.*不支持/.test(message)) return;
  const key = requiredFeature(ops,[]);
  if (!key) return;
  return '当前页面与服务器的组件版本可能不一致，' + labels[key] + '未保存。请保留草稿，确认服务已更新并重启后重新加载网页。';
}
