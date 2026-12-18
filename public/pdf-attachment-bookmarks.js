const wideReader = 560;

export function bindSmartPdfBookmarks(viewer, pdf, { signal, canRead, position, jump }) {
  const toggle = viewer.querySelector('[data-attachment-pdf-bookmarks-toggle]');
  const panel = viewer.querySelector('[data-attachment-pdf-bookmarks]');
  const document = viewer.ownerDocument;
  const available = () => !signal.aborted && canRead();
  const compact = () => viewer.clientWidth < wideReader;
  const entries = new Map();
  let selection = 0, currentPage = 1, active, loaded, loading, userToggled = false;
  const cancel = () => { selection++; };

  function setOpen(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (!open) cancel();
    position();
  }

  function message(text) {
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.textContent = text;
    return status;
  }

  function mark(entry) {
    if (active === entry) return;
    active?.label.removeAttribute('aria-current');
    active = entry;
    active?.label.setAttribute('aria-current', 'location');
  }

  function setPage(number) {
    currentPage = number;
    if (active?.page === number) return;
    // Keep the latest preceding section selected until another section starts.
    let match;
    for (const entry of entries.values()) {
      if (entry.page <= number && (!match || entry.page > match.page)) match = entry;
    }
    mark(match);
  }

  async function resolve(entry) {
    if (entry.page) return;
    const target = typeof entry.dest === 'string' ? await pdf.getDestination(entry.dest) : entry.dest;
    if (!available()) return;
    if (!Array.isArray(target) || target.length < 2) throw Error('Invalid PDF destination');
    const reference = target[0];
    const index = Number.isInteger(reference) ? reference : await pdf.getPageIndex(reference);
    if (!available()) return;
    if (!Number.isInteger(index) || index < 0 || index >= pdf.numPages) throw Error('Invalid PDF page');
    entry.target = target;
    entry.page = index + 1;
    entry.label.dataset.pdfPage = entry.page;
    entry.label.title = entry.label.textContent + ' · 第 ' + entry.page + ' 页';
  }

  async function follow(entry, status) {
    const requested = ++selection;
    const stillNeeded = () => requested === selection && available() && !panel.hidden;
    status.textContent = '';
    try {
      await resolve(entry);
      if (!stillNeeded()) return;
      await jump(entry.page, entry.target, stillNeeded);
      if (!stillNeeded()) return;
      mark(entry);
      if (compact()) {
        setOpen(false);
        viewer.querySelector('[data-attachment-pdf-viewport]').focus({ preventScroll:true });
      }
    } catch {
      if (stillNeeded()) status.textContent = '无法跳转到此目录项';
    }
  }

  function render(items) {
    const list = document.createElement('ul');
    const status = message('');
    const groups = [{ items, list }];
    while (groups.length) {
      const group = groups.pop();
      for (const item of group.items) {
        const row = document.createElement('li');
        const internal = typeof item.dest === 'string' || Array.isArray(item.dest);
        const label = document.createElement(internal ? 'button' : 'span');
        label.textContent = item.title?.trim() || '未命名目录项';
        label.title = label.textContent;
        if (internal) {
          const entry = { label, dest:item.dest };
          entries.set(label, entry);
          label.type = 'button';
          label.addEventListener('click', () => { void follow(entry, status); }, { signal });
        }
        row.append(label);
        group.list.append(row);
        if (item.items?.length) {
          const nested = document.createElement('ul');
          const branch = document.createElement('button');
          branch.type = 'button';
          branch.className = 'pdf-outline-branch';
          const expand = open => {
            nested.hidden = !open;
            branch.setAttribute('aria-expanded', String(open));
            branch.setAttribute('aria-label', (open ? '折叠' : '展开') + label.textContent);
          };
          expand(true);
          branch.addEventListener('click', () => expand(nested.hidden), { signal });
          row.prepend(branch);
          row.append(nested);
          groups.push({ items:item.items, list:nested });
        }
      }
    }
    panel.replaceChildren(list, status);
  }

  // Page references may require network range reads. Resolve visible entries on
  // demand rather than requesting every page of a large PDF when it opens.
  const Observer = document.defaultView.IntersectionObserver;
  const observer = Observer && new Observer(changes => {
    if (!available()) return;
    for (const { target, isIntersecting } of changes) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      const entry = entries.get(target);
      if (entry) void resolve(entry).then(() => {
        if (available() && entry.page <= currentPage && (!active || entry.page > active.page)) mark(entry);
      }).catch(() => {}); // A broken destination must not prevent reading.
    }
  }, { root: panel });
  signal.addEventListener('abort', () => observer?.disconnect(), { once:true });

  function load() {
    if (loading || loaded || !available()) return;
    panel.replaceChildren(message('正在读取目录…'));
    loading = pdf.getOutline().then(items => {
      if (!available()) return;
      if (items?.length) {
        render(items);
        if (!userToggled && !compact()) setOpen(true);
        for (const label of entries.keys()) observer?.observe(label);
      } else panel.replaceChildren(message('此 PDF 未嵌入目录（书签）。'));
      loaded = true;
    }).catch(() => {
      if (available()) panel.replaceChildren(message('无法读取目录，请使用页码跳转。'));
    }).finally(() => { loading = undefined; });
  }

  toggle.addEventListener('click', () => {
    if (!available()) return;
    userToggled = true;
    setOpen(panel.hidden);
    if (!panel.hidden) load();
  }, { signal });
  toggle.hidden = false;
  load();
  return { cancel, setPage, hide() { observer?.disconnect(); setOpen(false); toggle.hidden = true; } };
}
