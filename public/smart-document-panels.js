import { viewChoices } from './smart-document-ui.js';
import { SMART_FILTER_OPERATORS } from './core/smart-document.js';
import { SMART_KANBAN_GROUP_TYPES, smartKanbanGroupField } from './core/smart-document-query.js';
import { esc, fieldIcons, fieldOption, button } from './smart-document-render.js';
import { smartPersonFilterInputAttrs } from './smart-document-person-filter.js';
import { readSmartViewConditionOperand, smartFormulaDateOperandAttrs, smartViewFilterOperandMarkup, smartViewFilterOperators } from './smart-document-condition-input.js';
import { icon } from './icons.js';
import { openSmartMenu } from './smart-document-toolbar.js';
import { dragGridFieldLayout, fieldGroupingChoices, gridFieldGroupChoices, gridFieldGroupLayout, orderedSmartFields } from './smart-document-field-groups.js';
import { headerColorControl } from './smart-document-header-colors.js';

import { bindSmartFieldOrder, fieldRowSelector } from './smart-document-field-order.js';
export { bindSmartFieldOrder } from './smart-document-field-order.js';

const select = (name, items, value, attrs = '') => `<select name="${esc(name)}" ${attrs}>${Object.entries(items).map(([id, label]) => `<option value="${esc(id)}"${id === value ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
export function ruleRow(kind, table, rule = {}) {
  const sortOrigin = kind === 'sorts' ? ` data-sort-field="${esc(rule.fieldId)}" data-sort-option-order="${rule.optionOrder === true}"` : '';
  const fieldId = rule.fieldId || table.fields[0].id;
  const field = table.fields.find(item => item.id === fieldId), operator = rule.operator || 'eq';
  const renderInput = (value, operandAttrs = '') => {
    const inputAttrs = kind === 'filters' ? smartPersonFilterInputAttrs(table, fieldId, value) : `value="${esc(value)}"`;
    const dateAttrs = smartFormulaDateOperandAttrs(field, operator, value);
    return `<input name="value" ${dateAttrs} ${inputAttrs} ${operandAttrs} aria-label="条件值" placeholder="条件值；任一值用逗号分隔">`;
  };
  const operand = kind === 'filters' ? smartViewFilterOperandMarkup(field, operator, rule.value, renderInput)
    : kind === 'conditionalFormats' ? renderInput(rule.value) : '';
  const operators = kind === 'filters' ? smartViewFilterOperators(field) : SMART_FILTER_OPERATORS;
  const formatId = kind === 'conditionalFormats' && rule.id ? ` data-rule-id="${esc(rule.id)}"` : '';
  return `<div class="sd-rule" data-rule${sortOrigin}${formatId}>${select('fieldId', Object.fromEntries(table.fields.map(field => [field.id, field.title])), fieldId, 'data-rule-field')}${operand ? `${select('operator', operators, operator)}${operand}` : select('direction', { asc: '升序', desc: '降序' }, rule.direction || 'asc')}${kind === 'conditionalFormats' ? `<input type="color" name="color" value="${/^#[\da-f]{6}$/i.test(rule.color || '') ? rule.color : '#e4f3e8'}" aria-label="颜色">${select('target', { cell: '单元格', row: '整行' }, rule.target || 'cell')}` : ''}${button('remove-rule', '×', 'aria-label="移除条件"')}</div>`;
}
export function readRules(form, kind, table) {
  return [...form.querySelectorAll('[data-rule]')].map((row, index) => {
    const value = name => row.querySelector(`[name="${name}"]`)?.value;
    const fieldId = value('fieldId');
    const optionOrder = kind === 'sorts' && (row.dataset.sortField === fieldId
      ? row.dataset.sortOptionOrder === 'true' : table?.fields.some(field => field.id === fieldId && field.type === 'select'));
    const operator = value('operator');
    const field = table?.fields.find(item => item.id === fieldId);
    return { ...(kind === 'conditionalFormats' ? { id: row.dataset.ruleId || `format_${Date.now()}_${index}`, color: value('color'), target: value('target') } : {}), fieldId, ...(operator ? { operator, value: readSmartViewConditionOperand(row.querySelector('[name="value"]'), field, operator) } : { direction: value('direction') }), ...(optionOrder ? { optionOrder: true } : {}) };
  });
}

function fieldManagementMarkup(table, options, editable) {
  const fields = orderedSmartFields(table, options);
  const hidden = options.hiddenFieldIds ?? [];
  const rows = fields.map((field, index) => `<div class="sd-managed-field" data-managed-field="${esc(field.id)}">
    <button type="button" data-field-drag aria-label="移动字段 ${esc(field.title)}（使用上下方向键）" title="拖动调整顺序"${fields.length < 2 ? ' disabled' : ''}>⠿</button>
    <label><input type="checkbox" data-field-visible="${esc(field.id)}"${hidden.includes(field.id) ? '' : ' checked'}><span class="sd-field-icon">${fieldIcons[field.type]}</span><span data-field-name>${esc(field.title)}</span></label>
    ${button('field-up','↑',`data-field-id="${esc(field.id)}" aria-label="上移字段"${index ? '' : ' disabled'}`)}
    ${button('field-down','↓',`data-field-id="${esc(field.id)}" aria-label="下移字段"${index === fields.length - 1 ? ' disabled' : ''}`)}
    ${editable ? button('field-edit','编辑',`data-field-id="${esc(field.id)}"`) : ''}</div>`);
  return `<input type="search" data-field-search placeholder="搜索字段" aria-label="搜索字段"><div class="sd-field-list">${rows.join('')}</div>
    <span class="sd-field-order-status" data-field-order-status role="status"></span>${editable ? button('field-add','＋ 添加字段') : ''}`;
}

export function openGridFieldPopover(editor, anchor, { canChange, onChange, onFieldAction, onClose }) {
  const owner = editor.ownerDocument, win = owner.defaultView;
  const layer = owner.createElement('div');
  layer.className = 'sd-field-popover-layer';
  layer.innerHTML = `<section class="smart-field-popover" role="dialog" aria-label="字段管理">
    <label class="sd-field-popover-search">${icon('search', 16)}<input type="search" data-field-search placeholder="搜索字段" aria-label="搜索字段"></label>
    <div class="sd-field-list"></div><span class="sd-field-order-status" data-field-order-status role="status"></span>
    <div data-field-popover-actions></div></section>`;
  editor.append(layer);
  const node = layer.firstElementChild, list = node.querySelector('.sd-field-list');
  const actions = node.querySelector('[data-field-popover-actions]');
  const order = bindSmartFieldOrder(node, {
    canMove: canChange,
    onMove: () => onChange({ fieldOrder: [...list.children].map(row => row.dataset.managedField) }),
    moveLayout: (source, target, placement) => {
      if (!options.fieldGroups?.length) return undefined;
      const item = row => ({ groupId: row.dataset.managedFieldGroup, fieldId: row.dataset.managedField });
      const patch = dragGridFieldLayout(table, options, item(source), item(target), placement);
      if (patch) onChange(patch);
      return !!patch;
    },
  });
  const listeners = new win.AbortController(), { signal } = listeners;
  let dismissRowMenu, options, table, content;

  function position() {
    const frame = layer.getBoundingClientRect(), button = anchor.getBoundingClientRect();
    const leftEdge = Math.max(0, frame.left) + 4;
    const rightEdge = Math.min(owner.documentElement.clientWidth, frame.right) - 4;
    const top = button.bottom + 4;
    node.style.maxWidth = `${Math.max(0, rightEdge - leftEdge)}px`;
    node.style.maxHeight = `${Math.max(0, Math.min(owner.documentElement.clientHeight, frame.bottom) - top - 4)}px`;
    node.style.left = `${Math.max(leftEdge, Math.min(button.left, rightEdge - node.offsetWidth)) - frame.left}px`;
    node.style.top = `${top - frame.top}px`;
  }

  function update(nextAnchor, context) {
    anchor = nextAnchor;
    options = context.options;
    anchor.setAttribute('aria-expanded', 'true');
    table = context.table;
    const { editable } = context;
    const layout = gridFieldGroupLayout(table, options);
    const fields = new Map(table.fields.map(field => [field.id, field]));
    const hidden = new Set(options.hiddenFieldIds);
    const allHidden = ids => ids.every(id => hidden.has(id));
    const grip = name => `<button type="button" data-field-drag aria-label="移动 ${name}（使用上下方向键）" title="拖动调整顺序">${icon('grip', 15)}</button>`;
    const eye = (action, name, visible, attrs) => button(action, icon(visible ? 'eye' : 'eyeOff', 16), `${attrs} aria-label="显示 ${name}" aria-pressed="${visible}" title="${visible ? '隐藏' : '显示'}"`);
    const more = (action, name, attrs) => button(action, icon('more', 16), `${attrs} aria-label="${name}的操作" aria-haspopup="menu" aria-expanded="false"`);
    function fieldRow(field, group) {
      const id = esc(field.id), name = esc(field.title), visible = !hidden.has(field.id);
      const handle = field === table.fields[0]
        ? `<span data-primary-field title="主字段" role="img" aria-label="主字段">${icon('flag', 15)}</span>`
        : grip(`字段 ${name}`);
      const rowGroup = group ? ` data-field-group-id="${esc(group.id)}"${group.collapsed ? ' data-field-group-collapsed' : ''}` : '';
      return `<div class="sd-managed-field" data-managed-field="${id}"${rowGroup}>${handle}
        ${headerColorControl(field.title, `data-field-id="${id}"`, options.headerColors?.[field.id], editable)}
        <span class="sd-field-icon" aria-hidden="true">${fieldIcons[field.type]}</span><span data-field-name title="${name}">${name}</span>
        ${eye('field-visibility', `字段 ${name}`, visible, `data-field-visible="${id}"`)}
        ${editable ? more('field-row-menu', name, `data-field-id="${id}"`) : ''}</div>`;
    }
    const markup = layout.map(unit => {
      if (!unit.id) return fieldRow(fields.get(unit.fieldIds[0]));
      const id = esc(unit.id), name = esc(unit.title), attrs = `data-field-group-id="${id}"`;
      return `<div class="sd-managed-field sd-managed-field-group" data-managed-field-group="${id}">${grip(`编组 ${name}`)}
        ${headerColorControl(unit.title, attrs, unit.headerColor, editable)}
        ${button('field-group-toggle', icon(unit.collapsed ? 'chevron' : 'down', 14), `${attrs} aria-expanded="${!unit.collapsed}" aria-label="${unit.collapsed ? '展开编组' : '折叠编组'} ${name}"`)}
        <span class="sd-field-icon">${icon('group', 16)}</span><span data-field-name title="${name}">${name}</span>
        ${eye('field-group-visible', `编组 ${name}`, !allHidden(unit.fieldIds), attrs)}
        ${editable ? more('field-group-menu', name, attrs) : ''}</div>${unit.fieldIds.map(fieldId => fieldRow(fields.get(fieldId), unit)).join('')}`;
    }).join('');
    if (content !== markup) {
      content = markup;
      const focus = owner.activeElement, focusedRow = focus?.closest(fieldRowSelector);
      const focusSelector = focus?.matches('[data-field-drag]') ? '[data-field-drag]' : focus?.dataset.action ? `[data-action="${focus.dataset.action}"]` : null;
      const top = list.scrollTop;
      dismissRowMenu?.();
      order.cancel();
      list.innerHTML = markup;
      order.refresh();
      list.scrollTop = top;
      if (focusedRow && focusSelector) {
        const key = focusedRow.hasAttribute('data-managed-field') ? 'managedField' : 'managedFieldGroup';
        const replacement = [...list.children].find(row => row.dataset[key] === focusedRow.dataset[key]);
        const control = replacement?.hidden && replacement.dataset.fieldGroupId
          ? [...list.querySelectorAll('[data-action=field-group-toggle]')].find(toggle => toggle.dataset.fieldGroupId === replacement.dataset.fieldGroupId)
          : replacement?.querySelector(focusSelector);
        control?.focus({ preventScroll: true });
      }
    }
    actions.hidden = !editable;
    if (editable && !actions.firstElementChild) actions.innerHTML = button('field-add', `${icon('plus', 16)}<span>添加字段</span>`);
    position();
  }

  const resize = new win.ResizeObserver(position);
  resize.observe(editor);
  resize.observe(anchor.parentElement);
  function close(restoreFocus = false) {
    listeners.abort();
    resize.disconnect();
    order.destroy();
    dismissRowMenu?.();
    layer.remove();
    anchor.setAttribute('aria-expanded', 'false');
    onClose();
    if (restoreFocus) anchor.focus({ preventScroll: true });
  }
  function outside(event) {
    if (!layer.contains(event.target) && !anchor.contains(event.target)) close();
  }
  owner.addEventListener('pointerdown', outside, { capture: true, signal });
  owner.addEventListener('focusin', outside, { signal });
  owner.addEventListener('scroll', event => {
    if (event.target === owner || event.target.contains(anchor)) position();
  }, { capture: true, signal });
  win.addEventListener('resize', position, { signal });
  node.addEventListener('click', event => {
    const visibility = event.target.closest('[data-field-visible]');
    if (visibility) {
      event.stopPropagation();
      if (!canChange()) return;
      const hidden = new Set(options.hiddenFieldIds), id = visibility.dataset.fieldVisible;
      if (hidden.has(id)) hidden.delete(id); else hidden.add(id);
      onChange({ hiddenFieldIds: [...hidden] });
      return;
    }
    const menu = event.target.closest('[data-action=field-row-menu], [data-action=field-group-menu]');
    if (menu && canChange()) {
      event.stopPropagation();
      const open = menu.getAttribute('aria-expanded') === 'true';
      dismissRowMenu?.();
      if (open) return;
      const { fieldId, fieldGroupId } = menu.dataset;
      const choices = fieldGroupId ? gridFieldGroupChoices(options.fieldGroups.find(group => group.id === fieldGroupId), options) : [
        { value: 'field-edit', label: '编辑' }, { value: 'field-remove', label: '删除' },
        ...fieldGroupingChoices(options, fieldId === table.fields[0]?.id ? [] : [fieldId]),
      ];
      dismissRowMenu = openSmartMenu(layer, menu, menu.getAttribute('aria-label'), choices, action => onFieldAction(action, menu));
    }
  }, { signal });
  return { node: layer, update, close, focus: () => node.querySelector('[data-field-search]').focus({ preventScroll: true }) };
}

export function configurationPanel(kind, { table, view, options, editable }) {
  if (['filters', 'sorts', 'groups', 'conditionalFormats'].includes(kind)) {
    const names = { filters: '筛选', sorts: '排序', groups: '分组', conditionalFormats: '条件格式' };
    return { title: names[kind], body: `${!editable ? '<p class="sd-note">仅影响本次查看，不保存到文档。</p>' : ''}${kind === 'filters' ? `<label class="sd-inline-label">条件关系 ${select('filterMode', { and: '满足全部条件', or: '满足任一条件' }, options.filterMode || 'and')}</label>` : ''}${kind === 'sorts' ? `<label class="sd-check"><input type="checkbox" name="autoSort"${options.autoSort !== false ? ' checked' : ''}>自动排序</label>` : ''}<div data-rule-list>${(options[kind] || []).map(rule => ruleRow(kind, table, rule)).join('')}</div>${button('add-rule', '＋ 添加条件', 'data-add-rule')}${kind === 'groups' ? `<div class="sd-button-row">${button('collapse-all', '折叠全部')}${button('expand-all', '展开全部')}</div>` : ''}`, submit: '应用' };
  }
  if (kind === 'rowHeight') return { title: '行高', body: `<div class="sd-radio-list">${Object.entries({ compact: '紧凑 · 32px', standard: '标准 · 44px', comfortable: '宽松 · 64px', extra: '超高 · 96px' }).map(([id, title]) => `<label><input type="radio" name="rowHeight" value="${id}"${(options.rowHeight || 'standard') === id ? ' checked' : ''}>${title}</label>`).join('')}</div>`, submit: '应用' };
  if (kind === 'fields') return { title: ['kanban','gallery'].includes(view.type) ? '卡片管理' : '字段管理', body: fieldManagementMarkup(table, options, editable), submit: '应用' };
  if (kind === 'settings') {
    const fields = table.fields, dates = fields.filter(field => field.type === 'date');
    const mapped = (name, label, items, fallback) => `<label>${label}<select name="${name}"><option value="">未指定</option>${items.map(field => fieldOption(field, options[name] || fallback || '')).join('')}</select></label>`;
    const group = view.type === 'kanban' ? mapped('groupFieldId', '分组字段',
      fields.filter(field => SMART_KANBAN_GROUP_TYPES.includes(field.type)), smartKanbanGroupField(fields)?.id) : '';
    const timeline = ['calendar', 'gantt'].includes(view.type)
      ? `<label>时间轴颜色<input name="timelineColor" pattern="#[0-9a-fA-F]{6}" maxlength="7" placeholder="#RRGGBB" value="${esc(options.timelineColor)}"></label>${view.type === 'gantt' ? `<label class="sd-check"><input type="checkbox" name="shadeWeekends"${options.shadeWeekends === true ? ' checked' : ''}>标出周末</label>` : `<label>显示方式${select('calendarLayout', { '': '按日显示', weekBars: '按周显示跨天条' }, options.calendarLayout ?? '')}</label>`}`
      : '';
    return { title: '视图设置', body: `${editable ? `<label>视图名称<input name="title" value="${esc(view.title)}" required maxlength="100"></label>` : '<p class="sd-note">仅影响本次查看。</p>'}${mapped('titleFieldId','标题字段',fields,fields[0]?.id)}${group}${view.type === 'calendar' ? mapped('dateFieldId','开始日期',dates,dates[0]?.id) : ''}${['calendar','gantt'].includes(view.type) ? `${view.type === 'gantt' ? mapped('startFieldId','开始日期',dates,dates[0]?.id) : ''}${mapped('endFieldId','结束日期',dates,dates[1]?.id)}` : ''}${timeline}${['kanban','gallery'].includes(view.type) ? `${mapped('coverFieldId','封面字段',fields.filter(field => ['text','url','attachment'].includes(field.type)))}<label class="sd-check"><input type="checkbox" name="showFieldNames"${options.showFieldNames !== false ? ' checked' : ''}>显示字段名称</label>` : ''}`, submit: '应用' };
  }
  return null;
}
export { fieldPanel } from './smart-document-field-settings.js';
export function objectPanel(kind, object) {
  const newView = kind === 'view' && !object;
  return { title: `${object ? '重命名' : '新建'}${kind === 'table' ? '数据表' : '视图'}`,
    body: newView ? `<input name="type" type="hidden" value="grid">${viewChoices()}`
      : `<label>名称<input name="title" value="${esc(object?.title || '')}" required maxlength="100" autofocus></label>${kind === 'table' ? `<label>说明<textarea name="description" rows="3">${esc(object?.description || '')}</textarea></label>` : ''}`,
    submit: '确定' };
}

