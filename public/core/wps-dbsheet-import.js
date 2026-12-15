import { normalizeSmartDocument, SMART_DOCUMENT_LIMITS, SMART_FORMULA_DASHBOARD_LIMIT } from './smart-document.js';
import { projectSmartTable } from './smart-document-query.js';
import { convertWpsFields, convertWpsRecordValues, readWpsRecordActors } from './wps-dbsheet-fields.js';
import { convertWpsViews } from './wps-dbsheet-views.js';
import { createWpsRelationMapper } from './wps-dbsheet-relations.js';
import { createWpsFormulaMapper, indexWpsFormulaTables } from './wps-dbsheet-formula.js';
import { extractWpsAutoNumbering } from './wps-dbsheet-auto-number.js';
import { parseWpsSnapshotCaptureTime } from './wps-dbsheet-snapshot-time.js';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sameIds = (actual, expected) => actual.length === expected.length && actual.every((id, index) => id === expected[index]);
const tableType = 'xlEtDataBaseSheet';
const dashboardType = 'xlDbDashBoardSheet';
const times = { created_time:'createdAt', last_modified_time:'updatedAt' };

function indexIds(items, entity) {
  const ids = new Map();
  const reserved = new Set(['__proto__', 'prototype', 'constructor']);
  const sourceIds = items.map(item => item?.id).map(id => {
    if (typeof id === 'string' && id.length && id.length <= 256) return id;
    if (Number.isSafeInteger(id) && id > 0) return String(id);
    throw Error(`${entity}缺少有效源标识`);
  });
  const isNative = id => /^[A-Za-z0-9_-]{1,64}$/.test(id) && !reserved.has(id);
  const occupied = new Set(sourceIds.filter(isNative));
  let next = 0;
  for (const source of sourceIds) {
    if (ids.has(source)) throw Error(`${entity}源标识重复：${source}`);
    let target = source;
    if (!isNative(source)) {
      do { target = `wps_${++next}`; } while (occupied.has(target));
      occupied.add(target);
    }
    ids.set(source, target);
  }
  return {
    has: id => ids.has(String(id)),
    get(id) {
      if (!ids.has(String(id))) throw Error(`${entity}引用不存在：${id}`);
      return ids.get(String(id));
    }
  };
}

function requireArray(value, name, maximum) {
  if (!Array.isArray(value) || value.length > maximum) throw Error(`${name}须为数组且最多包含 ${maximum} 项`);
  return value;
}

