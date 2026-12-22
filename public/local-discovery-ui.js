import {esc,icon} from './wiki-ui.js';

function rootNotice(report) {
  if (!report) return '';
  if (report.state === 'permission') return '需要读取权限';
  if (report.state === 'missing') return '找不到目录，可移除后重新添加';
  if (report.state !== 'ok') return '无法读取目录，请检查连接或重新选择';
  return [
    report.skipped && `跳过 ${report.skipped} 个无法读取的目录`,
    report.invalid && `${report.invalid} 份清单无效`,
    report.limited && '仅扫描了部分目录，请添加更具体的子目录',
  ].filter(Boolean).join('，');
}

function resultRow(project, index) {
  const places = project.locations;
  const location = places.length === 1
    ? `<small title="${esc(places[0].path)}">${esc(places[0].path)}</small>`
    : `<select aria-label="选择要打开的工程目录"><option value="" disabled selected>选择目录（${places.length} 份）</option>${places.map((item,i)=>
      `<option value="${i}">${esc(item.path)} · ${esc(item.name)} · 保存版本 ${item.version}</option>`).join('')}</select>`;
  return `<div class="project-row" data-found-project="${esc(project.id)}">
    <div class="project-row-main"><strong title="${esc(project.id)}">${esc(project.name)}</strong>${location}</div>
    <button type="button" class="button outline small" data-open-found="${index}" aria-label="打开 ${esc(project.name)}" ${places.length>1?'disabled':''}>打开</button>
  </div>`;
}

