import { SMART_DOCUMENT_LIMITS, SMART_LINK_MATCH_LIMIT, SMART_LOOKUP_MAX_RULES } from './smart-document.js';
import { SMART_STATISTIC_RULE_LIMIT } from './smart-document-lookup.js';
import { projectSmartTable } from './smart-document-query.js';

const fieldTypes = new Map([['Link', 'recordLink'], ['Lookup', 'lookup']]);
const linkKeys = ['link_sheet', 'link_view', 'is_auto', 'multiple_links', 'filter', 'link_field', 'support_multi'];
const lookupKeys = ['link_field', 'lookup_field', 'aggregation', 'base_type', 'filter', 'lookup_sheet_id'];
const textTypes = new Set(['SingleLineText', 'MultiLineText']);
const originTypes = new Set([...textTypes, 'Number', 'Checkbox']);
const lookupRawTypes = new Map([
  ['SingleLineText', 'string'], ['MultiLineText', 'string'], ['Checkbox', 'boolean'],
  ...['Number', 'Currency', 'Percent', 'Percentage', 'Complete', 'Rating'].map(type => [type, 'number']),
]);
const numericAggregations = new Set(['Sum', 'Average', 'Max', 'Min']);
const typedRelationAggregations = new Set([...numericAggregations, 'Unique', 'Counta', 'CountaUnique']);
const blank = value => value == null || value === '';
const stringId = value => typeof value === 'string' && value.trim() !== '';
const sheetId = value => Number.isSafeInteger(value) && value > 0;

export const wpsRelationType = (type, data) => type === 'Lookup' && data?.base_type === '2' ? 'statistic' : fieldTypes.get(type);

function assertKeys(value, allowed, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(`${label}须为对象`);
  const unknown = Object.keys(value).find(key => !allowed.includes(key));
  if (unknown !== undefined) throw Error(`${label}含有未识别的配置 ${unknown}`);
}

function matchRules(filter, current, target, label = '自动关联', limit = SMART_LINK_MATCH_LIMIT) {
  assertKeys(filter, ['mode', 'conditions'], 'filter');
  if (filter.mode !== 'And') throw Error(`${label} filter 暂仅支持 And`);
  if (!Array.isArray(filter.conditions) || !filter.conditions.length || filter.conditions.length > limit) {
    throw Error(`${label} filter.conditions 须有 1–${limit} 项`);
  }
  return filter.conditions.map(condition => {
    assertKeys(condition, ['current_sheet_field_id', 'link_sheet_field_id'], 'filter 条件');
    if (!stringId(condition.current_sheet_field_id) || !stringId(condition.link_sheet_field_id)) {
      throw Error('filter 条件须指定当前字段和来源字段 ID');
    }
    return {
      currentFieldId: current.fieldIds.get(condition.current_sheet_field_id),
      targetFieldId: target.fieldIds.get(condition.link_sheet_field_id),
    };
  });
}

function readReciprocalField(source, current, target) {
  const { link_field, is_auto, multiple_links } = source.data;
  const counterpart = stringId(link_field) && target.sourceFields.find(field => field.id === link_field && field.type === 'Link');
  const reverse = counterpart?.data;
  if (is_auto || target === current || reverse?.is_auto !== false || reverse.link_sheet !== current.sheet.id
      || reverse.link_field !== source.id || reverse.multiple_links !== multiple_links) {
    throw Error('Link.link_field 须由不同数据表的两个手动关联字段互相指定，且两侧的关联数量设置一致');
  }
  const primary = target.sheet.primary_field_id;
  if (primary != null && target.fieldIds.get(primary) !== target.fieldIds.get(target.sourceFields[0].id)) {
    throw Error('双向关联的来源主字段与字段顺序不一致，无法保留关联记录标题');
  }
  return target.fieldIds.get(counterpart.id);
}