/** Map a complete documented WPS DBT snapshot before handing it to any save path. */
export function convertWpsDbsheetSnapshot(snapshot, { onWarning } = {}) {
  if (snapshot?.format !== 'wenshu-wps-dbsheet-snapshot' || snapshot.version !== 1 || !isObject(snapshot.recordsBySheet)) {
    throw Error('WPS 快照缺少记录索引或版本不受支持');
  }
  if (typeof snapshot.name !== 'string' || !snapshot.name.trim() || snapshot.name.length > 120) throw Error('WPS 快照资料名须为 1–120 个字符');
  const now = parseWpsSnapshotCaptureTime(snapshot.capturedAt) ?? Date.now();
  const limits = SMART_DOCUMENT_LIMITS;
  const sourceSheets = requireArray(snapshot.schema?.sheets, 'WPS 表项', limits.tables + SMART_FORMULA_DASHBOARD_LIMIT);
  const sheets = sourceSheets.filter(sheet => sheet?.sheet_type === tableType);
  for (const sheet of sourceSheets) if (![tableType, dashboardType].includes(sheet?.sheet_type)) {
    throw Error(`「${sheet?.name ?? '未命名'}」的 WPS 对象类型 ${sheet?.sheet_type} 暂无法导入为数据表`);
  }
  requireArray(sheets, '数据表', limits.tables);
  if (!sheets.length) throw Error('WPS 快照没有数据表');
  const tableIds = indexIds(sheets, '数据表');
  const formulaDashboards = [];
  if (sourceSheets.length !== sheets.length) {
    indexIds(sourceSheets, 'WPS 表项');
    let afterTableId;
    for (const sheet of sourceSheets) {
      if (sheet.sheet_type === tableType) afterTableId = tableIds.get(sheet.id);
      else formulaDashboards.push({ title: sheet.name, ...(afterTableId ? { afterTableId } : {}) });
    }
    requireArray(formulaDashboards, 'WPS 仪表盘', SMART_FORMULA_DASHBOARD_LIMIT);
  }
  const perView = snapshot.recordIdsByView;
  const viewDetails = snapshot.viewDetailsBySheet;
  if (perView !== undefined && !isObject(perView)) throw Error('WPS 快照的视图记录索引无效');
  if (viewDetails !== undefined && !isObject(viewDetails)) throw Error('WPS 快照的视图详情索引无效');
  for (const key of Object.keys(snapshot.recordsBySheet)) if (!tableIds.has(key)) throw Error(`记录索引含未声明的数据表：${key}`);
  if (perView) for (const key of Object.keys(perView)) if (!tableIds.has(key)) throw Error(`视图索引含未声明的数据表：${key}`);
  if (viewDetails) for (const key of Object.keys(viewDetails)) if (!tableIds.has(key)) throw Error(`视图详情含未声明的数据表：${key}`);

  const issues = [];
  const warnings = new Set();
  if (formulaDashboards.length) warnings.add(`保留了 ${formulaDashboards.length} 个 WPS 仪表盘的名称和顺序供公式使用，图表内容留在原件中`);
  const addIssue = message => { if (issues.length < 12) issues.push(message); };
  const describe = issue => typeof issue?.message === 'string' ? issue.message : String(issue);
  const verification = [];
  const derivedChecks = [];
  let slots = 0;
  const indexes = sheets.map(sheet => {
    const title = sheet.name;
    const sourceFields = requireArray(sheet.fields, `「${title}」字段`, limits.fields);
    const schemaViews = requireArray(sheet.views, `「${title}」视图`, limits.views);
    const viewIds = indexIds(schemaViews, `「${title}」视图`);
    const sourceRecords = Object.hasOwn(snapshot.recordsBySheet, sheet.id) ? snapshot.recordsBySheet[sheet.id] : null;
    if (!Array.isArray(sourceRecords) || !Number.isSafeInteger(sheet.records_count) || sourceRecords.length !== sheet.records_count) {
      throw Error(`「${title}」记录数与 WPS 声明不一致，请重新导出完整分页`);
    }
    requireArray(sourceRecords, `「${title}」记录`, limits.records);
    slots += sourceRecords.length * sourceFields.length;
    if (slots > limits.values) throw Error(`WPS 快照超过 ${limits.values} 个单元值，请分开迁移`);
    const fieldIds = indexIds(sourceFields, `「${title}」字段`);
    const recordIds = indexIds(sourceRecords, `「${title}」记录`);
    return { id: tableIds.get(sheet.id), sheet, sourceFields, schemaViews, sourceRecords, fieldIds, recordIds, viewIds };
  });
  const indexesById = new Map(indexes.map(index => [String(index.sheet.id), index]));
  const formulaTables = indexWpsFormulaTables(indexes);
  const tables = indexes.map(index => {
    const { id, sheet, sourceFields, schemaViews, sourceRecords, fieldIds, recordIds, viewIds } = index;
    const title = sheet.name;
    const relations = createWpsRelationMapper(index, indexesById);
    const formulas = createWpsFormulaMapper(index, formulaTables);
    derivedChecks.push(relations, formulas);
    const details = viewDetails?.[sheet.id];
    if (viewDetails && (!isObject(details) || Object.keys(details).some(key=>!viewIds.has(key)))) throw Error(`「${title}」的视图详情索引与 Schema 不一致`);
    const sourceViews = schemaViews.map(view=>{
      if (!details) return view;
      const detail = Object.hasOwn(details, view.id) && details[view.id];
      if (!isObject(detail) || detail.id !== view.id || detail.name !== view.name || detail.type !== view.type ||
          detail.records_count !== undefined && view.records_count !== undefined && detail.records_count !== view.records_count) {
        throw Error(`「${title} / ${view.name}」的视图详情与 Schema 不一致，请重新导出`);
      }
      return {...view,...detail};
    });
    const issue = detail => addIssue(`「${title}」${describe(detail)}`);
    const fields = convertWpsFields(sourceFields, {fieldId:fieldIds.get, issue, relations, formulas});
    for (const field of fields) if (field.trackedFieldIds?.length && sourceRecords.length) {
      issue(`字段「${field.title}」缺少可恢复的字段级修改历史`);
    }
    const primaryId = sheet.primary_field_id == null ? undefined : fieldIds.get(sheet.primary_field_id);
    const choices = new Map();
    for (const field of sourceFields) if (Array.isArray(field.data?.items)) {
      choices.set(fieldIds.get(field.id), new Map(field.data.items.filter(isObject).map(item => [String(item.id), item.value])));
    }
    const views = convertWpsViews(sourceViews, {
      fields, viewId:viewIds.get, issue,
      fieldId(ref) {
        const idMatches = fieldIds.has(ref) ? [String(ref)] : [];
        const nameMatches = sourceFields.filter(field => field.name === ref).map(field => String(field.id));
        const matches = new Set([...idMatches,...nameMatches]);
        if (matches.size !== 1) throw Error(`无法唯一定位源字段：${ref}`);
        return fieldIds.get([...matches][0]);
      },
      choiceValue(nativeFieldId, optionId) {
        const value = choices.get(nativeFieldId)?.get(String(optionId));
        if (typeof value !== 'string') throw Error(`选项标识不可解析：${optionId}`);
        return value;
      }
    });
    for (const view of views) if (primaryId && !view.options.titleFieldId) view.options.titleFieldId = primaryId;
    const records = sourceRecords.map(source => {
      const id = recordIds.get(source.id);
      const rowIssue = detail => issue(`记录 ${source.id}：${describe(detail)}`);
      const actors = readWpsRecordActors(source, rowIssue);
      const values = convertWpsRecordValues({...source,fieldKeyMode:'id'}, sourceFields, {fieldId:fieldIds.get, fields, relations, formulas, actors, issue:rowIssue});
      const record = {id, values, ...actors};
      for (const [from, to] of Object.entries(times)) if (source[from] != null && source[from] !== '') record[to] = source[from];
      if (source.parent_id != null && source.parent_id !== '') record.parentId = recordIds.get(source.parent_id);
      return record;
    });
    const selected = perView && Object.hasOwn(perView, sheet.id) ? perView[sheet.id] : null;
    if (perView && !isObject(selected)) throw Error(`「${title}」缺少视图记录索引`);
    if (selected) for (const key of Object.keys(selected)) if (!viewIds.has(key)) throw Error(`「${title}」包含未声明的视图：${key}`);
    for (const view of sourceViews) {
      const expected = selected ? requireArray(Object.hasOwn(selected, view.id) ? selected[view.id] : null, `「${title} / ${view.name}」记录`, limits.records).map(recordIds.get) : null;
      if (expected && new Set(expected).size !== expected.length) throw Error(`「${title} / ${view.name}」视图记录重复`);
      if (expected && view.records_count !== undefined && expected.length !== view.records_count) throw Error(`「${title} / ${view.name}」记录数与 WPS 声明不一致`);
      verification.push({ tableId:id, viewId:viewIds.get(view.id), label:`「${title} / ${view.name}」`, expected, count:view.records_count });
    }
    let nativeTable = { id, title, description:sheet.description ?? '', fields, records, views };
    if (!issues.length) {
      const { records: nativeRecords, numbering, warning } = extractWpsAutoNumbering(fields, records);
      if (warning) warnings.add(warning);
      nativeTable = { ...nativeTable, records: nativeRecords, ...(numbering ? { numbering } : {}) };
    }
    return nativeTable;
  });
  if (issues.length) throw Error(`WPS 快照存在无法完整对齐的设置：\n${issues.join('\n')}`);
  const document = normalizeSmartDocument({version:1, activeTableId:tables[0].id, tables,
    ...(formulaDashboards.length ? { formulaDashboards } : {}),
  });
  for (const derived of derivedChecks) derived.verify(document, now);
  for (const check of verification) {
    const result = projectSmartTable(document, { ...check, now });
    if (check.count !== undefined && result.records.length !== check.count) {
      throw Error(`${check.label}的投影记录数不同（WPS ${check.count}，络简 ${result.records.length}）`);
    }
    if (check.expected && !sameIds(result.records.map(record => record.id), check.expected)) {
      throw Error(`${check.label}的记录或顺序与 WPS 视图不同`);
    }
  }
  for (const warning of warnings) onWarning?.(warning);
  return document;
}
