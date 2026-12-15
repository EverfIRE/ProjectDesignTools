import { canMatchRecordLinkFields, coerceSmartValue, recordLinkTableId, SMART_DOCUMENT_LIMITS, SMART_LOOKUP_AGGREGATIONS, SMART_LOOKUP_MAX_RULES } from './core/smart-document.js';
import { SMART_LOOKUP_OPERATORS, SMART_RECORD_LINK_FILTER_OPERATORS, SMART_STATISTIC_OPERATORS, SMART_STATISTIC_RULE_LIMIT, SMART_STATISTIC_DATE_OPERATORS,
  canContainLookupText, canUseLookupLiteral, isLookupBlankOperator, isNumericLookupOperator, isNumericLookupSource, isTextLookupOperator,
  normalizeLookupLiteral, recordLinkLiteralField, statisticLookupLiteralField, supportsLookupSpecifiedValues, supportsStatisticDateComparison } from './core/smart-document-lookup.js';
import { controlValue, esc, fieldIcons, fieldOption, inputMarkup } from './smart-document-render.js';
import { openSmartButtonSpecifiedValues, readSmartButtonSpecifiedValues, smartButtonSpecifiedValuesMarkup } from './smart-document-button-text-values.js';
import { bindRecordLinkDisplaySettings, readRecordLinkDisplaySettings, recordLinkDisplaySettingsMarkup } from './smart-document-record-link-display-settings.js';
import { smartFieldSourceDeleted, smartFieldSourceDeletedMessage } from './smart-document-editor-state.js';

const namedFields = fields => fields.map(field => ({ ...field, title: `${fieldIcons[field.type] || ''} ${field.title}`.trim() }));
const options = (fields, selected, placeholder) => `<option value="">${placeholder}</option>${namedFields(fields).map(field => fieldOption(field, selected)).join('')}`;
const createRelationSource = 'create-relation';
const sourcesByForm = new WeakMap();
const unavailableRelation = '关联来源文件或数据表不可用';
const initialLookupRule = { placeholder: true };
const conditionField = field => field.type !== 'recordLink' && field.type !== 'button';
const statisticNumberLabels = { eq:'=', ne:'≠', gt:'>', gte:'≥', lt:'<', lte:'≤' };
export const RECORD_LINK_FILTER_SCOPE = '@conditions';

export function recordLinkScopeOptionsMarkup(table, selected = '', allRecordsTitle = '全部数据') {
  const scopes = [{ id: '', title: allRecordsTitle }];
  if (table) scopes.push({ id: RECORD_LINK_FILTER_SCOPE, title: '指定记录 - 符合条件的记录' });
  const views = table?.views ?? [];
  return scopes.map(item => fieldOption(item, selected)).join('')
    + (views.length ? `<optgroup label="指定视图">${views.map(item => fieldOption(item, selected)).join('')}</optgroup>` : '');
}

function sourceData(key, tables, current, excludedId, listRelationSources) {
  const [kind, id] = String(key).split(':');
  const link = kind === 'relation' ? current?.fields.find(field => field.type === 'recordLink' && field.id === id && id !== excludedId && !smartFieldSourceDeleted(field)) : null;
  const resourceId = link?.recordLinkSettings?.sourceResourceId;
  const tableId = link ? recordLinkTableId(link, current.id) : kind === 'table' ? id : undefined;
  const sourceTables = resourceId ? listRelationSources?.()?.find(item => item.id === resourceId)?.document?.tables ?? [] : tables;
  const table = sourceTables.find(item => item.id === tableId);
  return {
    kind, available: !!table,
    unavailableExternal: !!resourceId && !table,
    sourceRecords: table?.records ?? [],
    sourceFields: table?.fields.filter(field => resourceId || table.id !== current?.id || field.id !== excludedId) ?? [],
    currentFields: current?.fields.filter(field => field.id !== excludedId) ?? [],
  };
}

function literalMarkup(field, operator, value) {
  const attrs = 'data-lookup-literal';
  if (isTextLookupOperator(operator) || ['richText', 'cascade', 'barcode', 'url'].includes(field.type)) {
    return `<input ${attrs} type="text" aria-label="指定值" maxlength="${SMART_DOCUMENT_LIMITS.text}" value="${esc(value)}">`;
  }
  if (field.type === 'checkbox') {
    return `<select ${attrs} aria-label="指定值"><option value="">选择值</option>
      ${fieldOption({ id: 'true', title: '已勾选' }, String(value))}${fieldOption({ id: 'false', title: '未勾选' }, String(value))}
    </select>`;
  }
  return inputMarkup({ ...field, title: '指定值' }, value, attrs);
}

