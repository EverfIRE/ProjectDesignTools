const pageSize = 100;
const bytes = new Intl.NumberFormat('zh-CN');

export function renderZipAttachmentDirectory(entries, document) {
  const element = document.createElement('div');
  element.dataset.attachmentZipDirectory = '';
  element.innerHTML = `<div data-attachment-zip-pages role="group" aria-label="目录翻页">
    <button type="button" data-attachment-zip-prev>上一页</button>
    <output aria-live="polite"></output>
    <button type="button" data-attachment-zip-next>下一页</button>
  </div><table aria-label="压缩包目录">
    <thead><tr><th scope="col">路径</th><th scope="col">类型</th><th scope="col">原始大小</th></tr></thead>
    <tbody></tbody>
  </table><p data-attachment-zip-empty hidden>压缩包中没有文件或文件夹</p>`;
  const body = element.querySelector('tbody');
  const pages = element.querySelector('[data-attachment-zip-pages]');
  const previous = pages.querySelector('[data-attachment-zip-prev]');
  const next = pages.querySelector('[data-attachment-zip-next]');
  const count = Math.ceil(entries.length / pageSize);
  let page = 0;

  function show() {
    const rows = entries.slice(page * pageSize, (page + 1) * pageSize).map(entry => {
      const row = document.createElement('tr');
      for (const value of [entry.name, entry.folder ? '文件夹' : '文件', entry.folder ? '—' : bytes.format(entry.size) + ' B']) {
        row.insertCell().textContent = value;
      }
      return row;
    });
    body.replaceChildren(...rows);
    previous.disabled = page === 0;
    next.disabled = page + 1 === count;
    pages.querySelector('output').textContent = `${page + 1} / ${count} · 共 ${entries.length} 项`;
    if (element.parentElement) element.parentElement.scrollTop = 0;
  }

  previous.addEventListener('click', () => { if (page > 0) { page--; show(); } });
  next.addEventListener('click', () => { if (page + 1 < count) { page++; show(); } });
  pages.hidden = count <= 1;
  element.querySelector('table').hidden = count === 0;
  element.querySelector('[data-attachment-zip-empty]').hidden = count !== 0;
  if (count) show();
  return { element, dispose: () => element.replaceChildren() };
}
