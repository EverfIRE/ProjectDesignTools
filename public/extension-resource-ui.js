import {assertExtensionContent,normalizeExtensionContentContract,normalizeExtensionResource} from './core/extension-resource.js';
import {esc, fileName} from './wiki-ui.js';

const indent = value => JSON.stringify(value, null, 2);
const entryPath = /^[a-z0-9][a-z0-9_-]{0,62}\.html$/u;
const part = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u;

export function renderExtensionResource(extension, {resourceId = '', editable = false} = {}) {
  if (!extension) return '<p class="outline-empty">扩展资料尚未配置。</p>';
  const preview = indent(extension.data);
  const summary = preview.length > 4000 ? preview.slice(0, 4000) + '\n…' : preview;
  return `<div class="extension-resource-preview"><p>${esc(extension.pluginId)} · ${esc(extension.resourceType)}</p><pre><code>${esc(summary)}</code></pre>${resourceId ? `<button type="button" class="button outline small" data-open-extension-resource="${esc(resourceId)}">${editable ? '编辑扩展资料' : '打开扩展资料'}</button>` : ''}</div>`;
}

function listedType(catalog, {pluginId, resourceType, dataVersion}) {
  const plugin = catalog?.plugins?.find(entry => entry.id === pluginId);
  if (!plugin || !part.test(pluginId) || !part.test(plugin.version)) return null;
  const type = plugin.resources?.find(entry => entry.resourceType === resourceType && entry.dataVersions?.includes(dataVersion));
  return type ? {plugin,type} : null;
}

export function extensionResourceEntry(catalog, {pluginId, resourceType, dataVersion}, origin) {
  const entry = listedType(catalog,{pluginId,resourceType,dataVersion});
  if (!entry) return null;
  const {plugin,type} = entry;
  const prefix = `/api/plugins/${pluginId}/${plugin.version}/entries/`;
  if (typeof type?.entryUrl !== 'string' || !type.entryUrl.startsWith(prefix) || !entryPath.test(type.entryUrl.slice(prefix.length))) return null;
  return new URL(type.entryUrl, origin);
}

export async function readExtensionCatalog({signal, fetchImpl = fetch} = {}) {
  const response = await fetchImpl('/api/plugins', {signal});
  if (!response.ok) throw new Error('暂时无法读取插件清单。');
  const catalog = await response.json();
  if (!Array.isArray(catalog?.plugins)) throw new Error('插件清单无效。');
  return catalog;
}

export async function readExtensionContract(catalog, extension, {signal,fetchImpl = fetch} = {}) {
  const {pluginId,resourceType,dataVersion} = extension;
  const entry = listedType(catalog,extension);
  if (!entry) return undefined;
  if (!part.test(resourceType) || !Number.isInteger(dataVersion)) throw new Error('扩展资料类型或版本无效。');
  const response = await fetchImpl(`/api/plugins/${pluginId}/types/${resourceType}/${dataVersion}`, {signal});
  if (!response.ok) throw new Error('暂时无法读取扩展资料的数据契约。');
  const result = await response.json();
  if (result.pluginId !== pluginId || result.resourceType !== resourceType || result.dataVersion !== dataVersion ||
      result.pluginVersion !== entry.plugin.version) throw new Error('插件版本已变更，请重新打开扩展资料。');
  if (result.content === undefined && !entry.type.contractVersions?.includes(dataVersion)) return undefined;
  return normalizeExtensionContentContract(result.content);
}

