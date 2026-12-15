import { readLegacyWordPreview } from './core/project-asset-doc.js';

export function renderLegacyDocAttachment(bytes, document, { signal } = {}) {
  signal?.throwIfAborted();
  let blocks;
  try {
    blocks = readLegacyWordPreview(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  } catch {
    throw Error('无法可靠读取此 Word 文件的可见正文，请下载原件查看');
  }
  signal?.throwIfAborted();
  const element = document.createElement('div');
  element.className = 'attachment-docx-document attachment-legacy-doc';
  const appendText = (parent, text) => {
    const paragraph = document.createElement('p');
    paragraph.dir = 'auto';
    paragraph.textContent = text;
    parent.append(paragraph);
  };
  if (!blocks.length) appendText(element, '此文档没有可预览的正文');
  for (const block of blocks) {
    if (!block.rows) {
      appendText(element, block.text);
      continue;
    }
    const table = document.createElement('table');
    const body = table.createTBody();
    for (const cells of block.rows) {
      const row = body.insertRow();
      for (const text of cells) appendText(row.insertCell(), text);
    }
    element.append(table);
  }
  return { element, dispose: () => element.replaceChildren(), pageCount: 1 };
}
