import { coerceSmartValue, isSmartDocumentDate, SMART_DOCUMENT_LIMITS } from './smart-document.js';
import { SMART_KANBAN_GROUP_TYPES } from './smart-document-query.js';
import { smartDateParts, supportsSmartDateRangeFilter, supportsSmartRelativeDateFilter } from './smart-document-temporal.js';
import { normalizeSmartTemporalRange } from './smart-document-temporal-range.js';
import { normalizeSmartNumericBounds, parseSmartNumericRangeBound, supportsSmartNumericViewRange } from './smart-document-numeric-range.js';
import { parseWpsDateValue } from './wps-dbsheet-fields.js';

// WPS open platform: dbsheet/get-schema, dbsheet/views/get-view and dbsheet/views/update-view.
const viewTypes = new Map([
  ['Grid', 'grid'], ['Kanban', 'kanban'], ['Calendar', 'calendar'],
  ['Gantt', 'gantt'], ['Gallery', 'gallery'], ['Form', 'form'],
]);
const rowHeights = new Map([['Short', 'compact'], ['Medium', 'standard'], ['Tall', 'comfortable'], ['ExtraTall', 'extra']]);
const operators = new Map([
  ['equals', 'eq'], ['notequ', 'ne'], ['greater', 'gt'], ['greaterequ', 'gte'], ['less', 'lt'], ['lessequ', 'lte'],
  ['greaterequandlessequ', 'between'],
  ['beginwith', 'startsWith'], ['endwith', 'endsWith'], ['contains', 'contains'], ['notcontains', 'notContains'],
  ['intersected', 'in'], ['empty', 'empty'], ['notempty', 'notEmpty'],
]);
const textOperators = new Set(['startsWith', 'endsWith', 'contains', 'notContains']);
const choiceTypes = new Set(['select', 'multiSelect']);
const personTypes = new Set(['contact', 'createdBy', 'updatedBy']);
const numericTypes = new Set(['number', 'currency', 'percent', 'progress']);
// The WPS Record.Condition API documents a subset of WenShu's relative date options.
const relativeDates = new Map([
  'today', 'yesterday', 'tomorrow', 'last7Days', 'last30Days',
  'thisWeek', 'lastWeek', 'nextWeek', 'thisMonth', 'lastMonth', 'nextMonth',
].map(value => [value.toLowerCase(), value]));
const settingKeys = ['filter', 'sort', 'group', 'fields_attribute', 'order_fields', 'height', 'cover_field'];

function requireObject(input, keys) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('需要对象');
  const unknown = Object.keys(input).filter(key => !keys.includes(key));
  if (unknown.length) throw new Error(`不支持的配置 ${unknown.join('、')}`);
  return input;
}

function requireList(input, max) {
  if (!Array.isArray(input) || input.length > max) throw new Error(`需要不超过 ${max} 项的列表`);
  return input;
}

function unique(items) {
  if (new Set(items).size !== items.length) throw new Error('同一字段不能出现多次');
  return items;
}

function relativeDateOperand({ dynamicType, dynamic_type: snakeCase, value }, field, operator) {
  if (value != null && value !== '') throw new Error('相对日期筛选不能同时指定固定值');
  const aliases = [dynamicType, snakeCase].filter(alias => alias != null);
  const normalized = aliases.map(alias => typeof alias === 'string' ? relativeDates.get(alias.toLowerCase()) : undefined);
  const [relativeDate] = normalized;
  if (!relativeDate || normalized.some(alias => alias !== relativeDate)) throw new Error('相对日期值未知或配置冲突');
  if (!['eq', 'gt', 'lt'].includes(operator) || !supportsSmartRelativeDateFilter(field, operator, relativeDate)) {
    throw new Error('字段或运算符不支持此相对日期条件');
  }
  return { relativeDate };
}

function filterOperand(input, field, operator, choiceValue) {
  requireObject(input, ['type', 'value', 'dynamic_type', 'dynamicType']);
  if (input.type === 'DynamicSimple') return relativeDateOperand(input, field, operator);
  if (input.type === 'Contact') {
    if (input.dynamic_type != null || input.dynamicType != null) throw new Error('动态人员条件无法完整迁移');
    if (!personTypes.has(field.type) || !['eq', 'ne', 'in'].includes(operator) || typeof input.value !== 'string' || !input.value) {
      throw new Error('Contact 仅支持使用有效账号 ID 的等于、不等于或指定值');
    }
    return field.type === 'contact' ? input.value : { personId: input.value };
  }
  if (input.type === 'SelectItem') {
    if (!choiceTypes.has(field.type) || typeof input.value !== 'string' || !input.value) throw new Error('SelectItem 缺少有效的选项 ID');
    const value = choiceValue?.(field.id, input.value);
    if (!field.options?.includes(value)) throw new Error('SelectItem 引用的选项不存在');
    return value;
  }
  if (input.type !== 'Text' || typeof input.value !== 'string' || input.dynamic_type != null || input.dynamicType != null) {
    throw new Error(`不支持的筛选值类型 ${input.type ?? '未知'}`);
  }
  const value = input.value;
  if (choiceTypes.has(field.type)) {
    if (!textOperators.has(operator) && !field.options?.includes(value)) throw new Error('筛选值引用的选项不存在');
    return value;
  }
  if (field.type === 'date' && !textOperators.has(operator)) {
    const parts = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(value);
    const date = parts ? `${parts[1]}-${parts[2].padStart(2, '0')}-${parts[3].padStart(2, '0')}` : value;
    if (!isSmartDocumentDate(date)) throw new Error('筛选值须为明确的日期');
    return date;
  }
  if (value !== '' && !textOperators.has(operator) && (numericTypes.has(field.type) || field.type === 'checkbox')) {
    return coerceSmartValue(field, value);
  }
  return value;
}