export function extensionCreationForm(form, catalog, types, isCurrent) {
  const {type:picker,data} = form.elements;
  const submit = form.querySelector('[type=submit]');
  const feedback = form.querySelector('[role=alert]');
  let active, request = 0;
  picker.addEventListener('change',load);
  load();
  async function load() {
    const option = types[Number(picker.value)];
    const generation = ++request;
    active = undefined;
    submit.disabled = true;
    data.readOnly = true;
    feedback.textContent = '';
    const identity = {pluginId:option.plugin.id,resourceType:option.type.resourceType,dataVersion:Math.max(...option.type.dataVersions)};
    try {
      const contract = await readExtensionContract(catalog,identity,{signal:AbortSignal.timeout(8000)});
      if (!isCurrent() || request !== generation) return;
      active = {identity,contract};
      data.value = indent(contract ? contract.defaultData : {});
      data.readOnly = false;
      submit.disabled = false;
    } catch (error) {
      if (isCurrent() && request === generation) feedback.textContent = error.message;
    }
  }
  return () => {
    if (!active) throw new Error('正在读取扩展资料的数据契约。');
    const extension = normalizeExtensionResource({...active.identity,data:JSON.parse(data.value),assetIds:[]});
    assertExtensionContent(extension.data,active.contract);
    return extension;
  };
}

export function readExtensionDraftMessage(message, extension, contract) {
  if (message?.type !== 'wenshu:plugin:save' || Object.keys(message).length !== 2 || !Object.hasOwn(message, 'data')) return null;
  const draft = normalizeExtensionResource({...extension,data:message.data});
  assertExtensionContent(draft.data,contract);
  return draft;
}

