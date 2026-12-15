const systemLabels = { currentDate: '当前日期', currentUser: '当前用户', detailOrdinal: '明细数据序号' };
const detailKinds = new Set(['detailField', 'detailOrdinal']);
const variableSelector = '[data-print-text-variable]';
const rowSelector = 'table > tr, table > :is(thead,tbody) > tr';

export const printTextControlsMarkup = `<aside class="sd-print-text-controls" aria-label="内容变量">
  <div class="sd-print-text-controls-header"><strong>内容变量</strong><button type="button" data-print-text-hide aria-label="关闭内容变量">×</button></div>
  <input type="search" data-print-text-search aria-label="搜索内容变量" placeholder="搜索内容变量" autocomplete="off">
  <div class="sd-print-text-binding">
    <label>明细行来源<select data-print-text-binding></select></label>
    <span data-print-text-help>在表格内选中要重复的行。</span>
    <button type="button" data-print-text-remove hidden>删除所选变量</button>
  </div>
  <div class="sd-print-text-variables" data-print-text-options></div>
</aside>`;

export function renderPrintTextVariable(document, { kind, fieldId, label }) {
  const token = document.createElement('span');
  token.className = 'sd-print-text-variable';
  token.contentEditable = 'false';
  token.dataset.printTextVariable = kind;
  if (fieldId !== undefined) token.dataset.fieldId = fieldId;
  if (label !== undefined) token.dataset.label = label;
  token.textContent = systemLabels[kind] ?? label;
  token.title = kind === 'removedField' ? '字段已失效，点击后可以替换或删除' : token.textContent;
  return token;
}

function extractPrintTextVariable(token) {
  if (!token.matches(variableSelector)) return undefined;
  const { printTextVariable: kind, fieldId, label } = token.dataset;
  return { tag: 'printVariable', kind, ...(fieldId === undefined ? {} : { fieldId }), ...(label === undefined ? {} : { label }) };
}

