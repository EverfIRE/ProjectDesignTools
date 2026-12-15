import { icon } from './icons.js';

const entryKey = ({ driveId, fileId, spaceId, nodeId }) => spaceId
  ? JSON.stringify(['wiki', spaceId, nodeId ?? null]) : JSON.stringify([driveId, fileId ?? null]);

export function openSmartWpsCloudPicker(parent, { provider, launcher, limit, purpose = 'attachment', canUse, onSelect, onClose }) {
  const document = parent.ownerDocument, win = document.defaultView;
  const lifetime = new win.AbortController(), { signal } = lifetime;
  const dialog = document.createElement('dialog');
  dialog.className = 'sd-wps-cloud-picker';
  dialog.dataset.wpsCloudPicker = purpose;
  if (purpose === 'attachment') dialog.dataset.attachmentWpsCloudPicker = '';
  dialog.dataset.resourceLibraryDisabled = '';
  const relation = purpose === 'relation', title = relation ? '选择 WPS 多维表格' : '选择 WPS 云文件';
  const searchLabel = relation ? '搜索所有 WPS 多维表格' : '搜索所有 WPS 云文件';
  const sources = [
    ['recent', '最近'], ['personal', '我的云文档'], ['shared', '共享给我'],
    ...(relation ? [['sharedByMe', '我分享的']] : []), ['starred', '星标'], ['frequent', '常用'], ['libraries', '团队文档'],
    ...(relation && provider.wiki ? [['wiki', '知识库']] : []),
  ];
  dialog.setAttribute('aria-label', title);
  dialog.innerHTML = `<header><h3>${title}</h3><button type="button" data-wps-cloud-close aria-label="关闭云文件选择">×</button></header>
    <div class="sd-wps-cloud-auth" hidden><button type="button" data-wps-cloud-authorize>授权访问 WPS 云文件</button></div>
    <div class="sd-wps-cloud-browser" hidden>
      <nav aria-label="文件来源">${sources.map(([id, label]) => `<button type="button" data-wps-cloud-view="${id}" aria-pressed="false"${id === 'wiki' ? ' hidden' : ''}>${label}</button>`).join('')}</nav>
      <div class="sd-wps-cloud-toolbar">
        <button type="button" data-wps-cloud-back hidden>返回上一级</button>
        <button type="button" data-wps-wiki-authorize hidden>授权访问 WPS 知识库</button>
        <span data-wps-cloud-location></span>
        <input type="search" data-wps-cloud-search aria-label="${searchLabel}" placeholder="${relation ? '搜索多维表格' : '搜索云文件'}" maxlength="120">
      </div>
      <ul data-wps-cloud-entries aria-label="文件"></ul>
      <button type="button" data-wps-cloud-more hidden>加载更多</button>
    </div>
    <p data-wps-cloud-status role="status" aria-live="polite"></p>
    <footer>
      <div data-wps-cloud-selection hidden><span data-wps-cloud-count></span><ul data-wps-cloud-selected aria-label="已选文件"></ul></div>
      <div class="sd-wps-cloud-footer-actions">
        <button type="button" data-wps-cloud-close>取消</button>
        <button type="button" class="sd-primary" data-wps-cloud-confirm disabled>${relation ? '确定' : '添加'}</button>
      </div>
    </footer>`;
  const auth = dialog.querySelector('.sd-wps-cloud-auth'), browser = dialog.querySelector('.sd-wps-cloud-browser');
  const authorize = dialog.querySelector('[data-wps-cloud-authorize]'), nav = browser.querySelector('nav');
  const wikiAuthorize = browser.querySelector('[data-wps-wiki-authorize]');
  const wikiTab = nav.querySelector('[data-wps-cloud-view=wiki]');
  const search = browser.querySelector('[data-wps-cloud-search]'), entries = browser.querySelector('[data-wps-cloud-entries]');
  const location = browser.querySelector('[data-wps-cloud-location]'), back = browser.querySelector('[data-wps-cloud-back]');
  const more = browser.querySelector('[data-wps-cloud-more]'), status = dialog.querySelector('[data-wps-cloud-status]');
  const selection = dialog.querySelector('[data-wps-cloud-selection]'), selectedEntries = dialog.querySelector('[data-wps-cloud-selected]');
  const count = dialog.querySelector('[data-wps-cloud-count]'), confirm = dialog.querySelector('[data-wps-cloud-confirm]');
  const shown = new Map(), selected = new Map();
  const isGlobalSearch = () => view !== 'wiki' && Boolean(search.value.trim());
  let wikiAccess;
  let view = 'recent', folders = [], cursor, listing, searchTimer, busy = false, retry = false, closed = false;

  function close(restoreFocus = false) {
    if (closed) return;
    closed = true;
    cancelList();
    lifetime.abort();
    if (dialog.open) dialog.close();
    dialog.remove();
    if (restoreFocus && launcher?.isConnected) launcher.focus({ preventScroll: true });
    onClose?.();
  }
  function current() {
    if (closed) return false;
    if (canUse()) return true;
    close();
    return false;
  }
  function message(text = '', error = false) {
    status.textContent = text;
    status.classList.toggle('sd-error', error);
  }
  function showError(error, fallback) {
    if (error.code === 'WPS_WIKI_REAUTHORIZE') {
      wikiAccess = { available: true, authorized: false };
      for (const [key, entry] of selected) if (entry.spaceId) selected.delete(key);
      shown.clear();
      cursor = undefined;
      retry = false;
      paintNavigation();
      paintFiles();
    }
    if (error.code === 'WPS_CLOUD_REAUTHORIZE') {
      browser.hidden = selection.hidden = true;
      auth.hidden = false;
      selected.clear();
      paintSelection();
    }
    message(error.message || fallback, true);
  }
  function cancelList() {
    win.clearTimeout(searchTimer);
    listing?.abort();
    listing = undefined;
  }
  function paintSelection() {
    count.textContent = `已选 ${selected.size} 项`;
    selectedEntries.replaceChildren(...Array.from(selected, ([key, entry]) => {
      const item = document.createElement('li'), remove = document.createElement('button');
      remove.type = 'button';
      remove.dataset.wpsCloudRemove = key;
      remove.textContent = entry.name;
      remove.setAttribute('aria-label', '移除 ' + entry.name);
      remove.disabled = busy;
      item.append(remove);
      return item;
    }));
    confirm.disabled = browser.hidden || busy || !selected.size;
    for (const button of entries.querySelectorAll('button[data-wps-cloud-key]')) {
      const key = button.dataset.wpsCloudKey, entry = shown.get(key), checked = selected.has(key);
      button.disabled = busy || entry.kind === 'file' && (entry.selectable === false || limit > 1 && selected.size >= limit && !checked);
      if (entry.kind === 'file') button.setAttribute('aria-pressed', String(checked));
    }
  }
  function paintFiles() {
    entries.replaceChildren(...Array.from(shown, ([key, entry]) => {
      const item = document.createElement('li'), button = document.createElement('button');
      button.type = 'button';
      button.dataset.wpsCloudKey = key;
      button.dataset.wpsCloudKind = entry.kind;
      button.innerHTML = icon(entry.kind === 'file' ? 'file' : 'folder', 16);
      const title = document.createElement('span');
      title.textContent = title.title = entry.name;
      button.append(title);
      item.append(button);
      return item;
    }));
    paintSelection();
  }
  function paintNavigation() {
    const globalSearch = isGlobalSearch();
    wikiAuthorize.hidden = view !== 'wiki' || wikiAccess?.authorized === true;
    for (const button of nav.querySelectorAll('button')) button.setAttribute('aria-pressed', String(!globalSearch && button.dataset.wpsCloudView === view));
    back.hidden = !globalSearch && !folders.length;
    back.textContent = globalSearch ? '返回目录' : '返回上一级';
    location.textContent = globalSearch ? '全部 WPS 云文件' : folders.map(entry => entry.name).join(' / ');
  }
  function paintMore() {
    more.hidden = !cursor && !retry;
    more.disabled = busy || Boolean(listing);
    more.textContent = retry ? '重试' : '加载更多';
  }
  function setBusy(value) {
    busy = value;
    dialog.setAttribute('aria-busy', String(value));
    authorize.disabled = wikiAuthorize.disabled = search.disabled = back.disabled = value;
    for (const button of nav.querySelectorAll('button')) button.disabled = value;
    paintSelection();
    paintMore();
  }
  async function load(append = false) {
    if (!current() || busy) return;
    cancelList();
    if (!append) { cursor = undefined; shown.clear(); paintFiles(); }
    retry = false;
    if (view === 'wiki' && !wikiAccess?.authorized) { paintMore(); message('授权后可浏览当前账号可访问的 WPS 知识库'); return; }
    const controller = new win.AbortController();
    listing = controller;
    const active = () => listing === controller && !controller.signal.aborted && current();
    const globalSearch = isGlobalSearch();
    const folder = globalSearch ? null : folders.at(-1);
    paintMore();
    message('正在读取云文件…');
    try {
      const result = view === 'wiki' ? await provider.wiki.list({ query: search.value.trim(), cursor,
        spaceId: folder?.spaceId, nodeId: folder?.nodeId, signal: controller.signal,
      }) : await provider.list({
        view: globalSearch ? 'all' : folder ? 'folder' : view, query: search.value.trim(), cursor,
        ...(folder ? { driveId: folder.driveId, parentId: folder.fileId } : {}),
        signal: controller.signal,
      });
      if (!active()) return;
      for (const entry of result.items) shown.set(entryKey(entry), entry);
      cursor = result.nextCursor;
      paintFiles();
      message(shown.size ? '' : '暂无可显示的文件');
    } catch (error) {
      if (!active()) return;
      retry = true;
      showError(error, '无法读取 WPS 云文件');
    } finally {
      if (listing === controller) { listing = undefined; paintMore(); }
    }
  }
  function navigate() {
    search.value = '';
    search.setAttribute('aria-label', view === 'wiki' ? '搜索当前知识库目录' : searchLabel);
    paintNavigation();
    void load();
  }
  async function checkWikiAccess(authorizing = false) {
    if (!current() || !wikiTab) return;
    if (authorizing) setBusy(true);
    try {
      const result = await provider.wiki[authorizing ? 'authorize' : 'status']({ signal });
      if (!current()) return;
      wikiAccess = result;
      wikiTab.hidden = !result.available;
      paintNavigation();
    } catch (error) {
      if (authorizing && current()) showError(error, '无法完成 WPS 知识库授权');
    } finally {
      if (authorizing && current()) {
        setBusy(false);
        if (wikiAccess?.authorized) navigate();
      }
    }
  }
  async function checkAccess(authorizing = false) {
    if (!current() || busy) return;
    setBusy(true);
    message(authorizing ? '等待 WPS 授权…' : '正在检查 WPS 云文件权限…');
    try {
      const access = await (authorizing ? provider.authorize({ signal }) : provider.status({ signal }));
      if (!current()) return;
      auth.hidden = !access.available || access.authorized;
      browser.hidden = selection.hidden = !access.available || !access.authorized;
      message(access.available ? '' : '此项目尚未配置 WPS 云文件');
    } catch (error) {
      if (current()) showError(error, '无法检查 WPS 云文件权限');
    } finally {
      if (current()) {
        setBusy(false);
        if (!browser.hidden) { navigate(); void checkWikiAccess(); }
        else if (!auth.hidden) authorize.focus({ preventScroll: true });
      }
    }
  }
  async function applySelection() {
    if (!current() || busy || !selected.size) return;
    cancelList();
    setBusy(true);
    message(relation ? '正在读取所选多维表格…' : '正在添加所选文件…');
    try {
      const first = selected.values().next().value;
      const result = first.spaceId
        ? await provider.wiki.select({ spaceId: first.spaceId, nodeId: first.nodeId }, { signal })
        : await provider.select(Array.from(selected.values(), ({ driveId, fileId }) => ({ driveId, fileId })), { signal });
      if (!current()) return;
      onSelect(result);
      close(true);
    } catch (error) {
      if (current()) showError(error, relation ? '无法读取所选多维表格' : '无法添加所选云文件');
    } finally { if (current()) setBusy(false); }
  }
  dialog.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button.hasAttribute('data-wps-cloud-close')) { close(true); return; }
    if (!current() || busy) return;
    if (button === authorize) void checkAccess(true);
    else if (button === wikiAuthorize) void checkWikiAccess(true);
    else if (button === confirm) void applySelection();
    else if (button === more) void load(Boolean(cursor));
    else if (button === back) {
      if (!isGlobalSearch()) folders.pop();
      navigate();
      (back.hidden ? search : back).focus({ preventScroll: true });
    }
    else if (button.dataset.wpsCloudView) { view = button.dataset.wpsCloudView; folders = []; navigate(); }
    else if (button.dataset.wpsCloudRemove) {
      selected.delete(button.dataset.wpsCloudRemove);
      paintSelection();
      (selectedEntries.querySelector('button') ?? search).focus({ preventScroll: true });
    } else if (button.dataset.wpsCloudKey) {
      const key = button.dataset.wpsCloudKey, entry = shown.get(key);
      if (entry.kind === 'folder' || entry.kind === 'library') { folders.push(entry); navigate(); }
      else {
        if (selected.has(key)) selected.delete(key);
        else if (entry.selectable !== false) {
          if (limit === 1) selected.clear();
          if (selected.size < limit) selected.set(key, entry);
        }
        paintSelection();
      }
    }
  }, { signal });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(true); }, { signal });
  dialog.addEventListener('close', () => close(true), { signal });
  search.addEventListener('input', event => {
    if (event.isComposing || !current() || busy) return;
    cancelList();
    shown.clear(); cursor = undefined; retry = false;
    paintNavigation();
    paintFiles();
    paintMore();
    searchTimer = win.setTimeout(() => void load(), 240);
  }, { signal });

  parent.append(dialog);
  try { dialog.showModal(); }
  catch (error) { close(); throw error; }
  void checkAccess();
  return { contains: target => dialog.contains(target), close };
}
