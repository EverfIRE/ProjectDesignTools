import {
  isSmartDocumentMediaUrl, isSmartRichText, isSmartRichTextEmpty, normalizeSmartRichText, plainSmartRichText,
  SMART_RICH_TEXT_TAGS, SMART_RICH_TEXT_VOID_TAGS,
  SMART_RICH_TEXT_FONT_SIZES, SMART_RICH_TEXT_ALIGNMENTS, SMART_RICH_TEXT_ALIGN_TAGS, SMART_RICH_TEXT_STYLE_TAGS,
  SMART_RICH_TEXT_COLUMN_COUNTS, SMART_RICH_TEXT_MAX_TEXT, SMART_PRINT_TEXT_FORMAT,
  SMART_PRINT_TEXT_FONT_SIZES, SMART_PRINT_TEXT_FONT_FAMILIES, SMART_PRINT_TEXT_LINE_HEIGHTS,
  normalizeSmartPrintTextLayout, isSmartPrintTextLayout,
} from './core/smart-document-rich-text.js';
import { normalizeSmartAttachments } from './core/smart-document-attachment.js';
import { splitSmartTableMediaReference } from './core/smart-document-media.js';
import { PROJECT_ASSET_ACCEPT } from './core/project-asset-types.js';
import { renderedMediaURL } from './local-media.js';
import { bindSmartRichTextFind } from './smart-document-rich-text-find.js';
import { bindRichTextMentionPicker, richTextMentionPickerMarkup } from './smart-document-rich-text-mentions.js';
import { createRichTextAutosave } from './smart-document-rich-text-autosave.js';
import { bindPrintTextControls, printTextControlsMarkup, renderPrintTextVariable } from './smart-document-print-text-controls.js';
import { renderMarkdown } from './wiki-render.js';

const format = 'wenshu-rich-text';
const tags = new Set(SMART_RICH_TEXT_TAGS);
const voidTags = new Set(SMART_RICH_TEXT_VOID_TAGS);
const headings = 'h1,h2,h3,h4,h5,h6';
let nextOutlineId = 0;
const legacyFontKeywords = ['x-small', 'small', 'medium', 'large', 'x-large', 'xx-large', 'xxx-large'];
const alignCommands = { left: 'justifyLeft', center: 'justifyCenter', right: 'justifyRight', justify: 'justifyFull' };
const tableGridSize = 8;
const tableArrowOffsets = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
const tableDimensions = (row, column) => `${row} 行 × ${column} 列`;
const textBlocks = {
  code: { tag: 'pre', markup: '<pre data-rich-text-code-text><br></pre>' },
  quote: { tag: 'blockquote', markup: '<blockquote><p><br></p></blockquote>' },
  divider: { tag: 'hr', markup: '<hr>' },
};
const codeTextSelector = 'pre[data-rich-text-code-text]';
const emptyParagraphMarkup = '<p><br></p>';
const codeCommands = new Set(['undo', 'redo', 'formatBlock', 'insertLineBreak']);
const findButtonMarkup = '<button type="button" data-rich-text-find-toggle aria-expanded="false" aria-label="查找正文" title="查找正文（Ctrl+F）"><span class="sd-rich-text-find-icon" aria-hidden="true"></span></button>';
const emojiChoices = [
  ['😀', '笑脸'], ['😂', '笑哭'], ['😊', '微笑'], ['😍', '喜爱'], ['🤔', '思考'], ['😅', '苦笑'],
  ['🥳', '庆祝'], ['😮', '惊讶'], ['😢', '哭泣'], ['😴', '困倦'], ['😎', '墨镜'], ['🙃', '倒脸'],
  ['👍', '点赞'], ['👏', '鼓掌'], ['🙏', '双手合十'], ['👋', '挥手'], ['💪', '加油'], ['🙌', '举手庆祝'],
  ['❤️', '红心'], ['✨', '闪光'], ['🎉', '礼花'], ['💡', '灯泡'], ['✅', '完成'], ['⚠️', '警告'],
];

function cssColor(value) {
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  const channels = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(value)?.slice(1).map(Number);
  return channels?.every(channel => channel <= 255) ? `#${channels.map(channel => channel.toString(16).padStart(2, '0')).join('')}` : '';
}