function staticRangeOperands(values) {
  const endpoints = requireList(values ?? [], 2);
  if (endpoints.length !== 2) throw new Error('介于需要两个筛选边界');
  return endpoints.map(input => {
    requireObject(input, ['type', 'value', 'dynamic_type', 'dynamicType']);
    if (input.type !== 'Text' || typeof input.value !== 'string' || input.dynamic_type != null || input.dynamicType != null) {
      throw new Error('介于需要静态文本边界');
    }
    return input.value;
  });
}

function dateRangeFilter(field, values) {
  const [first, last] = staticRangeOperands(values).map(value => smartDateParts(value) ? value : parseWpsDateValue(value));
  const { min, max } = normalizeSmartTemporalRange('date', { kind: 'between', min: first, max: last });
  return { fieldId: field.id, operator: 'between', value: { min, max } };
}

function numericRangeFilter(field, values) {
  // These bounds are raw numbers in the same units as the source values.
  // Percentage bounds are ambiguous until a native view response confirms their scale.
  const [min, max] = staticRangeOperands(values).map(value => {
    const number = parseSmartNumericRangeBound('number', value);
    if (Number.isInteger(number) && !Number.isSafeInteger(number)) throw new Error('筛选边界超出可精确保存的整数范围');
    return number;
  });
  return { fieldId: field.id, operator: 'between', value: normalizeSmartNumericBounds({ min, max }) };
}

function convertFilter(input, getField, choiceValue) {
  const { mode, conditions } = requireObject(input, ['mode', 'conditions']);
  const filterMode = mode == null ? 'and' : typeof mode === 'string' && mode.toLowerCase();
  if (filterMode !== 'and' && filterMode !== 'or') throw new Error('不支持的筛选条件关系');
  const filters = requireList(conditions ?? [], SMART_DOCUMENT_LIMITS.conditions).map(condition => {
    const { field: ref, criteria } = requireObject(condition, ['field', 'criteria']);
    const { op, values } = requireObject(criteria, ['op', 'values']);
    const operator = operators.get(typeof op === 'string' ? op.toLowerCase() : '');
    if (!operator) throw new Error(`不支持的筛选运算符 ${op ?? '未知'}`);
    const field = getField(ref);
    if (operator === 'between') {
      try {
        if (supportsSmartDateRangeFilter(field)) return dateRangeFilter(field, values);
        if (field.type === 'percent') throw new Error(`${op} 的百分比边界单位待原生样本确认`);
        if (supportsSmartNumericViewRange(field)) return numericRangeFilter(field, values);
        throw new Error(`${op} 不支持此字段类型`);
      } catch (cause) { throw new Error(`字段「${field.title}」：${cause.message}`, { cause }); }
    }
    const membershipLimit = choiceTypes.has(field.type) ? SMART_DOCUMENT_LIMITS.choiceOptions : SMART_DOCUMENT_LIMITS.options;
    const operands = requireList(values ?? [], operator === 'in' ? membershipLimit : 1);
    if (operator === 'empty' || operator === 'notEmpty') {
      if (operands.length) throw new Error(`${op} 不接受筛选值`);
      return { fieldId: field.id, operator };
    }
    if (!operands.length) throw new Error(`${op} 缺少筛选值`);
    const converted = operands.map(value => filterOperand(value, field, operator, choiceValue));
    // WenShu membership rules store a string list and compare numeric and boolean operands by type.
    return { fieldId: field.id, operator, value: operator === 'in' ? converted.map(item => typeof item === 'object' ? item : String(item)) : converted[0] };
  });
  return filters.length ? { filterMode, filters } : {};
}

function convertOrder(input, getField, { grouped = false } = {}) {
  const { conditions, auto_sort: autoSort } = requireObject(input, grouped ? ['conditions'] : ['auto_sort', 'conditions']);
  const rules = requireList(conditions ?? [], SMART_DOCUMENT_LIMITS.conditions);
  if (autoSort != null && typeof autoSort !== 'boolean') throw new Error('auto_sort 需要布尔值');
  const converted = rules.map(rule => {
    const { field, is_ascending: ascending, unit } = requireObject(rule, grouped ? ['field', 'is_ascending', 'unit'] : ['field', 'is_ascending']);
    if (typeof ascending !== 'boolean') throw new Error('is_ascending 需要布尔值');
    if (unit != null && unit !== 'Text') throw new Error(`不支持的分组单位 ${unit}`);
    return { fieldId: getField(field).id, direction: ascending ? 'asc' : 'desc' };
  });
  unique(converted.map(rule => rule.fieldId));
  return converted;
}