export function mountLocalDiscovery(host, {repository, isCurrent, open}) {
  if (!host || !repository?.discoveryRoots) return;
  if (!globalThis.isSecureContext || !globalThis.showDirectoryPicker) {
    host.innerHTML = `<details><summary>发现本地工程</summary><p class="modal-note">请使用支持目录访问的浏览器，通过 HTTPS 或本机地址打开络简，再选择搜索目录。</p></details>`;
    return;
  }
  host.innerHTML = `<div class="discovery-head"><strong>发现本地工程</strong>
    <div class="local-search-actions">
      <button type="button" class="button quiet small" data-rescan-local hidden>${icon('refresh',14)}重新扫描</button>
      <button type="button" class="button outline small" data-add-search-root>${icon('plus',14)}添加搜索目录</button>
    </div></div>
    <div data-search-roots></div>
    <p data-local-search-status role="status"></p>
    <p data-local-search-error class="form-error" role="alert"></p>
    <input type="search" data-local-search-query placeholder="搜索名称、编号或目录" aria-label="筛选发现的本地工程" hidden>
    <div data-found-projects></div>`;
  const $ = selector => host.querySelector(selector);
  const refresh = $('[data-rescan-local]'), status = $('[data-local-search-status]'), error = $('[data-local-search-error]');
  const folders = $('[data-search-roots]'), results = $('[data-found-projects]'), query = $('[data-local-search-query]');
  let generation = 0, roots = [], projects = [], busy = false, limit = 30;
  const active = () => host.isConnected && isCurrent();

  function renderFolders(reports = []) {
    refresh.hidden = !roots.length;
    folders.innerHTML = roots.map(({label},i) => {
      const report = reports[i], notice = rootNotice(report);
      return `<div class="local-search-root">
        ${icon('folder',15)}<span title="${esc(label)}">${esc(label)}</span>
        ${report?.state === 'permission' ? `<button type="button" class="button outline small" data-allow-root="${i}">重新授权</button>` : ''}
        <button type="button" class="button quiet small" data-remove-root="${i}" aria-label="停止搜索 ${esc(label)}" title="移除搜索目录，保留工程和文件">停止搜索</button>
        ${notice ? `<small>${esc(notice)}</small>` : ''}</div>`;
    }).join('');
  }

  function renderResults() {
    const term = query.value.trim().toLowerCase();
    const matches = projects.filter(p => !term || p.id.toLowerCase().includes(term) ||
      p.locations.some(item => (item.name+' '+item.path).toLowerCase().includes(term)));
    query.hidden = projects.length <= 5;
    results.innerHTML = matches.slice(0,limit).map(resultRow).join('') +
      (limit < matches.length ? '<button type="button" class="button quiet small" data-more-found>显示更多</button>' : '');
    status.textContent = !projects.length ? '未发现新工程' : term ? `匹配 ${matches.length} 个工程` : `发现 ${projects.length} 个新工程`;
    for (const button of results.querySelectorAll('[data-open-found]')) {
      const project = matches[button.dataset.openFound];
      const select = button.parentElement.querySelector('select');
      if (select) select.onchange = () => {
        const selected = project.locations[select.value];
        button.disabled = !selected;
        if (selected) {
          button.parentElement.querySelector('strong').textContent = selected.name;
          button.setAttribute('aria-label','打开 '+selected.name);
        }
      };
      button.onclick = () => act(async () => {
        const location = project.locations[select?.value ?? 0];
        if (!location) return;
        button.disabled = true;
        button.textContent = '正在打开…';
        if (select) select.disabled = true;
        try { await open(button,{id:project.id,handle:location.handle}); }
        finally {
          button.disabled = false;
          button.textContent = '打开';
          if (select) select.disabled = false;
        }
      });
    }
    const more = $('[data-more-found]');
    if (more) more.onclick = () => { limit += 30; renderResults(); };
  }

  async function scan(updated) {
    const token = ++generation;
    const current = () => token === generation && active();
    error.textContent = results.textContent = query.value = '';
    projects = [];
    query.hidden = true;
    limit = 30;
    status.textContent = '正在检查搜索目录…';
    try {
      const selected = updated ?? await repository.discoveryRoots();
      if (!current()) return;
      // The browser exposes only a leaf name. Distinguish equally named
      // roots on different volumes in both the controls and the results.
      roots = selected.map((root,i) => {
        const name = root.handle.name;
        const label = selected.some(other=>other.id!==root.id && other.handle.name===name) ? `${name}（目录 ${i+1}）` : name;
        return {...root,label};
      });
      renderFolders();
      if (!roots.length) {
        status.textContent = '选择上级目录后，每次打开工作空间都会自动查找其中的工程。';
        return;
      }
      const {projects:found,reports} = await repository.discoverLocalProjects(roots,{
        isCurrent:current,
        onProgress:report => {
          if (report.checked % 40 < 4) status.textContent = `正在扫描 ${roots.find(r=>r.id===report.id).label} · 已检查 ${report.checked} 个目录`;
        },
      });
      if (!current()) return;
      projects = found;
      renderFolders(reports);
      renderResults();
      if (!reports.some(item => item.state === 'ok')) status.textContent = '未能扫描，请检查上方目录。';
      else if (!projects.length && reports.some(item => item.limited || item.skipped || item.invalid || item.state !== 'ok'))
        status.textContent = '已扫描的范围内未发现新工程。';
    } catch (cause) {
      if (current()) { status.textContent = ''; error.textContent = cause.message || '读取搜索目录失败。'; }
    }
  }

  async function act(work) {
    if (busy || !active()) return;
    busy = true;
    error.textContent = '';
    try { await work(); }
    catch (cause) {
      if (active() && cause.name !== 'AbortError' && cause.code !== 'DIALOG_CLOSED') {
        error.textContent = ['NotAllowedError','SecurityError'].includes(cause.name)
          ? '未获得目录权限，请重新选择并允许访问。' : cause.message || '目录操作失败，请重新选择。';
      }
    } finally { busy = false; }
  }

  $('[data-add-search-root]').onclick = () => act(async () => {
    const handle = await showDirectoryPicker({mode:'read',id:'luojian-project-search'});
    if (active()) void scan(await repository.addDiscoveryRoot(handle));
  });
  folders.onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    const {removeRoot,allowRoot} = button.dataset;
    const root = roots[removeRoot ?? allowRoot];
    if (removeRoot !== undefined) return act(async () => { void scan(await repository.removeDiscoveryRoot(root.id)); });
    return act(async () => {
      if (await root.handle.requestPermission({mode:'read'}) !== 'granted') throw Error('无法读取，请重新添加该搜索目录并授权。');
      if (active()) void scan();
    });
  };
  refresh.onclick = () => { if (!busy) void scan(); };
  query.oninput = () => { limit = 30; renderResults(); };
  void scan();
}