export function bindPrintTextControls(dialog, content, { fields = [] }, { rememberCaret, recoverCaret, canWrite, update, status }) {
  const { ownerDocument: document } = dialog;
  const sidebar = dialog.querySelector('.sd-print-text-controls');
  const search = sidebar.querySelector('[data-print-text-search]');
  const options = sidebar.querySelector('[data-print-text-options]');
  const binding = sidebar.querySelector('[data-print-text-binding]');
  const help = sidebar.querySelector('[data-print-text-help]');
  const removeButton = sidebar.querySelector('[data-print-text-remove]');
  const toggle = dialog.querySelector('[data-print-text-toggle]');
  const relations = new Map(fields.filter(field => Array.isArray(field.detailFields)).map(field => [field.id, field]));
  const expanded = new Map();
  let selectedRow, selectedToken;

  function button(name, value) {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = name;
    if (value) {
      const { kind, fieldId, label, source } = value;
      element.dataset.printTextOption = element.dataset.printVariableKind = kind;
      if (fieldId !== undefined) element.dataset.fieldId = element.dataset.printVariableField = fieldId;
      element.addEventListener('click', () => insert({ kind, fieldId, label }, source));
    }
    return element;
  }

  function optionGroup(label) {
    const group = document.createElement('section');
    const title = document.createElement('strong');
    title.textContent = label;
    group.append(title);
    return group;
  }

  function renderOptions() {
    const query = search.value.trim().toLocaleLowerCase();
    const matches = label => label.toLocaleLowerCase().includes(query);
    const basics = optionGroup('系统变量');
    for (const kind of ['currentDate', 'currentUser']) {
      if (matches(systemLabels[kind])) basics.append(button(systemLabels[kind], { kind }));
    }
    const columns = optionGroup('本表字段');
    for (const { id, label } of fields) {
      const detailFields = relations.get(id)?.detailFields;
      const showField = matches(label);
      const showOrdinal = !!detailFields && (showField || matches(systemLabels.detailOrdinal));
      const matchingChildren = detailFields?.filter(detail => matches(detail.label) || showField);
      if (!showField && !showOrdinal && !matchingChildren?.length) continue;
      const row = document.createElement('div');
      row.className = 'sd-print-text-field-option';
      if (showField || !detailFields) row.append(button(label, { kind: 'field', fieldId: id, label }));
      columns.append(row);
      if (!detailFields) continue;
      const isExpanded = expanded.get(id) ?? (!!query && !showField);
      const expand = button((showField ? '' : label + ' ') + (isExpanded ? '▾' : '›'));
      expand.dataset.printTextExpand = '';
      expand.dataset.printRepeatToggle = id;
      expand.ariaLabel = `展开或收起 ${label} 的关联字段`;
      expand.ariaExpanded = String(isExpanded);
      expand.addEventListener('click', () => {
        expanded.set(id, !isExpanded);
        renderOptions();
        if (document.activeElement === document.body) {
          [...options.querySelectorAll('[data-print-repeat-toggle]')].find(item => item.dataset.printRepeatToggle === id)?.focus({ preventScroll: true });
        }
      });
      row.append(expand);
      if (!isExpanded) continue;
      const children = document.createElement('div');
      children.className = 'sd-print-text-detail-options';
      const active = selectedRow?.dataset.printRepeatLink === id;
      if (showOrdinal) {
        const ordinal = button(systemLabels.detailOrdinal, { kind: 'detailOrdinal', source: id });
        ordinal.disabled = !active;
        children.append(ordinal);
      }
      for (const detail of matchingChildren) {
        const child = button(detail.label, { kind: 'detailField', fieldId: detail.id, label: detail.label, source: id });
        child.disabled = !active;
        children.append(child);
      }
      columns.append(children);
    }
    const visible = [basics, columns].filter(group => group.childElementCount > 1);
    options.replaceChildren(...visible);
    if (!visible.length) options.textContent = '无匹配变量';
  }

  function enclosing(node, selector) {
    const item = (node.nodeType === 1 ? node : node.parentElement)?.closest(selector);
    return item && content.contains(item) ? item : null;
  }

  function selectedVariable(range) {
    if (range.collapsed || range.startContainer !== range.endContainer || range.endOffset - range.startOffset !== 1) return null;
    const node = range.startContainer.childNodes[range.startOffset];
    return node?.nodeType === 1 && node.matches(variableSelector) ? node : null;
  }

  function rowFor(range) {
    const row = enclosing(range.startContainer, rowSelector);
    if (!row || row !== enclosing(range.endContainer, rowSelector)) return null;
    if (row.parentElement.closest('[data-print-repeat-link]')) return null;
    return row;
  }

  function sync(range) {
    const row = rowFor(range), token = selectedVariable(range);
    if (row === selectedRow && token === selectedToken) return;
    selectedToken?.removeAttribute('data-print-text-selected');
    selectedRow = row;
    selectedToken = token;
    selectedToken?.setAttribute('data-print-text-selected', '');
    removeButton.hidden = !token;
    binding.disabled = !relations.size || !row || !canWrite();
    binding.value = row?.dataset.printRepeatLink ?? '';
    help.textContent = token ? '选择变量可替换当前占位。' : row
      ? '选择关联字段后，可插入明细变量。' : '在表格内选中要重复的行。';
    renderOptions();
  }

  function insert(entry, source) {
    if (!canWrite()) return;
    const range = recoverCaret();
    const row = rowFor(range);
    const endpoints = [range.startContainer, range.endContainer];
    if (endpoints.some(node => enclosing(node, 'pre,code,a'))
      || enclosing(range.startContainer, 'td,th') !== enclosing(range.endContainer, 'td,th')) {
      status.textContent = '请在正文或同一个表格单元格内插入变量。';
      return;
    }
    if (source && row?.dataset.printRepeatLink !== source) {
      status.textContent = '请选中绑定到该关联字段的明细行。';
      return;
    }
    const token = renderPrintTextVariable(document, entry);
    if (source) token.dataset.printTextSource = source;
    range.deleteContents();
    range.insertNode(token);
    range.setStartAfter(token);
    range.collapse(true);
    rememberCaret();
    update();
  }

  function readVariable(token) {
    const node = extractPrintTextVariable(token);
    if (!node || !detailKinds.has(node.kind)) return node;
    const row = token.closest(rowSelector);
    const relation = row && relations.get(row.dataset.printRepeatLink);
    if (relation && (!token.dataset.printTextSource || token.dataset.printTextSource === relation.id)
      && (node.kind === 'detailOrdinal' || relation.detailFields.some(field => field.id === node.fieldId))) return node;
    return { tag: 'printVariable', kind: 'removedField', label: node.label ?? systemLabels.detailOrdinal };
  }

  function paintRow(row) {
    const relation = relations.get(row.dataset.printRepeatLink);
    if (relation) row.dataset.printTextRepeatLabel = relation.label;
    else delete row.dataset.printTextRepeatLabel;
    for (const token of row.querySelectorAll(variableSelector)) {
      if (token.closest('tr') !== row) continue;
      if (detailKinds.has(token.dataset.printTextVariable) && !token.dataset.printTextSource && row.dataset.printRepeatLink) {
        token.dataset.printTextSource = row.dataset.printRepeatLink;
      }
      token.toggleAttribute('data-print-text-detached', readVariable(token).kind === 'removedField');
    }
  }

  const option = (value, text) => {
    const item = document.createElement('option');
    item.value = value;
    item.textContent = text;
    return item;
  };
  binding.append(option('', '无需重复'), ...Array.from(relations.values(), ({ id, label }) => option(id, label)));
  binding.disabled = true;
  binding.addEventListener('change', () => {
    if (!canWrite() || !selectedRow?.isConnected) return;
    const row = selectedRow, value = binding.value;
    if (value && row.querySelector('[data-print-repeat-link]')) {
      binding.value = row.dataset.printRepeatLink ?? '';
      status.textContent = '含有其他明细行的表格行不能再次绑定。';
      return;
    }
    if (value) {
      row.dataset.printRepeatLink = value;
      expanded.set(value, true);
    } else delete row.dataset.printRepeatLink;
    paintRow(row);
    recoverCaret();
    update();
    renderOptions();
  });
  removeButton.addEventListener('click', () => {
    if (!canWrite() || !selectedToken?.isConnected) return;
    const range = recoverCaret();
    if (selectedVariable(range) !== selectedToken) return;
    range.deleteContents();
    rememberCaret();
    update();
  });
  search.addEventListener('input', renderOptions);
  sidebar.addEventListener('pointerdown', event => {
    rememberCaret();
    if (event.target.closest('button') && !event.target.closest('[data-print-text-expand],[data-print-text-hide]')) event.preventDefault();
  });
  function toggleSidebar(open) {
    sidebar.closest('.sd-rich-text-workspace').classList.toggle('sd-print-text-controls-open', open);
    toggle.ariaExpanded = String(open);
  }
  toggle.addEventListener('click', () => {
    const open = toggle.ariaExpanded !== 'true';
    toggleSidebar(open);
    if (open) search.focus();
  });
  sidebar.querySelector('[data-print-text-hide]').addEventListener('click', () => {
    toggleSidebar(false);
    toggle.focus();
  });
  content.addEventListener('click', event => {
    const token = event.target.closest(variableSelector);
    if (!token || !canWrite()) return;
    const range = document.createRange(), selection = document.getSelection();
    range.selectNode(token);
    selection.removeAllRanges();
    selection.addRange(range);
    toggleSidebar(true);
    rememberCaret();
  });
  function paintRows() {
    for (const row of content.querySelectorAll('[data-print-repeat-link], [data-print-text-repeat-label]')) paintRow(row);
  }
  paintRows();
  renderOptions();
  return { sync, readVariable, paintRows };
}