export function convertWpsViews(views, { fields, fieldId, viewId, issue, choiceValue }) {
  const fieldsById = new Map(fields.map(field => [field.id, field]));
  function getField(ref) {
    if (typeof ref !== 'string' || !ref) throw new Error('缺少字段引用');
    const field = fieldsById.get(fieldId(ref));
    if (!field) throw new Error(`字段不存在 ${ref}`);
    return field;
  }

  return requireList(views, SMART_DOCUMENT_LIMITS.views).flatMap(view => {
    const path = `视图“${view.name ?? view.id}”`;
    const warn = message => issue(`${path} ${message}`);
    const report = (key, fn) => {
      try { return fn(); } catch (error) { warn(`${key} 未迁移：${error.message}`); }
    };
    const reportUnknown = (source, allowed, prefix = '') => {
      for (const [key, value] of Object.entries(source)) {
        if (!allowed.includes(key) && value != null && value !== '' && (!Array.isArray(value) || value.length)) warn(`未迁移配置 ${prefix}${key}`);
      }
    };
    const type = viewTypes.get(view.type);
    if (!type) { warn(`类型 ${view.type} 无对应络简视图`); return []; }
    if (view.is_personal) { warn('是个人视图，未导入为共享视图'); return []; }
    const options = {};
    const nested = view.view_setting == null ? {} : report('view_setting', () => {
      const source = view.view_setting;
      if (typeof source !== 'object' || Array.isArray(source)) throw new Error('需要对象');
      return source;
    }) ?? {};
    reportUnknown(nested, ['view_setting_method', ...settingKeys], 'view_setting.');
    const config = { ...nested, ...view };
    reportUnknown(view, ['id', 'name', 'type', 'records_count', 'is_personal', 'view_setting', ...settingKeys]);
    if (config.fields_attribute != null) {
      const hidden = report('fields_attribute', () => {
        const flags = requireList(config.fields_attribute, SMART_DOCUMENT_LIMITS.fields).map(attribute => {
          const { field, hidden } = requireObject(attribute, ['field', 'hidden']);
          if (typeof hidden !== 'boolean') throw new Error('hidden 需要布尔值');
          return [getField(field).id, hidden];
        });
        unique(flags.map(([id]) => id));
        return flags.filter(([, hidden]) => hidden).map(([id]) => id);
      });
      if (hidden) options.hiddenFieldIds = hidden;
    }
    if (config.order_fields != null) {
      const order = report('order_fields', () => unique(requireList(config.order_fields, SMART_DOCUMENT_LIMITS.fields).map(ref => getField(ref).id)));
      if (order) options.fieldOrder = order;
    }
    if (config.height != null) {
      const height = type === 'grid' && rowHeights.get(config.height);
      if (height) options.rowHeight = height;
      else warn('未识别视图行高 height');
    }
    if (config.filter != null) Object.assign(options, report('filter', () => convertFilter(config.filter, getField, choiceValue)));
    if (config.sort != null) {
      const sortOptions = report('sort', () => {
        const sorts = convertOrder(config.sort, getField), { auto_sort: autoSort } = config.sort;
        const result = {};
        if (autoSort != null) result.autoSort = autoSort;
        if (sorts.length) result.sorts = sorts;
        return result;
      });
      Object.assign(options, sortOptions);
    }
    if (config.group != null) {
      const groups = report('group', () => convertOrder(config.group, getField, { grouped: true }));
      if (groups?.length && (type === 'grid' || type === 'gantt')) options.groups = groups;
      if (groups?.length && type === 'kanban') {
        const [group] = groups;
        const fieldType = fieldsById.get(group.fieldId).type;
        if (SMART_KANBAN_GROUP_TYPES.includes(fieldType)) options.groupFieldId = group.fieldId;
        else warn('看板分组需要单选或联系人字段');
        if (fieldType === 'contact') options.groups = [group];
        if (groups.length > 1 || (fieldType === 'select' && group.direction === 'desc')) warn('看板无法保留多级分组或单选降序列顺序');
      }
      if (groups?.length && !['grid', 'kanban', 'gantt'].includes(type)) warn('络简该视图类型不显示分组');
    }
    if (config.cover_field != null && config.cover_field !== '') {
      const cover = report('cover_field', () => getField(config.cover_field));
      if (cover && (type === 'kanban' || type === 'gallery') && (cover.type === 'text' || cover.type === 'url')) options.coverFieldId = cover.id;
      else if (cover) warn('封面需要看板或画册中的图片链接字段');
    }
    if (type === 'kanban' && config.group == null) warn('WPS 视图详情未提供可验证的看板分组字段');
    if (type === 'calendar') options.calendarLayout = 'weekBars';
    if (type === 'calendar' || type === 'gantt') warn('WPS 视图详情未提供可验证的起止日期字段或时间轴配置');
    if (type === 'form') warn('WPS 表单的收集设置与提交权限未迁移');
    return [{ id: viewId(view.id), title: view.name, type, options }];
  });
}