function extractFormatting(node, tag, printMode = false) {
  const formatting = {};
  if (SMART_RICH_TEXT_STYLE_TAGS.includes(tag)) {
    const oldFont = node.localName === 'font';
    const color = cssColor(node.style.color || (oldFont ? node.getAttribute('color') : '') || '');
    const backgroundColor = cssColor(node.style.backgroundColor);
    const cssSize = node.style.fontSize;
    const legacySizeIndex = cssSize ? legacyFontKeywords.indexOf(cssSize.replace(/^-webkit-/, '')) : Number(oldFont && node.getAttribute('size')) - 1;
    const fontSize = /px$/.test(cssSize) ? Number.parseFloat(cssSize) : SMART_RICH_TEXT_FONT_SIZES[legacySizeIndex];
    if (color) formatting.color = color;
    if (backgroundColor) formatting.backgroundColor = backgroundColor;
    if ((printMode ? SMART_PRINT_TEXT_FONT_SIZES : SMART_RICH_TEXT_FONT_SIZES).includes(fontSize)) formatting.fontSize = fontSize;
    if (printMode) {
      const fontFamily = (node.style.fontFamily || (oldFont ? node.getAttribute('face') : '') || '').replace(/^["']|["']$/g, '');
      if (SMART_PRINT_TEXT_FONT_FAMILIES.includes(fontFamily)) formatting.fontFamily = fontFamily;
    }
  }
  if (SMART_RICH_TEXT_ALIGN_TAGS.includes(tag)) {
    const align = (node.style.textAlign || node.getAttribute('align') || '').replace(/^-webkit-/, '');
    if (SMART_RICH_TEXT_ALIGNMENTS.includes(align)) formatting.align = align;
    const lineHeight = Number(node.style.lineHeight);
    if (printMode && SMART_PRINT_TEXT_LINE_HEIGHTS.includes(lineHeight)) formatting.lineHeight = lineHeight;
  }
  return formatting;
}

function renderMention(document, node, editable, insideLink) {
  const linked = node.kind === 'document' && !editable && !insideLink;
  const element = document.createElement(linked ? 'a' : node.kind === 'date' ? 'time' : 'span');
  element.className = 'sd-rich-text-mention';
  element.dataset.richTextMention = node.kind;
  element.dataset.richTextMentionId = node.target;
  element.dataset.richTextMentionLabel = node.label;
  element.contentEditable = 'false';
  element.textContent = node.kind === 'person' ? `@${node.label}` : node.label;
  if (linked) {
    element.href = node.target;
    element.target = '_blank';
    element.rel = 'noopener noreferrer';
  }
  if (node.kind === 'date') element.dateTime = node.target;
  return element;
}

function renderNode(document, node, editable, insideLink = false) {
  if (typeof node === 'string') return document.createTextNode(node);
  if (node.tag === 'mention') return renderMention(document, node, editable, insideLink);
  if (node.tag === 'printVariable') return renderPrintTextVariable(document, node);
  const element = document.createElement(node.tag);
  if (node.color) element.style.color = node.color;
  if (node.backgroundColor) element.style.backgroundColor = node.backgroundColor;
  if (node.fontSize) element.style.fontSize = `${node.fontSize}px`;
  if (node.align) element.style.textAlign = node.align;
  if (node.fontFamily) element.style.fontFamily = node.fontFamily;
  if (node.lineHeight) element.style.lineHeight = node.lineHeight;
  if (node.printRepeatLink) element.dataset.printRepeatLink = node.printRepeatLink;
  if (node.tag === 'pre' && !node.children?.some(child => typeof child !== 'string')) {
    element.dataset.richTextCodeText = '';
    if (editable && !node.children?.some(Boolean)) element.append(document.createElement('br'));
  }
  if (node.tag === 'a') {
    element.dataset.richTextHref = node.href;
    const href = renderedMediaURL(node.href);
    if (href) element.setAttribute('href', href);
    const reference = splitSmartTableMediaReference(node.href);
    const download = (reference?.localAssetId || reference?.projectId)
      && new URLSearchParams(reference.suffix.split('#', 1)[0]).get('download') === '1';
    if (download) {
      element.dataset.richTextFileLink = '';
      element.contentEditable = 'false';
      if (href) element.download = plainSmartRichText({ format, nodes: node.children ?? [] }) || '附件';
      else element.setAttribute('aria-disabled', 'true');
    } else {
      element.target = '_blank';
      element.rel = 'noopener noreferrer';
    }
  }
  if (node.tag === 'img') {
    element.dataset.richTextSrc = node.src;
    const src = renderedMediaURL(node.src);
    if (src) element.setAttribute('src', src);
    if (node.alt !== undefined) element.alt = node.alt;
    else element.setAttribute('aria-label', '图片');
    element.loading = 'lazy';
    element.referrerPolicy = 'no-referrer';
  }
  if (node.tag === 'li' && node.checked !== undefined) {
    element.dataset.richTextTask = String(node.checked);
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = node.checked;
    box.disabled = !editable;
    box.dataset.richTextTaskToggle = '';
    box.setAttribute('aria-label', '待办完成状态');
    box.contentEditable = 'false';
    element.append(box);
  }
  if (node.layout === 'columns') {
    element.dataset.richTextColumns = '';
    element.contentEditable = 'false';
    for (const [index, child] of node.children.entries()) {
      const column = renderNode(document, child, editable, insideLink);
      column.dataset.richTextColumn = '';
      if (editable) {
        column.contentEditable = 'true';
        column.tabIndex = 0;
        column.setAttribute('aria-label', `第 ${index + 1} 栏`);
        if (!column.hasChildNodes()) {
          const paragraph = document.createElement('p');
          paragraph.append(document.createElement('br'));
          column.append(paragraph);
        }
      }
      element.append(column);
    }
  } else {
    for (const child of node.children ?? []) element.append(renderNode(document, child, editable, insideLink || node.tag === 'a'));
  }
  return element;
}

function extractNodes(nodes, replacement, printControls) {
  return Array.from(nodes).flatMap(node => {
    if (node.nodeType === 3) return node.data ? [node.data] : [];
    if (node.nodeType !== 1 || node.matches('input,script,style,template,svg,math,iframe,object,embed')) return [];
    const tag = node.localName === 'font' ? 'span' : node.localName;
    const childNodes = replacement?.container === node ? replacement.nodes : node.childNodes;
    const printVariable = printControls?.readVariable(node);
    if (printVariable) return [printVariable];
    if (node.matches('.sd-rich-text-mention[data-rich-text-mention-id][data-rich-text-mention-label]')) {
      const { richTextMention: kind, richTextMentionId: target, richTextMentionLabel: label } = node.dataset;
      return [{ tag: 'mention', kind, target, label }];
    }
    if (tag === 'mention') return extractNodes(childNodes, replacement, printControls);
    if (!tags.has(tag)) return extractNodes(childNodes, replacement, printControls);
    let children;
    if (node.matches(codeTextSelector)) {
      // Chromium leaves a trailing break as a caret placeholder in editable pre elements.
      const code = node.lastChild?.nodeName === 'BR' ? node.innerText.replace(/\n$/u, '') : node.innerText;
      children = code ? [code] : [];
    } else children = voidTags.has(tag) ? [] : extractNodes(childNodes, replacement, printControls);
    const formatting = extractFormatting(node, tag, !!printControls);
    if (tag === 'span' && !Object.keys(formatting).length) return children;
    const result = { tag, ...formatting };
    if (children.length) result.children = children;
    if (node.hasAttribute('data-rich-text-columns')) result.layout = 'columns';
    if (printControls && tag === 'tr' && node.dataset.printRepeatLink) result.printRepeatLink = node.dataset.printRepeatLink;
    if (tag === 'a') {
      result.href = node.dataset.richTextHref || node.getAttribute('href');
      if (!result.href) return children;
    }
    if (tag === 'img') {
      result.src = node.dataset.richTextSrc || node.getAttribute('src');
      if (!result.src) return [];
      if (node.hasAttribute('alt')) result.alt = node.alt;
    }
    if (tag === 'li' && node.hasAttribute('data-rich-text-task')) {
      const box = node.querySelector(':scope > [data-rich-text-task-toggle]');
      result.checked = box ? box.checked : node.dataset.richTextTask === 'true';
    }
    return [result];
  });
}

function markdownPasteMarkup(document, source) {
  if (!source || source.length > SMART_RICH_TEXT_MAX_TEXT) return '';
  const template = document.createElement('template');
  // The wiki renderer escapes raw Markdown HTML. Extract and validate the resulting nodes
  // against the narrower rich-text model before inserting anything into the editor.
  // The table editor stores text, not the visual and accessible copies of a formula.
  template.innerHTML = renderMarkdown(source, { literalMath: true }).html;
  const { content } = template;
  if (!content.querySelector(`${headings},strong,em,del,blockquote,pre,code,ul,ol,table,hr,a,img`)) return '';
  for (const link of content.querySelectorAll('a')) {
    if (!isSmartDocumentMediaUrl(link.getAttribute('href'))) link.replaceWith(...link.childNodes);
  }
  for (const image of content.querySelectorAll('img')) {
    if (!isSmartDocumentMediaUrl(image.getAttribute('src'))) image.replaceWith(image.alt);
  }
  for (const strike of content.querySelectorAll('del')) {
    const element = document.createElement('s');
    element.append(...strike.childNodes);
    strike.replaceWith(element);
  }
  for (const block of content.querySelectorAll('pre > code')) block.parentElement.textContent = block.textContent.replace(/\n$/u, '');
  for (const box of content.querySelectorAll('li > input[type="checkbox"]')) box.parentElement.dataset.richTextTask = String(box.checked);
  const { nodes } = normalizeSmartRichText({ format, nodes: extractNodes(content.childNodes) });
  const sanitized = document.createElement('template');
  const inertDocument = sanitized.content.ownerDocument;
  sanitized.content.append(...nodes.map(node => renderNode(inertDocument, node, true)));
  return sanitized.innerHTML;
}

export function openSmartRichTextEditor(host, { title, value, editable = false, onApply, onDraft, onClose, trigger, uploadImage, uploadAttachment, canEdit, getMentionCandidates, autosave, onExportDraft, printTemplate }) {
  const document = host.ownerDocument;
  const printMode = editable && !!printTemplate;
  const automaticSave = editable && !printMode && typeof autosave === 'function';
  const fontSizes = printMode ? SMART_PRINT_TEXT_FONT_SIZES : SMART_RICH_TEXT_FONT_SIZES;
  const dialog = document.createElement('dialog');
  dialog.className = 'sd-rich-text-dialog';
  dialog.dataset.smartRichTextDialog = '';
  if (printMode) dialog.dataset.smartPrintTextDialog = '';
  dialog.dataset.editable = String(editable);
  dialog.setAttribute('aria-label', title || '富文本');
  dialog.innerHTML = `<div class="sd-rich-text-frame">
    <header class="sd-rich-text-header"><strong data-rich-text-title></strong><div>
      ${editable ? '' : findButtonMarkup}
      <button type="button" data-rich-text-fullscreen aria-label="全屏" title="全屏">⛶</button>
      <button type="button" data-rich-text-close aria-label="关闭富文本">×</button>
    </div></header>
    ${editable ? `<div class="sd-rich-text-toolbar" role="toolbar" aria-label="富文本格式">
      <button type="button" data-rich-text-command="undo" aria-label="撤销" title="撤销">↶</button>
      <button type="button" data-rich-text-command="redo" aria-label="重做" title="重做">↷</button>
      <select data-rich-text-format aria-label="文本样式">
        <option value="p">正文</option><option value="h1">标题 1</option><option value="h2">标题 2</option><option value="h3">标题 3</option>
        <option value="h4">标题 4</option><option value="h5">标题 5</option><option value="h6">标题 6</option>
        <option value="blockquote">引用</option><option value="pre">代码块</option>
      </select>
      <select data-rich-text-font-size aria-label="字号" title="字号">
        <option value="">字号</option>${fontSizes.map(size => `<option value="${size}">${size} px</option>`).join('')}
      </select>
      ${printMode ? `<select data-print-text-font-family aria-label="字体" title="字体"><option value="">字体</option>${SMART_PRINT_TEXT_FONT_FAMILIES.map(name => `<option>${name}</option>`).join('')}</select>
      <select data-print-text-line-height aria-label="行距" title="行距"><option value="">行距</option>${SMART_PRINT_TEXT_LINE_HEIGHTS.map(height => `<option>${height}</option>`).join('')}</select>` : ''}
      <button type="button" data-rich-text-command="bold" aria-label="加粗" title="加粗"><b>B</b></button>
      <button type="button" data-rich-text-command="italic" aria-label="斜体" title="斜体"><i>I</i></button>
      <button type="button" data-rich-text-command="underline" aria-label="下划线" title="下划线"><u>U</u></button>
      <button type="button" data-rich-text-command="strikeThrough" aria-label="删除线" title="删除线"><s>S</s></button>
      <div class="sd-rich-text-color"><button type="button" data-rich-text-color-apply="color" aria-label="应用文字颜色" title="应用文字颜色">A</button><input type="color" data-rich-text-color aria-label="选择文字颜色" title="选择文字颜色" value="#27313b"></div>
      <div class="sd-rich-text-color"><button type="button" data-rich-text-color-apply="background-color" aria-label="应用文字高亮" title="应用文字高亮">高亮</button><input type="color" data-rich-text-background-color aria-label="选择文字高亮颜色" title="选择文字高亮颜色" value="#ffe599"></div>
      <details class="sd-rich-text-script-menu" data-rich-text-script-menu>
        <summary aria-label="上标和下标" title="上标和下标"><span aria-hidden="true">X<sup>2</sup></span></summary>
        <div>
          <button type="button" data-rich-text-command="superscript"><span aria-hidden="true">X<sup>2</sup></span>上标</button>
          <button type="button" data-rich-text-command="subscript"><span aria-hidden="true">X<sub>2</sub></span>下标</button>
        </div>
      </details>
      <button type="button" data-rich-text-command="insertUnorderedList" aria-label="项目符号列表" title="项目符号列表">☷</button>
      <button type="button" data-rich-text-command="insertOrderedList" aria-label="编号列表" title="编号列表">≡</button>
      <button type="button" data-rich-text-insert="task" aria-label="待办列表" title="待办列表">☑</button>
      <select data-rich-text-align aria-label="段落对齐" title="段落对齐">
        <option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option><option value="justify">两端对齐</option>
      </select>
      ${findButtonMarkup}
      ${printMode ? '<button type="button" data-print-text-toggle aria-expanded="true">内容变量</button>' : ''}
      <details class="sd-rich-text-insert"><summary>＋ 插入</summary><div>
        <button type="button" data-rich-text-insert="task">待办列表</button>
        <button type="button" data-rich-text-insert="link">超链接</button>
        <button type="button" data-rich-text-insert="image">图片</button>
        <button type="button" data-rich-text-insert="table" aria-expanded="false">表格<span aria-hidden="true">›</span></button>
        <div class="sd-rich-text-table-options" data-rich-text-table-options role="group" aria-label="表格尺寸" hidden>
          <output aria-hidden="true">${tableDimensions(1, 1)}</output>
          <div class="sd-rich-text-table-grid" style="--table-grid-size:${tableGridSize}">
            ${Array.from({ length: tableGridSize ** 2 }, (_, index) => {
              const row = Math.floor(index / tableGridSize) + 1;
              const column = index % tableGridSize + 1;
              const label = tableDimensions(row, column);
              return `<button type="button" data-table-row="${row}" data-table-column="${column}" aria-label="${label}" tabindex="${index === 0 ? 0 : -1}"></button>`;
            }).join('')}
          </div>
        </div>
        ${uploadAttachment ? '<button type="button" data-rich-text-insert="file">本地文件</button>' : ''}
        <button type="button" data-rich-text-insert="columns" aria-expanded="false">分栏<span aria-hidden="true">›</span></button>
        <div class="sd-rich-text-column-options" data-rich-text-columns-options role="group" aria-label="分栏布局" hidden>
          ${SMART_RICH_TEXT_COLUMN_COUNTS.map(count => `<button type="button" data-rich-text-column-count="${count}"><span style="--column-count:${count}" aria-hidden="true"></span>${count} 栏</button>`).join('')}
        </div>
        <button type="button" data-rich-text-insert="quote">引用</button>
        <button type="button" data-rich-text-insert="code">代码块</button>
        <button type="button" data-rich-text-emoji-toggle aria-expanded="false">表情符号<span aria-hidden="true">›</span></button>
        <div class="sd-rich-text-emoji-options" data-rich-text-emoji-options role="group" aria-label="表情符号" hidden>
          ${emojiChoices.map(([emoji, name]) => `<button type="button" data-rich-text-emoji="${emoji}" aria-label="${name}" title="${name}">${emoji}</button>`).join('')}
        </div>
        <button type="button" data-rich-text-insert="divider">分隔线</button>
        ${printMode ? '' : '<button type="button" data-rich-text-insert="mention"><span aria-hidden="true">@</span>提及</button>'}
      </div></details>
    </div>
    <div class="sd-rich-text-insert-options" data-rich-text-insert-options hidden>
      <label><span data-rich-text-url-label></span><input type="text" data-rich-text-url maxlength="4096" inputmode="url" autocomplete="off"></label>
      <label><span data-rich-text-label-caption></span><input type="text" data-rich-text-label maxlength="256" autocomplete="off"></label>
      ${typeof uploadImage === 'function' ? '<label data-rich-text-image-file hidden><span>上传图片</span><input type="file" data-rich-text-file accept="image/png,image/jpeg,image/webp,image/gif"></label>' : ''}
      ${uploadAttachment ? `<label data-rich-text-attachment-file hidden><span>本地文件</span><input type="file" data-rich-text-local-file accept="${PROJECT_ASSET_ACCEPT}"></label>` : ''}
      <button type="button" data-rich-text-insert-cancel>取消</button><button type="button" data-rich-text-insert-apply class="sd-primary">插入</button>
      <output class="sd-note" data-rich-text-upload-status role="status"></output>
    </div>` : ''}
    <div class="sd-rich-text-find" data-rich-text-find-panel role="search" aria-label="查找正文" hidden>
      <input type="search" data-rich-text-find-query aria-label="查找正文" placeholder="查找正文" autocomplete="off">
      <output data-rich-text-find-count aria-live="polite"></output>
      <button type="button" data-rich-text-find-prev aria-label="上一个匹配" title="上一个匹配" disabled>↑</button>
      <button type="button" data-rich-text-find-next aria-label="下一个匹配" title="下一个匹配" disabled>↓</button>
      <button type="button" data-rich-text-find-close aria-label="关闭正文查找" title="关闭正文查找">×</button>
    </div>
    <div class="sd-rich-text-workspace${printMode ? ' sd-print-text-workspace sd-print-text-controls-open' : ''}"><nav class="sd-rich-text-outline" aria-label="目录">
      <button type="button" data-rich-text-outline-toggle aria-expanded="true" aria-label="收起目录"><span data-rich-text-outline-arrow aria-hidden="true">«</span><span data-rich-text-outline-label>目录</span></button>
      <div data-rich-text-outline></div></nav>
      <div class="sd-rich-text-scroll"><div data-rich-text-content aria-label="${printMode ? '打印模板正文' : '富文本正文'}"></div></div>
      ${printMode ? printTextControlsMarkup : ''}
    </div>
    <footer class="sd-rich-text-footer"><span class="sd-note" data-rich-text-count></span><p role="alert" class="sd-error" data-rich-text-error></p>
      ${automaticSave ? `<div class="sd-rich-text-autosave">
        <span data-rich-text-save-status role="status"></span><button type="button" data-rich-text-save-retry hidden>重试保存</button>
        ${typeof onExportDraft === 'function' ? '<button type="button" data-rich-text-export-draft hidden>导出草稿</button>' : ''}
        <button type="button" data-rich-text-save-continue hidden>继续编辑</button>
      </div>` : ''}
      <div class="sd-rich-text-zoom" role="group" aria-label="正文显示缩放">
        <button type="button" data-rich-text-zoom-out aria-label="缩小正文" title="缩小正文">−</button>
        <button type="button" data-rich-text-zoom-reset aria-label="正文缩放 100%，恢复原大小" title="恢复原大小">100%</button>
        <button type="button" data-rich-text-zoom-in aria-label="放大正文" title="放大正文">＋</button>
      </div>
      ${editable ? `<button type="button" data-rich-text-discard ${printMode ? '' : 'hidden'}>${printMode ? '取消' : automaticSave ? '放弃未保存的修改' : '放弃本次修改'}</button><button type="button" data-rich-text-apply class="sd-primary">${printMode ? '完成' : '确定'}</button>` : ''}
    </footer>
  </div>${editable ? `${printMode ? '' : richTextMentionPickerMarkup}<dialog class="sd-rich-text-paste" data-rich-text-paste aria-label="选择粘贴格式">
    <strong>选择粘贴格式</strong><div>
      <button type="button" class="sd-primary" data-rich-text-paste-mode="markdown">粘贴为 Markdown</button>
      <button type="button" data-rich-text-paste-mode="plain">粘贴为纯文本</button>
      <button type="button" data-rich-text-paste-mode="cancel">取消</button>
    </div></dialog>` : ''}`;
  const get = selector => dialog.querySelector(selector);
  const content = get('[data-rich-text-content]');
  const find = bindSmartRichTextFind(dialog, content);
  const outline = get('[data-rich-text-outline]');
  const outlineToggle = get('[data-rich-text-outline-toggle]');
  outline.id = `sd-rich-text-outline-${++nextOutlineId}`;
  outlineToggle.setAttribute('aria-controls', outline.id);
  const status = get('[data-rich-text-error]');
  const count = get('[data-rich-text-count]');
  const formatSelect = get('[data-rich-text-format]');
  const fontSizeSelect = get('[data-rich-text-font-size]');
  const fontFamilySelect = get('[data-print-text-font-family]');
  const lineHeightSelect = get('[data-print-text-line-height]');
  const alignSelect = get('[data-rich-text-align]');
  const applyButton = get('[data-rich-text-apply]');
  const discardButton = get('[data-rich-text-discard]');
  const saveStatus = get('[data-rich-text-save-status]');
  const retrySave = get('[data-rich-text-save-retry]');
  const exportDraft = get('[data-rich-text-export-draft]');
  const continueSave = get('[data-rich-text-save-continue]');
  const popover = get('.sd-rich-text-insert');
  const insertMenu = popover?.querySelector(':scope > div');
  const insertChoices = [...(insertMenu?.querySelectorAll(':scope > button') ?? [])];
  const scriptMenu = get('[data-rich-text-script-menu]');
  const tableOptions = get('[data-rich-text-table-options]');
  const tableGrid = get('.sd-rich-text-table-grid');
  const emojiToggle = get('[data-rich-text-emoji-toggle]');
  const emojiOptions = get('[data-rich-text-emoji-options]');
  const columnsOptions = get('[data-rich-text-columns-options]');
  const insertSubmenus = editable ? [
    { toggle: get('[data-rich-text-insert=table]'), options: tableOptions },
    { toggle: get('[data-rich-text-insert=columns]'), options: columnsOptions },
    { toggle: emojiToggle, options: emojiOptions },
  ] : [];
  const insertOptions = get('[data-rich-text-insert-options]');
  const destination = get('[data-rich-text-url]');
  const label = get('[data-rich-text-label]');
  const fullscreen = get('[data-rich-text-fullscreen]');
  const fileInput = get('[data-rich-text-file]');
  const localFileInput = get('[data-rich-text-local-file]');
  const insertApply = get('[data-rich-text-insert-apply]');
  const uploadStatus = get('[data-rich-text-upload-status]');
  const pasteDialog = get('[data-rich-text-paste]');
  let caret, activeInsert, applying = false, disposed = false, backdropPressed = false, uploadRevision = 0;
  let pendingPaste;
  let mentionRange, mentionMode, suppressMentionInput = false;
  let slashRange, slashIndex = 0;
  let composing = false, autosaver, printControls;
  const printHistory = [];
  let printHistoryIndex = -1;
  const canChange = () => editable && dialog.open && !disposed && (!trigger || trigger.isConnected) && (canEdit ? canEdit() : !trigger?.disabled);
  const canWrite = () => !applying && canChange();
  const mentions = editable && !printMode ? bindRichTextMentionPicker(dialog, {
    getCandidates: getMentionCandidates, onPick: insertMention,
    onDismiss(restoreFocus) {
      if (restoreFocus && insideContent(mentionRange)) {
        caret = mentionRange.cloneRange();
        if (mentionMode !== 'menu') caret.collapse(false);
        recoverCaret();
      }
      mentionRange = mentionMode = undefined;
    },
  }) : null;

  function paragraph() {
    const block = document.createElement('p');
    block.append(document.createElement('br'));
    return block;
  }
  function positionCaret(node, end = false) {
    const range = document.createRange();
    range.selectNodeContents(node);
    range.collapse(!end);
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    caret = range.cloneRange();
  }
  function insideContent(range) {
    return range && content.contains(range.startContainer) && content.contains(range.endContainer);
  }
  function enclosing(node, selector) {
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    const target = element?.closest(selector);
    return content.contains(target) ? target : null;
  }
  function editingArea(node) {
    return enclosing(node, '[data-rich-text-column]') ?? content;
  }
  function select(range) {
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }
  function rememberCaret() {
    const selection = document.getSelection();
    if (!selection?.rangeCount || !insideContent(selection.getRangeAt(0))) return;
    caret = selection.getRangeAt(0).cloneRange();
    const mention = caret.collapsed && enclosing(caret.startContainer, '[data-rich-text-mention],[data-print-text-variable]');
    if (mention) {
      // Native redo can restore the selection inside the noneditable token.
      caret.setStartAfter(mention);
      caret.collapse(true);
      select(caret);
    }
    if (formatSelect) {
      const node = caret.startContainer.nodeType === 1 ? caret.startContainer : caret.startContainer.parentElement;
      const block = node?.closest(`${headings},blockquote,pre`);
      formatSelect.value = block && content.contains(block) ? block.localName : 'p';
      const paragraph = node?.closest(SMART_RICH_TEXT_ALIGN_TAGS.join(','));
      alignSelect.value = paragraph && paragraph !== content ? extractFormatting(paragraph, paragraph.localName).align ?? 'left' : 'left';
      const style = document.defaultView.getComputedStyle(node ?? content);
      const computedSize = Number.parseFloat(style.fontSize);
      fontSizeSelect.value = fontSizes.includes(computedSize) ? String(computedSize) : '';
      if (printMode) {
        const fontFamily = style.fontFamily.replace(/^["']|["']$/g, '');
        fontFamilySelect.value = SMART_PRINT_TEXT_FONT_FAMILIES.includes(fontFamily) ? fontFamily : '';
        lineHeightSelect.value = paragraph && paragraph !== content ? paragraph.style.lineHeight : '';
      }
    }
    printControls?.sync(caret);
  }
  function recoverCaret() {
    if (!insideContent(caret)) positionCaret(content, true);
    const target = caret.cloneRange(), area = editingArea(target.startContainer);
    if (editingArea(target.endContainer) !== area) target.collapse(true);
    area.focus({ preventScroll: true });
    select(target);
    return document.getSelection().getRangeAt(0);
  }
  function read() {
    const nodes = extractNodes(content.childNodes, undefined, printControls);
    if (printMode) return normalizeSmartPrintTextLayout({ format: SMART_PRINT_TEXT_FORMAT, nodes });
    const result = normalizeSmartRichText({ format, nodes });
    return isSmartRichTextEmpty(result) ? null : result;
  }
  function paintOutline() {
    if (printMode) return;
    const entries = [...content.querySelectorAll(headings)].filter(node => node.textContent.trim());
    outline.replaceChildren(...entries.map(node => {
      const item = document.createElement('button');
      item.type = 'button';
      item.style.setProperty('--heading-depth', Number(node.localName[1]) - 1);
      item.textContent = item.title = node.textContent.trim();
      item.addEventListener('click', () => node.scrollIntoView({ block: 'start' }));
      return item;
    }));
    if (!entries.length) outline.textContent = '暂无标题';
  }
  function updateCount(current) {
    const text = printMode ? content.textContent : plainSmartRichText(current);
    count.textContent = `${Array.from(text).length} 个字`;
    content.dataset.empty = String(printMode ? !text.trim() && !content.querySelector('table,img,hr') : current === null);
  }
  function historyPoint(node, offset) {
    const indexes = [];
    for (; node !== content; node = node.parentNode) {
      indexes.unshift(Array.prototype.indexOf.call(node.parentNode.childNodes, node));
    }
    return { indexes, offset };
  }
  function capturePrintHistory() {
    content.normalize();
    const html = content.innerHTML.replaceAll(' data-print-text-selected=""', '');
    if (printHistory[printHistoryIndex]?.html === html) return;
    const point = insideContent(caret) ? historyPoint(caret.endContainer, caret.endOffset) : null;
    printHistory.splice(++printHistoryIndex, printHistory.length, { html, point });
    if (printHistory.length > 64) {
      printHistory.shift();
      printHistoryIndex--;
    }
  }
  function movePrintHistory(delta) {
    const frame = printHistory[printHistoryIndex + delta];
    if (!frame) return;
    printHistoryIndex += delta;
    content.innerHTML = frame.html;
    printControls.paintRows();
    const node = frame.point?.indexes.reduce((parent, index) => parent?.childNodes[index], content);
    if (node) {
      const range = document.createRange();
      const extent = node.nodeType === 3 ? node.length : node.childNodes.length;
      range.setStart(node, Math.min(extent, frame.point.offset));
      range.collapse(true);
      caret = range;
    }
    recoverCaret();
    rememberCaret();
    update();
  }
  function update(interimInput = false) {
    if (printMode && (composing || interimInput)) return;
    if (autosaver && (composing || interimInput)) {
      autosaver.pause();
      return;
    }
    if (printMode) capturePrintHistory();
    paintOutline();
    find.refresh();
    try {
      const current = read();
      updateCount(current);
      status.textContent = '';
      if (canWrite()) {
        onDraft?.(current);
        autosaver?.stage(current);
      }
    } catch (error) {
      status.textContent = error.message;
      autosaver?.pause();
    }
  }
  function command(action, argument) {
    if (!canWrite()) return;
    rememberCaret();
    if (printMode && (action === 'undo' || action === 'redo')) {
      movePrintHistory(action === 'undo' ? -1 : 1);
      return;
    }
    if (!codeCommands.has(action) && enclosing(caret?.startContainer, codeTextSelector)) {
      status.textContent = '代码块只支持纯文本。';
      return;
    }
    recoverCaret();
    document.execCommand(action, false, argument);
    rememberCaret();
    update();
  }
  function applyPrintTextStyle(property, value) {
    if (!value || !canWrite()) return;
    const range = recoverCaret();
    const selector = SMART_RICH_TEXT_ALIGN_TAGS.join(',');
    const block = enclosing(range.startContainer, selector);
    if (!block || block === content || enclosing(range.startContainer, codeTextSelector)
      || block !== enclosing(range.endContainer, selector)) {
      status.textContent = '请选中同一个段落或单元格内的内容。';
      return;
    }
    if (range.collapsed || property === 'lineHeight') block.style[property] = value;
    else {
      const span = document.createElement('span');
      span.style[property] = value;
      span.append(range.cloneContents());
      if (!document.execCommand('insertHTML', false, span.outerHTML)) return;
    }
    rememberCaret();
    update();
  }
  function insertText(text, fromInsertMenu = false) {
    if (!text || !canWrite()) return;
    mentions?.close();
    if (fromInsertMenu) {
      const placement = takeSlash();
      if (placement) caret = placement;
    } else dismissSlash();
    const range = recoverCaret();
    suppressMentionInput = true;
    try {
      if (!document.execCommand('insertText', false, text)) {
        range.deleteContents();
        const node = document.createTextNode(text);
        range.insertNode(node);
        range.setStartAfter(node);
        range.collapse(true);
      }
    } finally { suppressMentionInput = false; }
    rememberCaret();
    update();
  }
  function finishPaste(mode) {
    const paste = pendingPaste;
    pendingPaste = undefined;
    pasteDialog.close();
    if (!paste || !canWrite() || !insideContent(paste.range)) return;
    caret = paste.range;
    if (mode === 'plain') { insertText(paste.text); return; }
    recoverCaret();
    if (mode !== 'markdown') return;
    if (!document.execCommand('insertHTML', false, paste.markup)) {
      status.textContent = '无法粘贴 Markdown，请调整光标位置或使用纯文本。';
      return;
    }
    rememberCaret();
    update();
  }
  function placeInline(node, nativeReplacement = false) {
    if (!canWrite()) return;
    const range = recoverCaret();
    if (nativeReplacement && document.execCommand('insertHTML', false, node.outerHTML)) {
      rememberCaret();
      update();
      return;
    }
    range.deleteContents();
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    rememberCaret();
    update();
  }
  function mentionAllowed(range) {
    return insideContent(range) && editingArea(range.startContainer) === editingArea(range.endContainer)
      && ![range.startContainer, range.endContainer].some(node => enclosing(node, `${codeTextSelector},a,[data-rich-text-mention]`));
  }
  function openMention(range, mode, query = '') {
    if (!mentionAllowed(range)) {
      if (mode === 'menu') status.textContent = '请在正文、表格或分栏的文本位置插入提及。';
      return;
    }
    if (activeInsert) hideInsert();
    find.close(false);
    mentionRange = range.cloneRange();
    mentionMode = mode;
    const anchor = range.cloneRange();
    anchor.collapse(false);
    mentions.open(anchor, query, mode !== 'typed');
  }
  function typedMention(event) {
    if (!mentions || !canWrite() || suppressMentionInput || event.isComposing) return;
    // Typing, IME and deletion can update an already-open query. A later input
    // opens a fresh picker only when it actually inserts an @ character.
    const active = mentionMode === 'typed';
    if (!active && !(event.data && /[@＠]/u.test(event.data))) return;
    const selected = document.getSelection();
    const cursor = selected?.rangeCount ? selected.getRangeAt(0) : null;
    const text = cursor?.startContainer;
    const prefix = cursor?.collapsed && text?.nodeType === 3 ? text.data.slice(0, cursor.startOffset) : '';
    const query = /[@＠]([^@＠\s，。；、]{0,80})$/u.exec(prefix);
    if (!query || !mentionAllowed(cursor) || /[A-Za-z0-9._%+-]/u.test(prefix[query.index - 1] ?? '')) {
      if (active) mentions.close();
      return;
    }
    const range = cursor.cloneRange();
    range.setStart(text, query.index);
    if (active) {
      mentionRange = range;
      mentions.query(cursor.cloneRange(), query[1]);
    } else if (!mentions.isOpen()) openMention(range, 'typed', query[1]);
  }
  function insertMention(entry) {
    if (!entry || !canWrite() || !mentionAllowed(mentionRange)) return;
    const placement = mentionRange.cloneRange();
    mentions?.close();
    caret = placement;
    recoverCaret();
    const node = renderMention(document, entry, true, false);
    const before = new Set(content.querySelectorAll('[data-rich-text-mention]'));
    if (!document.execCommand('insertHTML', false, node.outerHTML)) {
      placeInline(node);
      return;
    }
    const inserted = [...content.querySelectorAll('[data-rich-text-mention]')].find(item => !before.has(item));
    if (inserted) {
      const after = document.createRange();
      after.setStartAfter(inserted);
      after.collapse(true);
      select(after);
    }
    rememberCaret();
    update();
  }
  function isEmptyParagraph(node) {
    return node?.nodeType === 1 && node.matches('p,div') && !node.matches('[data-rich-text-columns]')
      && !node.textContent && !node.querySelector('img,hr,input,table,pre,blockquote,[data-rich-text-columns]');
  }
  function blockPlacement(range, area) {
    let anchor = range.startContainer;
    while (anchor !== area && anchor.parentNode !== area) anchor = anchor.parentNode;
    const replace = anchor !== area && (isEmptyParagraph(anchor) || anchor.contains(validSlashRange()?.startContainer ?? null));
    const next = anchor === area ? area.childNodes[range.startOffset] : replace ? anchor : anchor.nextSibling;
    return { anchor, replace, next, following: replace ? anchor.nextSibling : next };
  }
  function placeBlock(node, target) {
    if (!canWrite()) return false;
    const shortcut = validSlashRange();
    if (shortcut) caret = shortcut;
    const range = recoverCaret();
    const isColumns = node.hasAttribute('data-rich-text-columns');
    const area = isColumns ? content : editingArea(range.startContainer);
    const { anchor, replace, next, following } = blockPlacement(range, area);
    const after = !target || isColumns && !following ? paragraph() : null;
    if (node.localName === 'table' || isColumns) {
      const blocks = [...area.childNodes];
      const index = next ? blocks.indexOf(next) : blocks.length;
      blocks.splice(index, Number(replace), ...(after ? [node, after] : [node]));
      try {
        const nodes = area === content ? extractNodes(blocks) : extractNodes(content.childNodes, { container: area, nodes: blocks });
        normalizeSmartRichText({ format, nodes });
      } catch (error) {
        status.textContent = error.message;
        return false;
      }
    }
    if (shortcut && replace) {
      takeSlash();
      (target ?? after)?.setAttribute('data-rich-text-insert-target', '');
      range.selectNode(anchor);
      select(range);
      if (!document.execCommand('insertHTML', false, node.outerHTML + (after?.outerHTML ?? ''))) {
        status.textContent = '无法插入内容块，请调整光标位置后重试。';
        return false;
      }
      target = area.querySelector('[data-rich-text-insert-target]') ?? area;
      target.removeAttribute('data-rich-text-insert-target');
    } else {
      if (replace) anchor.replaceWith(node);
      else area.insertBefore(node, next ?? null);
      if (after) node.after(after);
      target ??= after;
    }
    editingArea(target).focus({ preventScroll: true });
    positionCaret(target);
    rememberCaret();
    update();
    return true;
  }
  function insertTextBlock(kind) {
    const shortcut = validSlashRange();
    if (shortcut) caret = shortcut;
    const range = recoverCaret();
    const area = editingArea(range.startContainer);
    const { anchor, replace, next, following } = blockPlacement(range, area);
    if (replace) range.selectNode(anchor);
    else if (next) { range.setStartBefore(next); range.collapse(true); }
    else { range.selectNodeContents(area); range.collapse(false); }
    if (shortcut) takeSlash();
    const { tag, markup } = textBlocks[kind];
    const trailing = !following || (kind === 'divider' && !following.matches?.('p,div:not([data-rich-text-columns])'));
    const before = new Set(area.children);
    // Native insertion keeps block creation in the browser's undo history.
    document.execCommand('insertHTML', false, markup + (trailing ? emptyParagraphMarkup : ''));
    const inserted = [...area.children].find(node => node.localName === tag && !before.has(node));
    if (!inserted) {
      status.textContent = '无法插入内容块，请调整光标位置后重试。';
      return;
    }
    const target = kind === 'divider' ? inserted.nextElementSibling : inserted.firstElementChild?.matches('p') ? inserted.firstElementChild : inserted;
    positionCaret(target ?? area, !target);
    rememberCaret();
    update();
  }
  function exitQuote(range) {
    const quote = enclosing(range?.startContainer, 'blockquote');
    const tail = quote?.lastElementChild;
    if (!range?.collapsed || !tail?.previousSibling || !tail.contains(range.startContainer) || !isEmptyParagraph(tail)) return false;
    const removal = document.createRange();
    removal.selectNode(tail);
    select(removal);
    if (!document.execCommand('delete')) return false;
    if (!isEmptyParagraph(quote.nextSibling)) {
      removal.setStartAfter(quote);
      removal.collapse(true);
      select(removal);
      document.execCommand('insertHTML', false, emptyParagraphMarkup);
    }
    positionCaret(quote.nextElementSibling ?? editingArea(quote), !quote.nextElementSibling);
    rememberCaret();
    update();
    return true;
  }
  function tableMarkup(rows, columns) {
    const table = document.createElement('table');
    const body = table.createTBody();
    for (let index = 0; index < rows; index++) {
      const row = body.insertRow();
      for (let column = 0; column < columns; column++) row.insertCell().append(document.createElement('br'));
    }
    return table;
  }
  function showInsertSubmenu(next) {
    for (const entry of insertSubmenus) {
      const open = entry === next;
      entry.options.hidden = !open;
      entry.toggle.setAttribute('aria-expanded', String(open));
    }
    positionSlash();
  }
  function previewTableSize(choice) {
    const row = Number(choice.dataset.tableRow), column = Number(choice.dataset.tableColumn);
    tableOptions.querySelector('output').textContent = tableDimensions(row, column);
    for (const option of tableGrid.children) {
      option.toggleAttribute('data-highlighted', Number(option.dataset.tableRow) <= row && Number(option.dataset.tableColumn) <= column);
    }
  }
  function validSlashRange() {
    return insideContent(slashRange) && slashRange.toString() === '/' ? slashRange.cloneRange() : null;
  }
  function hideSlashMenu() {
    if (!popover?.hasAttribute('data-rich-text-slash')) return;
    popover.removeAttribute('data-rich-text-slash');
    insertChoices[slashIndex]?.removeAttribute('data-slash-highlighted');
    popover.open = false;
  }
  function takeSlash() {
    const placement = validSlashRange();
    slashRange = undefined;
    hideSlashMenu();
    return placement;
  }
  function dismissSlash(restoreFocus = false) {
    const placement = takeSlash();
    if (restoreFocus && placement) {
      placement.collapse(false);
      caret = placement;
      recoverCaret();
    }
  }
  function positionSlash() {
    const cursor = validSlashRange();
    if (!cursor || !popover.hasAttribute('data-rich-text-slash')) return;
    cursor.collapse(false);
    const rect = cursor.getBoundingClientRect(), viewport = document.documentElement;
    const width = Math.min(244, viewport.clientWidth - 16);
    const below = viewport.clientHeight - rect.bottom - 12, above = rect.top - 12;
    const useAbove = below < Math.min(insertMenu.scrollHeight + 2, 360, viewport.clientHeight * .6) && above > below;
    const height = Math.max(0, Math.min(useAbove ? above : below, 360, viewport.clientHeight * .6));
    const left = Math.max(8, Math.min(rect.left, viewport.clientWidth - width - 8));
    const top = Math.max(8, useAbove ? rect.top - Math.min(height, insertMenu.scrollHeight + 2) - 4 : rect.bottom + 4);
    insertMenu.style.setProperty('--sd-slash-left', left + 'px');
    insertMenu.style.setProperty('--sd-slash-top', top + 'px');
    insertMenu.style.setProperty('--sd-slash-height', height + 'px');
  }
  function highlightSlashChoice(index) {
    insertChoices[slashIndex]?.removeAttribute('data-slash-highlighted');
    slashIndex = (index + insertChoices.length) % insertChoices.length;
    insertChoices[slashIndex].setAttribute('data-slash-highlighted', '');
  }
  function typedSlash(event) {
    if (suppressMentionInput || event.isComposing) return;
    if (slashRange) dismissSlash();
    if (event.inputType !== 'insertText' || event.data !== '/' || !canWrite() || !caret?.collapsed) return;
    const text = caret.startContainer;
    const paragraph = text.parentElement?.closest('p,div:not([data-rich-text-columns])');
    if (text.nodeType !== 3 || text.data[caret.startOffset - 1] !== '/' || paragraph?.parentNode !== content
      || paragraph.textContent.trim() !== '/' || paragraph.querySelector('a,img,hr,input,table,pre,blockquote,[data-rich-text-mention],[data-print-text-variable]')) return;
    if (activeInsert) hideInsert();
    mentions?.close();
    find.close(false);
    scriptMenu.open = false;
    slashRange = caret.cloneRange();
    slashRange.setStart(text, caret.startOffset - 1);
    popover.setAttribute('data-rich-text-slash', '');
    popover.open = true;
    showInsertSubmenu();
    highlightSlashChoice(0);
  }
  function startInsert(kind) {
    if (!canWrite()) return;
    rememberCaret();
    hideSlashMenu();
    popover.open = false;
    mentions?.close();
    if (kind === 'mention') {
      const shortcut = takeSlash();
      openMention(shortcut ?? recoverCaret(), shortcut ? 'shortcut' : 'menu');
      return;
    }
    if (Object.hasOwn(textBlocks, kind)) { insertTextBlock(kind); return; }
    if (kind === 'task') {
      const list = renderNode(document, { tag: 'ul', children: [{ tag: 'li', checked: false, children: [{ tag: 'br' }] }] }, true);
      placeBlock(list, list.firstElementChild);
      return;
    }
    if (enclosing(caret?.startContainer, codeTextSelector)) {
      status.textContent = '代码块只支持纯文本。';
      return;
    }
    if (kind !== 'link' && enclosing(caret?.startContainer, 'blockquote')) {
      status.textContent = '引用块只支持文本。';
      return;
    }
    const isImage = kind === 'image', isFile = kind === 'file';
    activeInsert = kind;
    get('[data-rich-text-url-label]').textContent = isImage ? '图片地址' : '链接地址';
    get('[data-rich-text-label-caption]').textContent = isImage ? '替代文字' : '显示文字';
    destination.value = '';
    label.value = isImage || slashRange ? '' : caret?.toString().slice(0, 256) || '';
    clearUpload();
    if (fileInput) fileInput.closest('[data-rich-text-image-file]').hidden = !isImage;
    if (localFileInput) localFileInput.closest('[data-rich-text-attachment-file]').hidden = !isFile;
    destination.closest('label').hidden = isFile;
    label.closest('label').hidden = isFile;
    insertApply.hidden = isFile;
    insertOptions.hidden = false;
    if (isFile) {
      localFileInput.focus();
      localFileInput.click();
    } else destination.focus();
  }
  function hideInsert() {
    clearUpload();
    activeInsert = undefined;
    insertOptions.hidden = true;
    status.textContent = '';
    dismissSlash(true);
    recoverCaret();
  }
  function insertDestination() {
    if (!activeInsert || activeInsert === 'file' || !canWrite()) return;
    const url = destination.value.trim(), name = label.value.trim();
    const entry = activeInsert === 'image' ? { tag: 'img', src: url, ...(name ? { alt: name } : {}) }
      : { tag: 'a', href: url, children: [name || url] };
    try {
      const safe = normalizeSmartRichText({ format, nodes: [entry] }).nodes[0];
      const shortcut = takeSlash();
      if (shortcut) caret = shortcut;
      hideInsert();
      placeInline(renderNode(document, safe, true), !!shortcut);
    } catch (error) { status.textContent = error.message; }
  }
  function clearUpload() {
    uploadRevision++;
    for (const input of [fileInput, localFileInput]) if (input) {
      input.value = '';
      input.disabled = false;
    }
    if (uploadStatus) uploadStatus.textContent = '';
  }
  async function insertUploadedAsset(input, mode, name, upload, richNode) {
    const file = input.files[0];
    if (!file || activeInsert !== mode) return;
    if (!canWrite()) {
      status.textContent = '当前没有编辑权限，' + name + '未插入。';
      input.value = '';
      return;
    }
    const savedRange = insideContent(caret) ? caret.cloneRange() : null;
    const revision = ++uploadRevision;
    const isCurrent = () => dialog.open && !disposed && uploadRevision === revision && activeInsert === mode;
    const check = () => {
      if (!isCurrent() || !canWrite()) throw Error('编辑权限或上传位置已改变，' + name + '未插入。');
    };
    input.disabled = true;
    uploadStatus.textContent = '正在上传' + name + '…';
    status.textContent = '';
    try {
      const uploaded = await upload(file, check);
      if (!isCurrent()) return;
      check();
      const entry = richNode(uploaded);
      const safe = normalizeSmartRichText({ format, nodes: [entry] }).nodes[0];
      const shortcut = takeSlash();
      if (shortcut || insideContent(savedRange)) caret = shortcut ?? savedRange;
      hideInsert();
      placeInline(renderNode(document, safe, true), !!shortcut);
    } catch (error) {
      if (isCurrent()) status.textContent = error.message || String(error);
    } finally {
      if (isCurrent()) clearUpload();
    }
  }
  function insertUploadedImage() {
    const file = fileInput.files[0];
    if (file && !/^image\/(?:png|jpeg|webp|gif)$/i.test(file.type)) {
      status.textContent = '请选择 PNG、JPEG、WebP 或 GIF 图片。';
      fileInput.value = '';
      return;
    }
    return insertUploadedAsset(fileInput, 'image', '图片', uploadImage, uploaded => {
      const alt = label.value.trim() || uploaded?.alt;
      return { tag: 'img', src: uploaded?.src, ...(alt ? { alt } : {}) };
    });
  }
  function insertUploadedFile() {
    return insertUploadedAsset(localFileInput, 'file', '附件', uploadAttachment, uploaded => {
      const file = normalizeSmartAttachments([uploaded])[0];
      const reference = splitSmartTableMediaReference(file.url);
      if (!(reference?.localAssetId || reference?.projectId) || reference.suffix) throw Error('附件地址无效');
      return { tag: 'a', href: file.url + '?download=1', children: [file.name] };
    });
  }

  function cleanup() {
    if (disposed) return;
    disposed = true;
    autosaver?.dispose();
    find.close(false);
    mentions?.destroy();
    clearUpload();
    document.removeEventListener('selectionchange', rememberCaret);
    document.defaultView.removeEventListener('resize', positionSlash);
    dialog.remove();
    onClose?.();
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
  }
  function close() {
    dialog.close();
    cleanup();
  }
  function setClosingWait(waiting) {
    applying = applyButton.disabled = waiting;
    continueSave.hidden = !waiting;
  }
  function applyAndClose() {
    if (applying || disposed) return;
    if (!editable) { close(); return; }
    if ((autosaver || printMode) && composing) {
      status.textContent = '请先完成输入法输入。';
      return;
    }
    if (activeInsert === 'file' && localFileInput.disabled || printMode && activeInsert === 'image' && fileInput?.disabled) {
      status.textContent = '文件正在上传，请等待完成或取消插入。';
      return;
    }
    try {
      const current = read();
      if (autosaver) {
        setClosingWait(true);
        continueSave.focus({ preventScroll: true });
        status.textContent = '';
        void autosaver.flush(current).then(saved => {
          if (saved && !disposed) close();
        }, () => {
          setClosingWait(false);
          recoverCaret();
        });
        return;
      }
      const changed = JSON.stringify(current) !== baseline;
      if (changed && !canWrite()) throw Error('当前没有编辑权限，富文本尚未保存。');
      applying = true;
      const result = changed ? onApply?.(current) : undefined;
      function complete(saved) {
        applying = false;
        applyButton.disabled = false;
        if (saved !== false) close();
        else {
          status.textContent = '富文本尚未保存，请重试。';
          discardButton.hidden = false;
        }
      }
      function failed(error) {
        applying = false;
        applyButton.disabled = false;
        status.textContent = error.message || String(error);
        discardButton.hidden = false;
      }
      if (result && typeof result.then === 'function') {
        applyButton.disabled = true;
        Promise.resolve(result).then(complete, failed);
      } else complete(result);
    } catch (error) {
      applying = false;
      status.textContent = error.message;
      discardButton.hidden = false;
    }
  }

  get('[data-rich-text-title]').textContent = title || '富文本';
  const initial = printMode
    ? normalizeSmartPrintTextLayout(isSmartPrintTextLayout(value) ? value : { format: SMART_PRINT_TEXT_FORMAT, nodes: [] })
    : normalizeSmartRichText(isSmartRichText(value) || typeof value === 'string' ? value : '');
  content.contentEditable = String(editable);
  if (editable) {
    content.setAttribute('role', 'textbox');
    content.setAttribute('aria-multiline', 'true');
    content.dataset.placeholder = printMode ? '输入文字或插入内容变量' : '输入正文，或在空白行输入“/”插入内容';
  }
  content.append(...initial.nodes.map(node => renderNode(document, node, editable)));
  if (editable && !content.childNodes.length) content.append(paragraph());
  if (printMode) printControls = bindPrintTextControls(dialog, content, printTemplate, { rememberCaret, recoverCaret, canWrite, update, status });
  if (printMode) {
    capturePrintHistory();
    content.addEventListener('compositionstart', () => { composing = true; });
    content.addEventListener('compositionend', () => {
      composing = false;
      update();
    });
  }
  const initialValue = read(), baseline = JSON.stringify(initialValue);
  if (automaticSave) {
    function showSaveState(state, error) {
      const labels = { saved: '已保存', queued: '待保存', saving: '保存中…', paused: '保存已暂停' };
      const failed = state === 'error';
      const message = failed ? '保存失败，' + (error?.message || error || '请重试') : labels[state];
      if (saveStatus.textContent !== message) saveStatus.textContent = message;
      saveStatus.classList.toggle('sd-error', failed);
      retrySave.hidden = discardButton.hidden = !failed;
      if (exportDraft) exportDraft.hidden = !failed;
    }
    autosaver = createRichTextAutosave({ initialValue, save: autosave, canSave: canChange, onState: showSaveState });
    showSaveState('saved');
    retrySave.addEventListener('click', () => {
      if (!applying) {
        recoverCaret();
        void autosaver.retry();
      }
    });
    continueSave.addEventListener('click', () => {
      if (!applying) return;
      autosaver.cancelFlush();
      setClosingWait(false);
      recoverCaret();
    });
    exportDraft?.addEventListener('click', async () => {
      try { await onExportDraft(); }
      catch (error) { status.textContent = error.message || String(error); }
    });
    content.addEventListener('compositionstart', () => {
      composing = true;
      autosaver.pause();
    });
    content.addEventListener('compositionend', () => {
      composing = false;
      update();
    });
  }
  paintOutline();
  updateCount(initialValue);
  function closeFromDismissal() {
    if (printMode) {
      if (!applying) close();
    } else applyAndClose();
  }
  get('[data-rich-text-close]').addEventListener('click', closeFromDismissal);
  applyButton?.addEventListener('click', applyAndClose);
  discardButton?.addEventListener('click', () => { if (!applying) close(); });
  outlineToggle.addEventListener('click', () => {
    const collapsed = outlineToggle.closest('.sd-rich-text-workspace').toggleAttribute('data-rich-text-outline-collapsed');
    outline.hidden = collapsed;
    outlineToggle.setAttribute('aria-expanded', String(!collapsed));
    outlineToggle.setAttribute('aria-label', collapsed ? '展开目录' : '收起目录');
    get('[data-rich-text-outline-arrow]').textContent = collapsed ? '»' : '«';
  });
  const zoomOut = get('[data-rich-text-zoom-out]'), zoomIn = get('[data-rich-text-zoom-in]');
  const zoomReset = get('[data-rich-text-zoom-reset]'), scroll = content.parentElement;
  let zoom = 100;
  function setZoom(next) {
    const minimum = 50, maximum = 200;
    const clamped = Math.max(minimum, Math.min(maximum, next));
    const top = scroll.scrollTop * clamped / zoom, left = scroll.scrollLeft * clamped / zoom;
    zoom = clamped;
    content.style.setProperty('--sd-rich-text-zoom', String(zoom / 100));
    scroll.scrollTo(left, top);
    zoomOut.disabled = zoom === minimum;
    zoomIn.disabled = zoom === maximum;
    zoomReset.textContent = `${zoom}%`;
    zoomReset.setAttribute('aria-label', `正文缩放 ${zoom}%，恢复原大小`);
  }
  zoomOut.addEventListener('click', () => setZoom(zoom - 10));
  zoomReset.addEventListener('click', () => setZoom(100));
  zoomIn.addEventListener('click', () => setZoom(zoom + 10));
  fullscreen.addEventListener('click', () => {
    const active = dialog.toggleAttribute('data-rich-text-maximized');
    const label = active ? '退出全屏' : '全屏';
    fullscreen.setAttribute('aria-label', label);
    fullscreen.title = label;
  });
  dialog.addEventListener('cancel', event => {
    if (event.target !== dialog) return;
    event.preventDefault();
    closeFromDismissal();
  });
  dialog.addEventListener('close', cleanup);
  dialog.addEventListener('pointerdown', event => { backdropPressed = event.target === dialog && outside(event); });
  dialog.addEventListener('click', event => { if (!printMode && backdropPressed && event.target === dialog && outside(event)) applyAndClose(); });
  function outside(event) {
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
  }
  dialog.addEventListener('keydown', event => {
    if (pasteDialog?.open) {
      if (event.key === 'Escape') {
        event.preventDefault();
        finishPaste('cancel');
      }
      return;
    }
    event.stopPropagation();
    if (event.isComposing) return;
    if (printMode && content.contains(event.target) && (event.ctrlKey || event.metaKey) && !event.altKey
      && ['y', 'z'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      command(event.key.toLowerCase() === 'y' || event.shiftKey ? 'redo' : 'undo');
      return;
    }
    if (event.key === 'Escape' && autosaver && applying) {
      event.preventDefault();
      continueSave.click();
      return;
    }
    const inTypedMention = mentionMode === 'typed' && content.contains(event.target);
    if (mentions?.keydown(event, inTypedMention)) return;
    if (inTypedMention && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Tab', 'Enter'].includes(event.key)) mentions.close();
    const slashMenu = popover?.hasAttribute('data-rich-text-slash');
    if (slashMenu && !insertSubmenus.some(entry => !entry.options.hidden)) {
      if (event.key === 'Escape') {
        event.preventDefault();
        dismissSlash(true);
        return;
      }
      if (!event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && ['ArrowUp', 'ArrowDown', 'Enter'].includes(event.key)) {
        event.preventDefault();
        if (event.key === 'Enter') insertChoices[slashIndex].click();
        else {
          highlightSlashChoice(slashIndex + (event.key === 'ArrowUp' ? -1 : 1));
          insertChoices[slashIndex].scrollIntoView({ block: 'nearest' });
        }
        return;
      }
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Tab'].includes(event.key)
        || event.shiftKey && ['Enter', 'ArrowUp', 'ArrowDown'].includes(event.key)) dismissSlash();
    }
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      if (slashMenu) dismissSlash();
      mentions?.close();
      find.open();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      const submenu = popover?.open && insertSubmenus.find(entry => !entry.options.hidden);
      if (find.isOpen() && event.target.closest('[data-rich-text-find-panel]')) find.close();
      else if (scriptMenu?.open) {
        scriptMenu.open = false;
        scriptMenu.querySelector('summary').focus();
      } else if (submenu) {
        showInsertSubmenu();
        submenu.toggle.focus();
      } else if (popover?.open) {
        popover.open = false;
        popover.querySelector('summary').focus();
      } else if (activeInsert) hideInsert();
      else if (find.isOpen()) find.close();
      else closeFromDismissal();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      applyAndClose();
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey
      && content.contains(event.target) && canWrite()) {
      const selection = document.getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      if (enclosing(range?.startContainer, codeTextSelector)) {
        event.preventDefault();
        command('insertLineBreak');
      } else if (exitQuote(range)) event.preventDefault();
    }
    if (activeInsert && activeInsert !== 'file' && event.key === 'Enter' && insertOptions.contains(event.target) && event.target.matches('input')) {
      event.preventDefault();
      insertDestination();
    }
  });
  if (editable) {
    pasteDialog.addEventListener('cancel', event => { event.preventDefault(); finishPaste('cancel'); });
    pasteDialog.addEventListener('click', event => {
      const mode = event.target.closest('[data-rich-text-paste-mode]')?.dataset.richTextPasteMode;
      if (mode) finishPaste(mode);
    });
    document.addEventListener('selectionchange', rememberCaret);
    document.defaultView.addEventListener('resize', positionSlash);
    dialog.addEventListener('scroll', event => { if (event.target !== insertMenu) positionSlash(); }, true);
    dialog.addEventListener('pointerdown', event => {
      if (popover.hasAttribute('data-rich-text-slash') && !popover.contains(event.target)) dismissSlash();
    });
    scriptMenu.addEventListener('toggle', () => { if (scriptMenu.open) popover.open = false; });
    dialog.addEventListener('click', event => {
      if (scriptMenu.open && !scriptMenu.contains(event.target)) scriptMenu.open = false;
      if (mentions?.isOpen() && !mentions.contains(event.target) && !event.target.closest('[data-rich-text-insert=mention]')) mentions.close();
    });
    get('.sd-rich-text-toolbar').addEventListener('pointerdown', event => {
      rememberCaret();
      if (event.target.closest('[data-rich-text-command], [data-rich-text-color-apply], .sd-rich-text-toolbar > [data-rich-text-insert]')) event.preventDefault();
    });
    for (const button of dialog.querySelectorAll('[data-rich-text-command]')) button.addEventListener('click', () => {
      if (scriptMenu.contains(button)) scriptMenu.open = false;
      command(button.dataset.richTextCommand);
    });
    for (const button of dialog.querySelectorAll('[data-rich-text-insert]:not([aria-expanded])')) button.addEventListener('click', () => startInsert(button.dataset.richTextInsert));
    popover.addEventListener('toggle', () => {
      if (!popover.open) {
        if (popover.hasAttribute('data-rich-text-slash')) dismissSlash();
        showInsertSubmenu();
      }
    });
    for (const submenu of insertSubmenus) {
      submenu.toggle.addEventListener('click', () => {
        if (!canWrite()) return;
        const opening = submenu.options.hidden;
        showInsertSubmenu(opening ? submenu : undefined);
        if (opening) submenu.options.querySelector('button').focus();
      });
    }
    tableGrid.addEventListener('focusin', event => {
      tableGrid.querySelector('[tabindex="0"]').tabIndex = -1;
      event.target.tabIndex = 0;
      previewTableSize(event.target);
    });
    tableGrid.addEventListener('pointerover', event => {
      const choice = event.target.closest('[data-table-row]');
      if (choice) previewTableSize(choice);
    });
    tableGrid.addEventListener('pointerleave', () => previewTableSize(tableGrid.querySelector('[tabindex="0"]')));
    tableGrid.addEventListener('keydown', event => {
      if (!Object.hasOwn(tableArrowOffsets, event.key)) return;
      event.preventDefault();
      const [rowOffset, columnOffset] = tableArrowOffsets[event.key];
      const row = Number(event.target.dataset.tableRow) + rowOffset;
      const column = Number(event.target.dataset.tableColumn) + columnOffset;
      tableGrid.querySelector(`[data-table-row="${row}"][data-table-column="${column}"]`)?.focus();
    });
    tableGrid.addEventListener('click', event => {
      const choice = event.target.closest('[data-table-row]');
      if (!choice || !canWrite()) return;
      const table = tableMarkup(Number(choice.dataset.tableRow), Number(choice.dataset.tableColumn));
      if (!placeBlock(table, table.rows[0].cells[0])) { choice.focus(); return; }
      showInsertSubmenu();
      popover.open = false;
    });
    columnsOptions.addEventListener('click', event => {
      const choice = event.target.closest('[data-rich-text-column-count]');
      if (!choice || !canWrite()) return;
      const columns = renderNode(document, { tag: 'div', layout: 'columns',
        children: Array.from({ length: Number(choice.dataset.richTextColumnCount) }, () => ({ tag: 'div' })),
      }, true);
      if (!placeBlock(columns, columns.firstElementChild.firstElementChild)) { choice.focus(); return; }
      showInsertSubmenu();
      popover.open = false;
    });
    emojiOptions.addEventListener('click', event => {
      const choice = event.target.closest('[data-rich-text-emoji]');
      if (!choice || !canWrite()) return;
      showInsertSubmenu();
      popover.open = false;
      insertText(choice.dataset.richTextEmoji, true);
    });
    formatSelect.addEventListener('change', () => command('formatBlock', formatSelect.value));
    fontSizeSelect.addEventListener('change', () => {
      if (printMode) {
        if (fontSizeSelect.value) applyPrintTextStyle('fontSize', fontSizeSelect.value + 'px');
        return;
      }
      const size = SMART_RICH_TEXT_FONT_SIZES.indexOf(Number(fontSizeSelect.value));
      if (size >= 0) command('fontSize', String(size + 1));
    });
    fontFamilySelect?.addEventListener('change', () => {
      if (fontFamilySelect.value) command('fontName', fontFamilySelect.value);
    });
    lineHeightSelect?.addEventListener('change', () => applyPrintTextStyle('lineHeight', lineHeightSelect.value));
    for (const [property, action] of [['color', 'foreColor'], ['background-color', 'hiliteColor']]) {
      const input = get(`[data-rich-text-${property}]`);
      const applyColor = () => command(action, input.value);
      input.addEventListener('change', applyColor);
      get(`[data-rich-text-color-apply=${property}]`).addEventListener('click', applyColor);
    }
    alignSelect.addEventListener('change', () => {
      if (SMART_RICH_TEXT_ALIGNMENTS.includes(alignSelect.value)) command(alignCommands[alignSelect.value]);
    });
    get('[data-rich-text-insert-cancel]').addEventListener('click', hideInsert);
    insertApply.addEventListener('click', insertDestination);
    fileInput?.addEventListener('change', insertUploadedImage);
    localFileInput?.addEventListener('change', insertUploadedFile);
    content.addEventListener('focusin', event => {
      const column = event.target;
      if (!column.matches('[data-rich-text-column]')) return;
      const selection = document.getSelection();
      if (column.contains(selection?.anchorNode)) rememberCaret();
      else positionCaret(column, true);
    });
    content.addEventListener('input', event => {
      event.stopPropagation();
      rememberCaret();
      update(event.isComposing);
      typedSlash(event);
      typedMention(event);
    });
    content.addEventListener('compositionend', typedMention);
    content.addEventListener('click', event => {
      const link = event.target.closest('a');
      if (link && !link.hasAttribute('download')) event.preventDefault();
    });
    content.addEventListener('paste', event => {
      event.preventDefault();
      event.stopPropagation();
      if (!canWrite()) return;
      rememberCaret();
      const text = event.clipboardData?.getData('text/plain');
      if (pasteDialog.open) return;
      let markup;
      if (!enclosing(caret?.startContainer, codeTextSelector)) {
        try { markup = markdownPasteMarkup(document, text); }
        catch { /* The existing plain-text path also accepts unsupported Markdown. */ }
      }
      if (!markup) { insertText(text); return; }
      mentions?.close();
      dismissSlash();
      pendingPaste = { text, markup, range: recoverCaret().cloneRange() };
      pasteDialog.showModal();
    });
    content.addEventListener('drop', event => {
      event.preventDefault();
      event.stopPropagation();
      const placement = document.caretRangeFromPoint?.(event.clientX, event.clientY);
      if (insideContent(placement)) caret = placement;
      insertText(event.dataTransfer?.getData('text/plain'));
    });
    content.addEventListener('beforeinput', event => {
      if (printMode && ['historyUndo', 'historyRedo'].includes(event.inputType)) {
        event.preventDefault();
        command(event.inputType === 'historyUndo' ? 'undo' : 'redo');
        return;
      }
      if (!canWrite() || ['insertFromPaste', 'insertFromDrop'].includes(event.inputType)
        || event.inputType.startsWith('format') && enclosing(document.getSelection()?.anchorNode, codeTextSelector)) event.preventDefault();
    });
  }
  host.append(dialog);
  dialog.showModal();
  if (editable) {
    content.focus();
    positionCaret(content, true);
  }
  return dialog;
}

// Reuse the advanced editor's safe node serializer in the compact cell editor.
// Do not round-trip pasted HTML or turn attachments and mentions into plain text.
export function editInlineRichText(cell, input, initial, {canEdit, onError}) {
  const document = cell.ownerDocument;
  const summary = cell.querySelector('[data-rich-text-summary]');
  const box = document.createElement('div');
  box.className = 'sd-rich-inline';
  box.innerHTML = `<div role="group" aria-label="文字格式"><button type="button" data-style="bold" aria-label="加粗" title="加粗"><b>B</b></button><button type="button" data-style="italic" aria-label="斜体" title="斜体"><i>I</i></button><button type="button" data-style="underline" aria-label="下划线" title="下划线"><u>U</u></button></div><div data-rich-inline-body data-write role="textbox" aria-multiline="true" contenteditable="true"></div>`;
  const body = box.lastElementChild;
  body.setAttribute('aria-label', cell.dataset.richTextTitle);
  let value = initial, composing = false;
  const paint = () => {
    const {nodes} = normalizeSmartRichText(value ?? '');
    body.replaceChildren(...nodes.map(node => renderNode(document, node, true)));
  };
  paint();
  const original = input.value;
  function stage() {
    if (composing || !input.isConnected || !canEdit()) return;
    try {
      const next = normalizeSmartRichText({format, nodes:extractNodes(body.childNodes)});
      value = isSmartRichTextEmpty(next) ? null : next;
      const raw = value === null ? '' : JSON.stringify(value);
      if (raw === input.value) return;
      input.value = raw;
      input.dispatchEvent(new Event('input', {bubbles:true}));
    } catch (error) {
      paint();
      onError?.(error);
    }
  }
  box.addEventListener('pointerdown', event => {
    if (event.target.closest('button')) event.preventDefault();
  });
  box.addEventListener('click', event => {
    event.stopPropagation();
    if (event.target.closest('a')) event.preventDefault();
    const button = event.target.closest('button[data-style]');
    if (!button || composing || !canEdit()) return;
    body.focus({preventScroll:true});
    document.execCommand(button.dataset.style);
    stage();
  });
  body.addEventListener('paste', event => {
    event.preventDefault();
    event.stopPropagation();
    if (!canEdit() || composing) return;
    const text = event.clipboardData?.getData('text/plain');
    if (!text) return;
    try {
      const html = markdownPasteMarkup(document, text);
      document.execCommand(html ? 'insertHTML' : 'insertText', false, html || text);
    } catch (error) { onError?.(error); }
  });
  body.addEventListener('drop', event => { event.preventDefault(); event.stopPropagation(); });
  body.addEventListener('beforeinput', event => { if (!canEdit()) event.preventDefault(); });
  body.addEventListener('compositionstart', () => { composing = true; });
  body.addEventListener('compositionend', () => { composing = false; stage(); });
  body.addEventListener('input', stage);
  box.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.isComposing || composing || event.key !== 'Escape' && !(event.key === 'Enter' && (event.ctrlKey || event.metaKey))) return;
    event.preventDefault();
    summary.focus({preventScroll:true});
  });
  box.addEventListener('focusout', event => {
    if (box.contains(event.relatedTarget)) return;
    box.remove();
    summary.textContent = plainSmartRichText(value).replace(/\s+/g, ' ').trim() || '待添加富文本内容';
    if (original !== input.value && input.isConnected && canEdit()) input.dispatchEvent(new Event('change', {bubbles:true}));
  });
  summary.after(box);
  body.focus({preventScroll:true});
  const selection = document.getSelection();
  selection.selectAllChildren(body);
  selection.collapseToEnd();
}
