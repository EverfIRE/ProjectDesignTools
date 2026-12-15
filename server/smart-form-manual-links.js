import { isAutomaticRecordLink, smartDerivedFieldOrder } from '../public/core/smart-document.js';
import { projectSmartRecordLinkFilter, projectSmartTable, projectSmartUnscopedLinkCandidates } from '../public/core/smart-document-query.js';

const displayTypes = new Set(['text', 'longText', 'number', 'email', 'date', 'time', 'checkbox', 'select',
  'multiSelect', 'barcode', 'currency', 'percent', 'progress', 'rating', 'formula']);

function viewConfiguration(view) {
  if (!view) return undefined;
  const { recordOrder: _recordOrder, ...options } = view.options;
  return [view.id, view.title, options];
}

function scopeDependencies(document, tables) {
  const key = (tableId, fieldId) => `${tableId}/${fieldId}`;
  let computed, definitions;
  return (source, fieldIds) => {
    computed ??= new Map(smartDerivedFieldOrder(document.tables).map(item => [key(item.table.id, item.field.id), item]));
    definitions ??= new Map(document.tables.flatMap(table => table.fields.map(field => [key(table.id, field.id), field])));
    const visited = new Set(), views = new Map();
    let hasFormula = false;
    function visit(id) {
      if (visited.has(id)) return;
      visited.add(id);
      const item = computed.get(id);
      if (!item) return;
      hasFormula ||= item.field.type === 'formula';
      if (isAutomaticRecordLink(item.field)) {
        const { sourceResourceId, tableId, viewId } = item.field.recordLinkSettings;
        const view = !sourceResourceId && tables.get(tableId)?.views.find(entry => entry.id === viewId);
        if (view) views.set(key(tableId, viewId), viewConfiguration(view));
      }
      for (const ref of item.refs) visit(ref);
    }
    for (const id of fieldIds) visit(key(source.id, id));
    return [[...visited].sort().map(id => [id, definitions.get(id)]), [...views],
      ...(hasFormula ? [document.workdayCalendar, document.formulaDashboards, document.tables.map(item => [item.id, item.title])] : [])];
  };
}

function projectLinkSource(field, file, source) {
  const settings = field.recordLinkSettings;
  const primary = source?.fields[0];
  if (!displayTypes.has(primary?.type)) return undefined;
  const sourceView = settings.viewId ? source.views.find(item => item.id === settings.viewId) : undefined;
  if (settings.viewId && !sourceView) return undefined;
  const projection = sourceView?.options;
  const ordering = new Set(projection?.fieldOrder ?? []);
  const sourceHidden = new Set(projection?.hiddenFieldIds ?? []);
  const byId = new Map(source.fields.map(column => [column.id, column]));
  const displayIds = settings.displayFieldIds
    ?? [...ordering, ...source.fields.map(column => column.id)].filter(id => !sourceHidden.has(id));
  const columns = [...new Set([primary.id, ...displayIds])].map(id => byId.get(id))
    .filter(column => displayTypes.has(column?.type));
  return { file, source, sourceView, primary, columns };
}

export function loadManualCloudLink(binding, files) {
  const { field } = binding;
  const id = field.recordLinkSettings.sourceResourceId;
  const document = files?.get(id);
  if (!document) return undefined;
  const view = projectLinkSource(field, { id, smartTable:document },
    document.tables.find(table => table.id === field.recordLinkSettings.tableId));
  return view && { ...binding, ...view };
}