function readLink(source, current, targetOf) {
  const data = source.data;
  assertKeys(data, linkKeys, 'Link.data');
  const target = targetOf(data.link_sheet);
  const multiple = data.multiple_links;
  if (typeof multiple !== 'boolean' || typeof data.is_auto !== 'boolean') throw Error('Link.multiple_links 与 is_auto 须为布尔值');
  if (data.support_multi != null && (typeof data.support_multi !== 'boolean' || multiple && !data.support_multi)) {
    throw Error('Link.support_multi 无效或与 multiple_links 冲突');
  }
  const recordLinkSettings = { tableId: target.id, multiple };
  if (!blank(data.link_field)) recordLinkSettings.reciprocalFieldId = readReciprocalField(source, current, target);
  if (!blank(data.link_view)) {
    if (!stringId(data.link_view)) throw Error('Link.link_view 须为视图 ID');
    if (!target.viewIds.has(data.link_view)) throw Error('Link.link_view 指定的来源视图不存在');
    recordLinkSettings.viewId = target.viewIds.get(data.link_view);
  }
  if (data.is_auto) {
    if (!multiple) throw Error('络简自动关联需要允许关联多条记录');
    recordLinkSettings.mode = 'automatic';
    recordLinkSettings.rules = matchRules(data.filter, current, target);
  } else if (data.filter != null) {
    throw Error('手动关联的 filter 无法保留');
  }
  return { settings: { recordLinkSettings }, target, derived: data.is_auto };
}

function typedLookupResult(aggregation, targetType) {
  const type = lookupRawTypes.get(targetType);
  if (!type) return null;
  if (aggregation === 'Origin' || aggregation === 'Unique') return { type, multiple: true };
  if (aggregation === 'Counta' || aggregation === 'CountaUnique') return { type: 'count', multiple: false };
  if (aggregation === 'ToString' && type === 'string' || numericAggregations.has(aggregation) && type === 'number') {
    return { type, multiple: false };
  }
  return null;
}

function readDirectLookup(data, current, targetOf) {
  if (!blank(data.link_field)) throw Error('直接查找或统计不可同时设置 link_field 和 lookup_sheet_id');
  const target = targetOf(data.lookup_sheet_id, 'lookup_sheet_id');
  if (!stringId(data.lookup_field)) throw Error('Lookup.lookup_field 须为来源表的字段 ID');
  const targetFieldId = target.fieldIds.get(data.lookup_field);
  const targetField = target.sourceFields.find(field => field.id === data.lookup_field);
  const statistic = data.base_type === '2', { aggregation } = data;
  const typedResult = typedLookupResult(aggregation, targetField?.type);
  if (!typedResult) throw Error('Lookup 的目标字段类型或 aggregation 缺少可确认的原始值编码');
  const rules = statistic && data.filter == null ? [] : matchRules(data.filter, current, target, '直接引用',
    statistic ? SMART_STATISTIC_RULE_LIMIT : SMART_LOOKUP_MAX_RULES);
  const lookupSettings = { source: 'match', tableId: target.id, targetFieldId, aggregation, rules };
  return { settings: { lookupSettings }, derived: true, typedResult };
}

function readLookup(data, current, targetOf) {
  assertKeys(data, lookupKeys, 'Lookup.data');
  if (data.base_type === '2' || data.base_type === '3') return readDirectLookup(data, current, targetOf);
  if (data.lookup_sheet_id != null || data.filter != null) throw Error('Lookup 的 lookup_sheet_id 或 filter 暂无法保留');
  if (!['1', 'MultiLineText'].includes(data.base_type)) throw Error('Lookup.base_type 缺少可确认的关联引用类型');
  const link = current.sourceFields.find(field => field.id === data.link_field);
  if (!stringId(data.link_field) || link?.type !== 'Link') throw Error('Lookup.link_field 须为当前表的关联字段 ID');
  if (!stringId(data.lookup_field)) throw Error('Lookup.lookup_field 须为来源表的字段 ID');
  const target = targetOf(link.data?.link_sheet);
  const targetField = target.sourceFields.find(field => field.id === data.lookup_field);
  if (data.base_type === 'MultiLineText' && targetField?.type !== 'MultiLineText') throw Error('Lookup.base_type 与目标字段类型不符');
  const { aggregation } = data;
  const allowed = aggregation === 'ToString' ? textTypes : aggregation === 'Origin' ? originTypes : null;
  const typedResult = data.base_type === '1' && typedRelationAggregations.has(aggregation)
    ? typedLookupResult(aggregation, targetField?.type) : null;
  if (!typedResult && !allowed?.has(targetField?.type)) throw Error('Lookup 的目标字段类型或 aggregation 缺少可确认的原始值编码');
  const lookupSettings = { source: 'relation', linkFieldId: current.fieldIds.get(link.id), targetFieldId: target.fieldIds.get(data.lookup_field), aggregation };
  return { settings: { lookupSettings }, target, derived: true, typedResult };
}