function literalFieldFor(field, operator, recordLink) {
  const candidate = recordLink ? recordLinkLiteralField(field, operator) : field;
  return canUseLookupLiteral(candidate, operator) ? candidate : null;
}

function defaultTableLookupRule({ sourceFields, currentFields }) {
  const fields = currentFields.filter(conditionField);
  const first = sourceFields.find(field => conditionField(field)
    && (canUseLookupLiteral(field, 'eq') || fields.some(candidate => canMatchRecordLinkFields(candidate, field))));
  return { ...initialLookupRule, targetFieldId: first?.id };
}

function ruleMarkup(rule, sourceFields, currentFields, statistic, recordLink = false) {
  const target = sourceFields.find(field => field.id === rule.targetFieldId);
  const supported = statistic ? SMART_STATISTIC_OPERATORS : recordLink ? SMART_RECORD_LINK_FILTER_OPERATORS : SMART_LOOKUP_OPERATORS;
  const lookup = !statistic && !recordLink;
  const textTarget = canContainLookupText(target);
  const dateComparison = operator => statistic && supportsStatisticDateComparison(target, operator);
  const operators = Object.entries(supported).filter(([id]) => id === 'eq'
    || id === 'in' && supportsLookupSpecifiedValues(target, statistic)
    || (id === 'ne' || isLookupBlankOperator(id)) && target && (!lookup || textTarget)
    || isTextLookupOperator(id) && (textTarget || recordLink && !!literalFieldFor(target, id, true))
    || isNumericLookupOperator(id) && isNumericLookupSource(target) || dateComparison(id));
  const operator = operators.some(([id]) => id === rule.operator) ? rule.operator : 'eq';
  const operandFree = isLookupBlankOperator(operator);
  const range = operator === 'between';
  const specified = operator === 'in';
  const literalField = dateComparison(operator) ? statisticLookupLiteralField(target, operator) : literalFieldFor(target, operator, recordLink);
  const canUseLiteral = !!literalField;
  const fieldOperandUnavailable = range || isTextLookupOperator(operator) && !textTarget;
  const isLiteral = fieldOperandUnavailable || canUseLiteral && (rule.mode === 'literal' || Object.hasOwn(rule, 'value') && rule.mode !== 'field');
  const canSwitchOperand = !recordLink && canUseLiteral && !fieldOperandUnavailable && !specified && !operandFree;
  const currentOptions = currentFields.filter(field => conditionField(field) && (!target || (isTextLookupOperator(operator) ? canContainLookupText(field)
    : dateComparison(operator) ? supportsStatisticDateComparison(field, operator)
      : isNumericLookupOperator(operator) ? isNumericLookupSource(field) : canMatchRecordLinkFields(field, target))));
  const bounds = Array.isArray(rule.value) ? rule.value : [];
  const literal = specified ? smartButtonSpecifiedValuesMarkup(target, bounds)
    : range ? `<input data-lookup-range type="text" inputmode="decimal" aria-label="范围起点" placeholder="起点" value="${esc(bounds[0])}">
    <input data-lookup-range type="text" inputmode="decimal" aria-label="范围终点" placeholder="终点" value="${esc(bounds[1])}">`
    : isLiteral ? literalMarkup(literalField, operator, Array.isArray(rule.value) ? '' : rule.value) : '';
  return `<div class="sd-link-match-rule" data-lookup-rule${rule.placeholder ? ' data-lookup-placeholder' : ''}${operandFree ? ' data-lookup-operand-free' : ''}${specified ? ' data-lookup-specified' : ''}>
    <select data-lookup-target-key aria-label="来源数据表的查找字段">${options(sourceFields.filter(conditionField), target?.id, '选择来源字段')}</select>
    <select data-lookup-operator aria-label="${statistic ? '统计条件' : '查找条件'}">${operators.map(([id, title]) =>
      fieldOption({ id, title: dateComparison(id) ? SMART_STATISTIC_DATE_OPERATORS[id]
        : statistic && isNumericLookupSource(target) ? statisticNumberLabels[id] ?? title : title }, operator)).join('')}</select>
    ${operandFree ? '' : `${recordLink && !specified ? `<select data-lookup-operand aria-label="匹配对象">
      <option value="field"${fieldOperandUnavailable ? ' disabled' : ''}>当前表字段</option><option value="literal"${isLiteral ? ' selected' : ''}${canUseLiteral ? '' : ' disabled'}>指定值</option>
    </select>` : ''}
    <div data-lookup-right>${specified || isLiteral ? literal
      : `<select data-lookup-current-key aria-label="当前数据表的查找字段">${options(currentOptions, rule.currentFieldId, lookup ? '当前表的字段' : '选择当前字段')}</select>`}
      ${canSwitchOperand ? `<button type="button" data-lookup-operand-toggle data-write>${isLiteral ? '用当前表字段' : '用固定值'}</button>` : ''}
    </div>`}
    <button type="button" data-lookup-rule-remove aria-label="移除查找条件">×</button>
  </div>`;
}

