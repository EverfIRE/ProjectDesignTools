import { readRtfAttachment, RTF_STYLE } from './core/project-asset-rtf.js';

const formats = [[RTF_STYLE.b, 'strong'], [RTF_STYLE.i, 'em'], [RTF_STYLE.ul, 'u'], [RTF_STYLE.strike, 's']];

export function renderRtfAttachment(bytes, document, { signal } = {}) {
  signal?.throwIfAborted();
  let decoded;
  try { decoded = readRtfAttachment(bytes, { signal }); }
  catch {
    signal?.throwIfAborted();
    throw Error('无法读取此 RTF 的正文，请下载原件查看');
  }
  const element = document.createElement('article');
  element.className = 'attachment-docx-document attachment-rtf-document';
  if (decoded.omitted) {
    const notice = document.createElement('p');
    notice.className = 'attachment-rtf-notice';
    notice.textContent = '正文预览省略了部分对象或版式内容。';
    element.append(notice);
  }
  const pages = decoded.pages.map((blocks, index) => {
    signal?.throwIfAborted();
    const page = document.createElement('section');
    page.className = 'attachment-docx-page';
    page.dataset.docxPage = String(index);
    page.setAttribute('aria-label', `第 ${index + 1} 页`);
    page.hidden = index > 0;
    for (const { align, runs } of blocks) {
      const line = document.createElement('p');
      line.dir = 'auto';
      line.style.textAlign = align;
      if (!runs.length) line.append(document.createElement('br'));
      for (const { style, text } of runs) {
        let part = document.createTextNode(text);
        for (const [flag, tag] of formats) {
          if (!(style & flag)) continue;
          const wrapper = document.createElement(tag);
          wrapper.append(part);
          part = wrapper;
        }
        line.append(part);
      }
      page.append(line);
    }
    element.append(page);
    return page;
  });
  let current = 0;
  return {
    element,
    dispose() { element.replaceChildren(); },
    pageCount: pages.length,
    showPage(index) {
      if (!Number.isSafeInteger(index) || !pages[index]) return false;
      pages[current].hidden = true;
      current = index;
      pages[current].hidden = false;
      return true;
    },
  };
}