export function openExtensionResourceEditor({bindPeers, title, extension, isCurrent, canEdit = () => false, onSave, onClose}) {
  const initialFocus = document.activeElement, abort = new AbortController(), dialog = document.createElement('dialog');
  dialog.className = 'extension-resource-dialog';
  dialog.setAttribute('aria-label', title);
  dialog.innerHTML = `<div class="modal-content"><h2>${esc(title)}</h2><p>${esc(extension.pluginId)} · ${esc(extension.resourceType)} · v${extension.dataVersion}</p><p role="status" data-extension-entry-status>正在查看插件是否可用…</p><div data-extension-frame-host></div><label class="field"><span>资料 JSON</span><textarea data-extension-json spellcheck="false" rows="8"></textarea></label><p class="form-error" role="status" data-extension-result></p><div class="modal-actions"><button type="button" class="button quiet" data-extension-close>关闭</button><button type="button" class="button outline" data-extension-export>导出 JSON</button>${canEdit() ? '<button type="button" class="button primary" data-extension-save>保存资料</button>' : ''}</div></div>`;
  const find = selector => dialog.querySelector(selector);
  const text = find('[data-extension-json]'), result = find('[data-extension-result]'), entryStatus = find('[data-extension-entry-status]');
  const close = find('[data-extension-close]'), save = find('[data-extension-save]');
  let saved = indent(extension.data), pluginDraft = saved, busy = false, frame, ready = false, contract, loaded = false;
  text.value = saved;
  const canSave = () => dialog.open && isCurrent() && canEdit() && loaded && !busy;
  function refreshControls() {
    if (save) save.disabled = !canSave();
    text.readOnly = !canSave();
  }
  function sendToPlugin(data) {
    frame?.contentWindow?.postMessage({type: 'wenshu:plugin:load', resourceType: extension.resourceType,
      dataVersion: extension.dataVersion, data, mode: canEdit() ? 'edit' : 'read'}, '*');
  }
  function receive(event) {
    if (!dialog.open || !isCurrent() || !frame || event.source !== frame.contentWindow || event.origin !== 'null') return;
    const message = event.data;
    if (!ready && message?.type === 'wenshu:plugin:ready' && Object.keys(message).length === 1) {
      ready = true; entryStatus.textContent = ''; sendToPlugin(extension.data); return;
    }
    if (!ready || !canSave()) return;
    try {
      const draft = readExtensionDraftMessage(message, extension, contract);
      if (!draft) return;
      if (text.value !== saved && text.value !== pluginDraft) {
        result.textContent = 'JSON 有手动修改，请先保存当前内容。';return;
      }
      pluginDraft = indent(draft.data);text.value = pluginDraft;
      result.textContent = '插件已更新草稿。';
    } catch (error) {
      result.textContent = error.message;
    }
  }
  function requestClose() {
    if (busy || (text.value !== saved && !window.confirm('此扩展资料有未保存内容。关闭编辑器？'))) return;
    dialog.close();
  }
  close.onclick = requestClose;
  dialog.addEventListener('cancel', event => {event.preventDefault(); requestClose();});
  dialog.addEventListener('close', () => {
    abort.abort();
    window.removeEventListener('message', receive);
    dialog.remove();
    if (initialFocus?.isConnected) initialFocus.focus();
    onClose?.();
  }, {once: true});
  find('[data-extension-export]').onclick = () => {
    let contents, filename;
    try {
      contents = indent(normalizeExtensionResource({...extension, data: JSON.parse(text.value)}));
      filename = fileName(title) + '.extension.json';
    } catch {
      contents = text.value; filename = fileName(title) + '.draft.json';
    }
    const url = URL.createObjectURL(new Blob([contents], {type: 'application/json'}));
    const link = document.createElement('a');
    link.href = url; link.download = filename; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  if (save) save.onclick = async () => {
    if (!canSave()) {result.textContent = '编辑权限或当前资料已改变，草稿仍可导出。';return;}
    let next;
    try {
      next = normalizeExtensionResource({...extension,data:JSON.parse(text.value)});
      assertExtensionContent(next.data,contract);
    }
    catch (error) {result.textContent = error.message; return;}
    busy = true; close.disabled = true; save.disabled = true; text.readOnly = true; result.textContent = '正在保存…';
    try {
      await onSave(next);
      saved = indent(next.data);pluginDraft = saved;text.value = saved;
      result.textContent = '已保存。';
      if (ready && isCurrent()) sendToPlugin(next.data);
    } catch (error) {
      result.textContent = error.message || '保存未完成。';
    } finally {
      busy = false; close.disabled = false; refreshControls();
    }
  };
  document.body.append(dialog); dialog.showModal();
  refreshControls();
  window.addEventListener('message', receive);
  const signal = AbortSignal.any([abort.signal,AbortSignal.timeout(8000)]);
  void readExtensionCatalog({signal}).then(async catalog => {
    if (!dialog.open || !isCurrent()) return;
    const entry = extensionResourceEntry(catalog, extension, location.origin);
    if (!entry) {entryStatus.textContent = '当前工作空间没有可用的插件界面，可查看或导出资料 JSON。';return;}
    contract = await readExtensionContract(catalog,extension,{signal});
    if (!dialog.open || !isCurrent()) return;
    loaded = true;
    refreshControls();
    try { assertExtensionContent(extension.data,contract); }
    catch {
      entryStatus.textContent = '现有内容与插件契约不符。可导出原始 JSON，或修正内容并保存后重新打开。';
      return;
    }
    frame = document.createElement('iframe'); frame.title = title;
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.referrerPolicy = 'no-referrer'; frame.src = entry.href;
    entryStatus.textContent = '正在等待插件界面…';
    find('[data-extension-frame-host]').append(frame);
    setTimeout(() => {
      if (dialog.open && !ready) entryStatus.textContent = '插件界面暂未响应，可查看或导出资料 JSON。';
    }, 8000);
  }).catch(error => {
    if (dialog.open && !abort.signal.aborted) entryStatus.textContent = error.message || '暂时无法读取插件清单。';
  });
  bindPeers?.(dialog,{isDirty:()=>text.value!==saved,isBusy:()=>busy,draft:()=>text.value,replace(next){
    if(next.pluginId!==extension.pluginId||next.resourceType!==extension.resourceType||next.dataVersion!==extension.dataVersion)return false;
    assertExtensionContent(next.data,contract);
    extension=next;saved=indent(next.data);pluginDraft=saved;text.value=saved;result.textContent='';
    if(ready&&isCurrent())sendToPlugin(next.data);
  }});
  return dialog;
}