export function recordLinkFilterMarkup(filter, sourceFields = [], currentFields = []) {
  return `<div data-record-link-filter${filter ? '' : ' hidden'}><fieldset class="sd-field-validation sd-lookup-conditions sd-record-link-filter">
    <legend>设置筛选条件</legend>
    <label class="sd-record-link-filter-mode">满足<select data-record-link-filter-mode aria-label="条件组合">
      <option value="all">所有条件</option><option value="any"${filter?.mode === 'any' ? ' selected' : ''}>任一条件</option>
    </select></label>
    <div class="sd-link-match-rules" data-lookup-rules>${(filter?.rules ?? []).map(rule => ruleMarkup(rule, sourceFields, currentFields, false, true)).join('')}</div>
    <button type="button" data-lookup-rule-add>＋ 添加条件</button>
  </fieldset></div>`;
}

export function lookupSettingsMarkup(field, tables, tableId, listRelationSources) {
  const current = tables.find(table => table.id === tableId);
  const saved = field?.lookupSettings;
  const sourceDeleted = saved?.sourceDeleted === true;
  const statistic = field?.type === 'statistic';
  const legacyAggregation = field?.type === 'lookup' && saved && saved.aggregation !== 'Origin';
  const key = saved && !sourceDeleted ? saved.source === 'relation' ? `relation:${saved.linkFieldId}` : `table:${saved.tableId}` : '';
  const { sourceFields, currentFields, available, unavailableExternal } = sourceData(key, tables, current, field?.id, listRelationSources);
  const sources = namedFields((current?.fields ?? []).filter(item => item.type === 'recordLink' && item.id !== field?.id && !smartFieldSourceDeleted(item)));
  return `<div data-lookup-settings data-lookup-table-id="${esc(tableId)}" data-lookup-field-id="${esc(field?.id)}"${statistic && saved?.aggregation === 'Origin' ? ' data-lookup-legacy-origin' : ''}${legacyAggregation ? ' data-lookup-legacy-aggregation' : ''} hidden>
    <div class="sd-setting-label"><span data-lookup-label>${statistic ? '需要统计的字段' : '需要引用的字段'}</span><div class="sd-choice-default">
      <select name="lookupSource" aria-label="引用来源">
        <option value="">选择引用来源</option>
        ${sources.length ? `<optgroup data-lookup-related-sources label="从关联字段引用">${sources.map(item => fieldOption({ ...item, id: `relation:${item.id}` }, key)).join('')}</optgroup>` : ''}
        <optgroup data-lookup-table-sources label="从数据表引用">${tables.map(table => fieldOption({ id: `table:${table.id}`, title: table.title }, key)).join('')}</optgroup>
      </select>
      <select name="lookupTargetField" aria-label="需要引用的字段"${available ? '' : ' disabled'}>${options(sourceFields, saved?.targetFieldId, unavailableExternal ? unavailableRelation : '选择字段')}</select>
    </div>${sourceDeleted ? `<small class="sd-error" data-source-deleted-alert>${smartFieldSourceDeletedMessage}，请选择新的来源和字段。</small>` : ''}</div>
    <section class="sd-lookup-create-panel" data-lookup-create-panel role="group" aria-label="创建关联字段" hidden></section>
    <fieldset class="sd-field-validation sd-lookup-conditions" data-lookup-conditions${available ? '' : ' hidden'}><legend>查找条件</legend>
      <div class="sd-link-match-rules" data-lookup-rules>${(saved?.rules ?? (saved?.source === 'match' ? [{}] : [])).map(rule => ruleMarkup(rule, sourceFields, currentFields, statistic)).join('')}</div>
      <button type="button" data-lookup-rule-add>＋ 添加条件</button>
    </fieldset>
    <label class="sd-setting-label"${statistic || legacyAggregation ? '' : ' hidden'}><span data-lookup-aggregation-label>${statistic ? '统计方式' : '引用字段的显示方式'}</span><select name="lookupAggregation">${Object.entries(SMART_LOOKUP_AGGREGATIONS).map(([id, title]) => fieldOption({ id, title }, saved?.aggregation ?? (statistic ? 'Sum' : 'Origin'))).join('')}</select></label>
  </div>`;
}