function linkValues(value, spec) {
  if (!Array.isArray(value) || value.some(id => !stringId(id))) throw Error('关联值须为目标记录 ID 数组');
  if (new Set(value).size !== value.length) throw Error('关联记录 ID 重复');
  const limit = spec.derived ? SMART_DOCUMENT_LIMITS.records : SMART_DOCUMENT_LIMITS.options;
  if (value.length > limit || !spec.settings.recordLinkSettings.multiple && value.length > 1) {
    throw Error('关联记录数超出字段限制');
  }
  return value.map(spec.target.recordIds.get);
}

function lookupValues(value, aggregation) {
  if (!Array.isArray(value) || value.length > SMART_DOCUMENT_LIMITS.values || value.some(item =>
    typeof item !== 'string' && (aggregation === 'ToString' || typeof item !== 'boolean' && !Number.isFinite(item)))) {
    throw Error('查找引用值须为可核对的原始标量数组');
  }
  return value;
}

function typedLookupValues(value, { type, multiple }) {
  const valid = type === 'count' ? item => Number.isSafeInteger(item) && item >= 0
    : type === 'number' ? Number.isFinite : item => typeof item === type;
  const limit = multiple ? SMART_DOCUMENT_LIMITS.values : 1;
  if (!Array.isArray(value) || value.length > limit || !value.every(valid)) {
    throw Error('查找引用或统计结果须为与聚合方式一致的原始值数组');
  }
  return value;
}

/** Retain manual IDs and verify the snapshot values of fields derived at read time. */
export function createWpsRelationMapper(current, tables) {
  const bySourceField = new Map();
  const targetOf = (id, key = 'link_sheet') => {
    if (!sheetId(id)) throw Error(`${key} 须为来源数据表整数 ID`);
    const target = tables.get(String(id));
    if (!target) throw Error(`${key} 引用的数据表不存在`);
    return target;
  };

  return {
    field(source) {
      const definition = source.type === 'Link' ? readLink(source, current, targetOf) : readLookup(source.data, current, targetOf);
      bySourceField.set(source.id, { ...definition, id: current.fieldIds.get(source.id), title: source.name, expected: new Map() });
      return definition.settings;
    },
    value(source, value, recordId) {
      const spec = bySourceField.get(source.id);
      if (!spec || blank(value)) return null;
      const aggregation = spec.settings.lookupSettings?.aggregation;
      const values = source.type === 'Link' ? linkValues(value, spec)
        : spec.typedResult ? typedLookupValues(value, spec.typedResult) : lookupValues(value, aggregation);
      if (!spec.derived) return values.length ? values : null;
      spec.expected.set(current.recordIds.get(recordId), values);
      return null;
    },
    verify(document, now) {
      const derived = [...bySourceField.values()].filter(field => field.derived);
      if (!derived.length || !current.sourceRecords.length) return;
      const projection = projectSmartTable(document, { tableId: current.id, options: { filters: [] }, now });
      const byId = new Map(projection.records.map(record => [record.id, record]));
      for (const row of current.sourceRecords) {
        const id = current.recordIds.get(row.id), record = byId.get(id);
        for (const spec of derived) {
          const value = record.values[spec.id];
          const actual = blank(value) ? [] : Array.isArray(value) ? value : [value];
          const expected = spec.expected.get(id) ?? [];
          if (actual.length !== expected.length || actual.some((item, index) => item !== expected[index])
              || record.issues.some(issue => issue.fieldId === spec.id && issue.code === 'lookup')) {
            throw Error(`「${current.sheet.name}」记录 ${row.id}：字段「${spec.title}」的计算结果与 WPS 原始值不同`);
          }
        }
      }
    },
  };
}