export function manualLinkBindings({ project, resource, table, view }, canUseInput) {
  const hidden = new Set(view.options.hiddenFieldIds ?? []);
  const fields = new Map(table.fields.map(field => [field.id, field]));
  const sourceFiles = new Map((project?.resources ?? []).filter(item => item.type === 'smartTable').map(item => [item.id, item]));
  const sourceTables = new Map();
  function fileTables(file) {
    if (!sourceTables.has(file.id)) {
      const tables = new Map(file.smartTable.tables.map(source => [source.id, source]));
      sourceTables.set(file.id, { tables, dependencies:scopeDependencies(file.smartTable, tables) });
    }
    return sourceTables.get(file.id);
  }
  const bindings = [];
  for (const field of fields.values()) {
    const settings = field.recordLinkSettings;
    if (field.type !== 'recordLink' || hidden.has(field.id) || !settings || isAutomaticRecordLink(field)
      || settings.sourceDeleted || settings.reciprocalFieldId) continue;
    const inputIds = [...new Set((settings.filter?.rules ?? []).map(rule => rule.currentFieldId).filter(Boolean))];
    const inputs = inputIds.map(id => fields.get(id));
    if (inputs.some(input => hidden.has(input?.id) || !canUseInput(input))) continue;
    if (settings.wpsSource) {
      bindings.push({ field, inputIds, cloudSource:settings.wpsSource, approval:[field, inputs] });
      continue;
    }
    const file = settings.sourceResourceId ? sourceFiles.get(settings.sourceResourceId) : resource;
    if (!file) continue;
    const { tables, dependencies } = fileTables(file);
    const source = tables.get(settings.tableId);
    const projection = projectLinkSource(field, file, source);
    if (!projection) continue;
    const { sourceView, columns } = projection;
    const viewSettings = sourceView ?? source.views.find(item => item.type === 'grid');
    const scopeFields = [...columns.map(column => column.id), ...(settings.filter?.rules ?? []).map(rule => rule.targetFieldId),
      ...(viewSettings?.options.filters ?? []).map(rule => rule.fieldId), ...(viewSettings?.options.sorts ?? []).map(rule => rule.fieldId)];
    const approval = [field, source.id, source.title, viewConfiguration(viewSettings), columns, inputs, dependencies(source, scopeFields)];
    if (settings.sourceResourceId) approval.push([file.id, file.name]);
    bindings.push({ field, ...projection, inputIds, approval });
  }
  return bindings;
}

export function manualLinkRecords(document, table, binding, draftValues, context) {
  const { field, file, source, sourceView } = binding;
  const now = context.now;
  if (field.recordLinkSettings.filter) {
    const resourceId = field.recordLinkSettings.sourceResourceId;
    const sourceScope = resourceId ? { document:file.smartTable, table:source, resourceId } : undefined;
    const { records, matchingIds } = projectSmartRecordLinkFilter(document, table.id, field, { draftValues, context, sourceScope });
    return records.filter(record => matchingIds.has(record.id));
  }
  if (sourceView) return projectSmartTable(file.smartTable, { tableId:source.id, viewId:sourceView.id,
    options:{ groups:[] }, viewerContactId:context.actorContact?.id, now }).records;
  return projectSmartUnscopedLinkCandidates(file.smartTable, source, now);
}

export function publicLinkField(field, records) {
  const { id, title, type, options, dateFormat, timeFormat, numberFormat, currencyFormat, percentPrecision, ratingMaximum, formulaResultFormat } = field;
  let visibleOptions;
  if (type === 'select' || type === 'multiSelect') {
    const present = new Set(records.flatMap(record => record.values[id] ?? []));
    visibleOptions = (options ?? []).filter(option => present.has(option));
  }
  return { id, title, type, ...Object.fromEntries(Object.entries({
    options:visibleOptions, dateFormat, timeFormat, numberFormat, currencyFormat, percentPrecision, ratingMaximum, formulaResultFormat,
  }).filter(([, value]) => value !== undefined)) };
}

function publicLinkValue(value) {
  if (typeof value === 'string') return value.slice(0, 1024).toWellFormed();
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value) && value.every(item => typeof item === 'string')) return value.slice(0, 100)
    .map(item => item.slice(0, 256).toWellFormed());
  return null;
}

export function publicLinkRecords(binding, records) {
  return records.map(record => ({ id:record.id, values:Object.fromEntries(binding.columns.map(column =>
    [column.id, publicLinkValue(record.values[column.id])])) }));
}