function bindLookupCreation(form, tables, currentId, createLink, accept) {
  const owner = form.ownerDocument;
  const panel = form.querySelector('[data-lookup-create-panel]');
  const { lookupSource, type } = form.elements;
  const createOption = owner.createElement('option');
  createOption.value = createRelationSource;
  createOption.textContent = '＋ 创建一个关联字段';
  const allowed = () => type.value === 'lookup' && typeof createLink === 'function';
  let innerEvents;

  function close(restoreFocus = true) {
    innerEvents?.abort();
    innerEvents = undefined;
    panel.hidden = true;
    panel.replaceChildren();
    form.removeAttribute('data-lookup-create-open');
    form.removeAttribute('data-lookup-create-dirty');
    if (restoreFocus) {
      const target = lookupSource.disabled ? form.querySelector('[data-action=panel-cancel]') : lookupSource;
      target?.focus();
    }
  }

  function open() {
    if (!allowed() || lookupSource.disabled || !form.isConnected || !panel.hidden) return;
    panel.innerHTML = `<h4>创建关联字段</h4>
      <label class="sd-setting-label">字段名称<input type="text" data-lookup-create-title maxlength="${SMART_DOCUMENT_LIMITS.title}" placeholder="请输入字段名称" autocomplete="off"></label>
      <label class="sd-setting-label">关联类型<select data-lookup-create-mode><option value="single">单向关联</option><option value="bidirectional">双向关联</option></select></label>
      <div class="sd-lookup-create-source">
        <label class="sd-setting-label">来源数据表<select data-lookup-create-table><option value="" disabled>请选择数据表</option>${tables.map(table => fieldOption(table)).join('')}</select></label>
        <label class="sd-setting-label">可关联的记录范围<select data-lookup-create-view></select></label>
      </div>
      ${recordLinkFilterMarkup()}
      ${recordLinkDisplaySettingsMarkup()}
      <label class="sd-check"><input type="checkbox" data-lookup-create-multiple checked>允许关联多条记录</label>
      <p class="sd-error" role="alert" data-lookup-create-error hidden></p>
      <div class="sd-lookup-create-actions"><button type="button" data-lookup-create-cancel>取消</button><button type="button" class="sd-primary" data-lookup-create-confirm>确定</button></div>`;
    const control = name => panel.querySelector(`[data-lookup-create-${name}]`);
    const title = control('title'), mode = control('mode'), table = control('table'), view = control('view');
    const multiple = control('multiple'), error = control('error'), confirm = control('confirm');
    let preferredMode = 'bidirectional';
    let previousTableId;
    const targetTable = () => tables.find(item => item.id === table.value);
    const currentTable = () => tables.find(item => item.id === currentId);
    const filter = bindRecordLinkFilter(panel, targetTable, currentTable, view, trackDraft);
    const display = bindRecordLinkDisplaySettings(panel, targetTable, trackDraft);

    function showError(message, target) {
      error.textContent = message;
      error.hidden = !message;
      target?.focus();
    }
    function trackDraft() {
      form.setAttribute('data-lookup-create-dirty', '');
      showError('');
    }
    function refreshSource() {
      if (previousTableId === table.value) return;
      previousTableId = table.value;
      const target = targetTable();
      const sameTable = target?.id === currentId;
      mode.value = sameTable ? 'single' : preferredMode;
      mode.disabled = !target || sameTable;
      view.innerHTML = target ? recordLinkScopeOptionsMarkup(target) : '<option value="">请选择视图</option>';
      view.disabled = !target;
      filter.reset();
      filter.refresh(false);
      display.reset();
    }
    function update(event) {
      event.stopPropagation();
      trackDraft();
      if (event.target === table) refreshSource();
      if (event.target === mode) preferredMode = mode.value;
      if (event.target === view) filter.refresh(view.value === RECORD_LINK_FILTER_SCOPE);
    }

    table.value = tables.length === 1 ? currentId : '';
    refreshSource();
    panel.hidden = false;
    form.setAttribute('data-lookup-create-open', '');
    title.focus();
    innerEvents = new owner.defaultView.AbortController();
    innerEvents.signal.addEventListener('abort', display.dispose, { once: true });
    panel.addEventListener('input', update, { signal: innerEvents.signal });
    panel.addEventListener('change', update, { signal: innerEvents.signal });
    control('cancel').addEventListener('click', () => close());
    confirm.addEventListener('click', () => {
      if (panel.hidden || confirm.disabled || lookupSource.disabled || !allowed() || !form.isConnected) return;
      const name = title.value.trim();
      if (!name) { showError('请输入字段名称', title); return; }
      if (!table.value) { showError('请选择来源数据表', table); return; }
      let field;
      try {
        const conditions = view.value === RECORD_LINK_FILTER_SCOPE ? readRecordLinkFilter(panel, targetTable()) : undefined;
        const displayFieldIds = readRecordLinkDisplaySettings(panel);
        field = createLink({ title: name, tableId: table.value, viewId: conditions ? '' : view.value, multiple: multiple.checked,
          bidirectional: mode.value === 'bidirectional', ...(conditions ? { filter: conditions } : {}), displayFieldIds });
      } catch (cause) {
        showError(cause.message || String(cause));
        return;
      }
      close(false);
      accept(field);
    });
    title.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      confirm.click();
    });
  }

  form.addEventListener('keydown', event => {
    if (panel.hidden || event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  function updateMode() {
    if (allowed()) {
      if (!createOption.isConnected) lookupSource.options[0].after(createOption);
    } else {
      createOption.remove();
      if (!panel.hidden) close(false);
    }
  }
  return { open, updateMode };
}

function draftRule(row) {
  const literal = row.querySelector('[data-lookup-literal]');
  const specified = row.querySelector('[data-button-specified-values]');
  const bounds = [...row.querySelectorAll('[data-lookup-range]')].map(controlValue);
  return {
    targetFieldId: row.querySelector('[data-lookup-target-key]').value,
    operator: row.querySelector('[data-lookup-operator]').value,
    mode: row.querySelector('[data-lookup-operand]')?.value ?? (literal || bounds.length ? 'literal' : 'field'),
    currentFieldId: row.querySelector('[data-lookup-current-key]')?.value,
    ...(row.hasAttribute('data-lookup-placeholder') ? initialLookupRule : {}),
    ...(specified ? { value: readSmartButtonSpecifiedValues(specified) ?? [] }
      : bounds.length ? { value: bounds } : literal ? { value: controlValue(literal) } : {}),
  };
}

function bindLookupRuleControls(conditions, source, { statistic = () => false, recordLink = false, minimum, maximum, active, changed }) {
  const rules = conditions.querySelector('[data-lookup-rules]');
  const add = conditions.querySelector('[data-lookup-rule-add]');
  function refresh() {
    add.disabled = rules.children.length >= maximum();
    for (const remove of rules.querySelectorAll('[data-lookup-rule-remove]')) remove.hidden = rules.children.length <= minimum();
  }
  function markup(draft) {
    const { sourceFields, currentFields } = source();
    return ruleMarkup(draft, sourceFields, currentFields, statistic(), recordLink);
  }
  function replaceRule(row, draft, focusSelector) {
    const index = [...rules.children].indexOf(row);
    row.outerHTML = markup(draft);
    refresh();
    if (focusSelector) rules.children[index].querySelector(focusSelector)?.focus();
    changed();
  }
  function updateRule(event) {
    const row = event.target.closest('[data-lookup-rule]');
    const selector = ['[data-lookup-target-key]', '[data-lookup-operator]', '[data-lookup-operand]']
      .find(candidate => event.target.matches(candidate));
    if (!row || !selector || event.target.disabled || !active()) return;
    const draft = draftRule(row);
    const wasSpecified = row.hasAttribute('data-lookup-specified');
    if (selector === '[data-lookup-target-key]' ||
      selector === '[data-lookup-operator]' && wasSpecified !== (draft.operator === 'in')) delete draft.value;
    if (recordLink && wasSpecified) draft.mode = 'literal';
    replaceRule(row, draft, rules.ownerDocument.activeElement === event.target ? selector : undefined);
  }
  rules.addEventListener('input', updateRule);
  rules.addEventListener('change', updateRule);
  add.addEventListener('click', () => {
    if (add.disabled || !active()) return;
    rules.insertAdjacentHTML('beforeend', markup({}));
    refresh();
    rules.lastElementChild.querySelector('[data-lookup-target-key]').focus();
    changed();
  });
  rules.addEventListener('click', event => {
    const toggle = event.target.closest('[data-lookup-operand-toggle]');
    if (toggle) {
      if (toggle.disabled || !active()) return;
      const row = toggle.closest('[data-lookup-rule]');
      const draft = draftRule(row);
      draft.mode = draft.mode === 'field' ? 'literal' : 'field';
      delete draft.value;
      replaceRule(row, draft, '[data-lookup-operand-toggle]');
      return;
    }
    const selectValues = event.target.closest('[data-button-text-values-open]');
    if (selectValues && !selectValues.disabled && active()) {
      const row = selectValues.closest('[data-lookup-rule]');
      const { sourceFields, sourceRecords, sourceTable } = source();
      const field = sourceFields.find(item => item.id === row.querySelector('[data-lookup-target-key]').value);
      if (supportsLookupSpecifiedValues(field, statistic())) {
        openSmartButtonSpecifiedValues(selectValues, field, sourceRecords,
          () => selectValues.isConnected && active() && source().sourceTable === sourceTable, { includeBlank: recordLink });
      }
      return;
    }
    const button = event.target.closest('[data-lookup-rule-remove]');
    if (!button || button.hidden || button.disabled || !active()) return;
    button.closest('[data-lookup-rule]').remove();
    refresh();
    add.focus();
    changed();
  });
  return { refresh, show(drafts) { rules.innerHTML = drafts.map(markup).join(''); refresh(); } };
}

export function bindRecordLinkFilter(root, source, current, scope, changed) {
  const panel = root.querySelector('[data-record-link-filter]');
  const conditions = panel.firstElementChild;
  const mode = conditions.querySelector('[data-record-link-filter-mode]');
  const controls = bindLookupRuleControls(conditions, () => {
    const table = source();
    return { sourceTable: table, sourceFields: table?.fields ?? [], sourceRecords: table?.records ?? [], currentFields: current()?.fields ?? [] };
  }, {
    recordLink: true, minimum: () => 1, maximum: () => SMART_DOCUMENT_LIMITS.conditions,
    active: () => !panel.hidden && !scope.disabled, changed,
  });
  if (panel.hidden) conditions.remove();
  return {
    refresh(visible) {
      panel.hidden = !visible;
      if (visible) {
        if (!conditions.parentElement) panel.append(conditions);
        if (!conditions.querySelector('[data-lookup-rule]')) {
          const first = source()?.fields.find(conditionField);
          controls.show([{ targetFieldId: first?.id, mode: 'literal' }]);
        } else controls.refresh();
      } else conditions.remove();
    },
    reset(saved) { mode.value = saved?.mode ?? 'all'; controls.show(saved?.rules ?? []); },
  };
}

function readLookupRules(root, sourceFields, { recordLink = false, statistic = false } = {}) {
  const drafts = Array.from(root.querySelectorAll('[data-lookup-rule]'), draftRule);
  const active = statistic ? drafts.filter(rule => !rule.placeholder || rule.targetFieldId || rule.currentFieldId) : drafts;
  return active.map(rule => {
    if (!rule.targetFieldId) throw Error('请选择来源数据表的查找字段');
    const base = { targetFieldId: rule.targetFieldId, ...(rule.operator === 'eq' ? {} : { operator: rule.operator }) };
    if (isLookupBlankOperator(rule.operator)) return base;
    if (rule.operator === 'in') {
      if (!rule.value?.length) throw Error('请至少选择一个指定值');
      const target = sourceFields.find(field => field.id === rule.targetFieldId);
      const value = target?.type === 'number' ? rule.value.map(item => item === '' ? item : Number(item)) : rule.value;
      return { ...base, value };
    }
    if (rule.mode === 'literal') {
      const target = sourceFields.find(field => field.id === rule.targetFieldId);
      const literalField = recordLink ? recordLinkLiteralField(target, rule.operator) : target;
      return { ...base, value: normalizeLookupLiteral(literalField, rule.value, rule.operator, coerceSmartValue, statistic) };
    }
    if (!rule.currentFieldId) throw Error('请选择当前数据表的查找字段');
    return { ...base, currentFieldId: rule.currentFieldId };
  });
}

export function readRecordLinkFilter(root, table) {
  const panel = root.querySelector('[data-record-link-filter]');
  const rules = readLookupRules(panel, table?.fields ?? [], { recordLink: true });
  if (!rules.length) throw Error('请添加至少一条筛选条件');
  return { mode: panel.querySelector('[data-record-link-filter-mode]').value, rules };
}

export function bindLookupSettings(form, tables, { createLink, listRelationSources } = {}) {
  const root = form.querySelector('[data-lookup-settings]');
  const localTables = [...tables];
  const currentIndex = localTables.findIndex(table => table.id === root.dataset.lookupTableId);
  let current = localTables[currentIndex];
  const { lookupSource, lookupTargetField, lookupAggregation, type } = form.elements;
  const aggregationRow = lookupAggregation.closest('label');
  const originalValuesOption = lookupAggregation.querySelector('[value=Origin]');
  const legacyAggregation = root.hasAttribute('data-lookup-legacy-aggregation');
  const conditions = root.querySelector('[data-lookup-conditions]');
  const rules = root.querySelector('[data-lookup-rules]');
  const sourceDeletedAlert = root.querySelector('[data-source-deleted-alert]');
  sourcesByForm.set(form, listRelationSources);
  const source = () => sourceData(lookupSource.value, localTables, current, root.dataset.lookupFieldId, listRelationSources);
  const statistic = () => type.value === 'statistic';
  const changed = () => root.dispatchEvent(new form.ownerDocument.defaultView.Event('input', { bubbles: true }));
  const ruleControls = bindLookupRuleControls(conditions, source, {
    statistic, minimum: () => source().kind === 'table' && !statistic() ? 1 : 0,
    maximum: () => statistic() ? SMART_STATISTIC_RULE_LIMIT : SMART_LOOKUP_MAX_RULES,
    active: () => !lookupTargetField.disabled && !lookupSource.disabled, changed,
  });
  let lastKey = lookupSource.value;
  let previousMode = statistic();
  let statisticAggregationDraft = previousMode || legacyAggregation ? lookupAggregation.value : 'Sum';
  let lookupAggregationDraft = legacyAggregation ? lookupAggregation.value : 'Origin';
  const newField = !root.dataset.lookupFieldId;
  let initializeDraft = newField && !lookupSource.value && !!current?.fields.length;
  const tableSources = lookupSource.querySelector('[data-lookup-table-sources]');
  let relatedSources = lookupSource.querySelector('[data-lookup-related-sources]');
  const creation = bindLookupCreation(form, localTables, current?.id, createLink, field => {
    current = { ...current, fields: [...current.fields, field] };
    localTables[currentIndex] = current;
    if (!relatedSources) {
      relatedSources = form.ownerDocument.createElement('optgroup');
      relatedSources.label = '从关联字段引用';
      tableSources.before(relatedSources);
    }
    const key = `relation:${field.id}`;
    relatedSources.insertAdjacentHTML('beforeend', fieldOption({ ...namedFields([field])[0], id: key }));
    lookupSource.value = key;
    updateSource();
    if (lookupTargetField.options.length > 1) lookupTargetField.selectedIndex = 1;
    lookupTargetField.focus();
    changed();
  });

  function updateSource() {
    if (lastKey === lookupSource.value) return;
    lastKey = lookupSource.value;
    const selected = source();
    const { kind, sourceFields, available, unavailableExternal } = selected;
    const lookupTable = kind === 'table' && !statistic();
    lookupTargetField.innerHTML = options(sourceFields, lookupTable ? sourceFields[0]?.id : '', unavailableExternal ? unavailableRelation : '选择字段');
    lookupTargetField.disabled = !available;
    conditions.hidden = !available;
    if (sourceDeletedAlert) sourceDeletedAlert.hidden = available;
    ruleControls.show(lookupTable ? [defaultTableLookupRule(selected)] : []);
  }
  function changeSource(event) {
    if (lookupSource.value === createRelationSource) {
      event.stopPropagation();
      lookupSource.value = lastKey;
      creation.open();
    } else if (form.hasAttribute('data-lookup-create-open')) {
      event.stopPropagation();
      lookupSource.value = lastKey;
    } else updateSource();
  }
  lookupSource.addEventListener('input', changeSource);
  lookupSource.addEventListener('change', changeSource);
  function updateMode() {
    if (type.value !== 'lookup' && type.value !== 'statistic') { creation.updateMode(); return; }
    const active = statistic(), label = active ? '统计' : '引用';
    root.querySelector('[data-lookup-label]').textContent = `需要${label}的字段`;
    root.querySelector('[data-lookup-aggregation-label]').textContent = active ? '统计方式' : '引用字段的显示方式';
    lookupSource.setAttribute('aria-label', `${label}来源`);
    lookupTargetField.setAttribute('aria-label', `需要${label}的字段`);
    lookupSource.options[0].textContent = `选择${label}来源`;
    tableSources.label = `从数据表${label}`;
    if (relatedSources) relatedSources.label = active ? '从关联字段统计' : '从关联字段引用';
    conditions.querySelector('legend').textContent = active ? '统计条件' : '查找条件';
    aggregationRow.hidden = !active && !legacyAggregation;
    originalValuesOption.hidden = originalValuesOption.disabled = active && !root.hasAttribute('data-lookup-legacy-origin');
    if (active && conditions.previousElementSibling !== aggregationRow) conditions.before(aggregationRow);
    if (!active && conditions.nextElementSibling !== aggregationRow) conditions.after(aggregationRow);
    if (active !== previousMode) {
      if (previousMode) statisticAggregationDraft = lookupAggregation.value;
      else if (legacyAggregation) lookupAggregationDraft = lookupAggregation.value;
      lookupAggregation.value = active ? statisticAggregationDraft : lookupAggregationDraft;
    }
    if (initializeDraft) {
      initializeDraft = false;
      lookupSource.value = `table:${current.id}`;
      updateSource();
      if (active) {
        lookupTargetField.value = current.fields[0].id;
        ruleControls.show([initialLookupRule]);
      }
    } else if (active !== previousMode) {
      const selected = source();
      const drafts = [...rules.children].map(draftRule);
      if (!active && selected.kind === 'table' && !drafts.length) drafts.push(defaultTableLookupRule(selected));
      ruleControls.show(drafts);
    }
    previousMode = active;
    creation.updateMode();
    ruleControls.refresh();
  }
  type.addEventListener('input', updateMode);
  type.addEventListener('change', updateMode);
  updateMode();
}

export function readLookupSettings(form, tables = [], listRelationSources = sourcesByForm.get(form)) {
  const { lookupSource, lookupTargetField, lookupAggregation } = form.elements;
  const [kind, id] = lookupSource.value.split(':');
  const root = form.querySelector('[data-lookup-settings]');
  const current = tables.find(table => table.id === root.dataset.lookupTableId);
  const { sourceFields, unavailableExternal } = sourceData(lookupSource.value, tables, current, root.dataset.lookupFieldId, listRelationSources);
  if (unavailableExternal) throw Error(unavailableRelation);
  if (!id || !lookupTargetField.value) throw Error('请选择引用来源和需要引用的字段');
  const statistic = form.elements.type.value === 'statistic';
  const aggregation = statistic || root.hasAttribute('data-lookup-legacy-aggregation') ? lookupAggregation.value : 'Origin';
  const target = sourceFields.find(field => field.id === lookupTargetField.value);
  if (!target) throw Error('需要引用的字段已改变，请重新选择');
  if (statistic && !root.dataset.lookupFieldId && aggregation === 'Sum' && ['text', 'longText', 'richText'].includes(target.type)) {
    throw Error('求和需要数值字段，请更换字段或选择其他统计方式');
  }
  const sourceFieldIds = new Set(sourceFields.map(field => field.id));
  const rules = readLookupRules(root, sourceFields, { statistic });
  if (rules.some(rule => !sourceFieldIds.has(rule.targetFieldId))) throw Error('引用条件的来源字段已改变，请重新选择');
  const result = { targetFieldId: lookupTargetField.value, aggregation };
  if (kind === 'relation') return { source: 'relation', linkFieldId: id, ...result, ...(rules.length ? { rules } : {}) };
  if (!rules.length && !statistic) throw Error('请添加至少一条查找条件');
  return { source: 'match', tableId: id, ...result, rules };
}
