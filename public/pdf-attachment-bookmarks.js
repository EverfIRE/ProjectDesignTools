export function bindSmartPdfBookmarks(viewer, pdf, { signal, canRead, position, jump }) {
  const toggle = viewer.querySelector('[data-attachment-pdf-bookmarks-toggle]');
  const panel = viewer.querySelector('[data-attachment-pdf-bookmarks]');
  const document = viewer.ownerDocument;
  let loading, loaded = false, selection = 0;
  const cancel = () => { selection++; };
  const available = () => !signal.aborted && canRead();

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

  async function follow(destination, status) {
    const requested = ++selection;
    const stillNeeded = () => requested === selection && available() && !panel.hidden;
    status.textContent = '';
    try {
      const target = typeof destination === 'string' ? await pdf.getDestination(destination) : destination;
      if (!stillNeeded()) return;
      if (!Array.isArray(target) || !target.length) throw Error('Invalid PDF destination');
      const reference = target[0];
      const index = Number.isInteger(reference) ? reference : await pdf.getPageIndex(reference);
      if (!stillNeeded()) return;
      if (!Number.isInteger(index) || index < 0 || index >= pdf.numPages) throw Error('Invalid PDF page');
      await jump(index + 1, target, stillNeeded);
    } catch {
      if (stillNeeded()) status.textContent = '无法跳转到此书签';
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
        label.textContent = item.title?.trim() || '未命名书签';
        if (internal) {
          label.type = 'button';
          label.addEventListener('click', () => { void follow(item.dest, status); }, { signal });
        }
        row.append(label);
        group.list.append(row);
        if (item.items?.length) {
          const nested = document.createElement('ul');
          row.append(nested);
          groups.push({ items:item.items, list:nested });
        }
      }
    }
    panel.replaceChildren(list, status);
  }

  toggle.addEventListener('click', () => {
    if (!available()) return;
    setOpen(panel.hidden);
    if (panel.hidden || loading || loaded) return;
    panel.replaceChildren(message('正在读取书签…'));
    loading = pdf.getOutline().then(items => {
      if (!available()) return;
      if (items?.length) render(items);
      else panel.replaceChildren(message('此 PDF 没有书签'));
      loaded = true;
    }).catch(() => {
      if (available()) panel.replaceChildren(message('无法读取书签'));
    }).finally(() => { loading = undefined; });
  }, { signal });
  toggle.hidden = false;

  return { cancel, hide() { setOpen(false); toggle.hidden = true; } };
}
