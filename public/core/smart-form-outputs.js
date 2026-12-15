import { canAutoMatchRecordLinkFields, isAutomaticRecordLink, SMART_DOCUMENT_LIMITS, smartDerivedFieldOrder, smartRecordLinkTitleField,
  smartRelationViewFieldIds, supportsSmartAutomaticLinkView } from './smart-document.js';
import { isSmartLookupField } from './smart-document-lookup.js';

export const SMART_FORM_OUTPUT_LIMIT = SMART_DOCUMENT_LIMITS.fields;

const matchInputTypes = new Set(['text', 'longText', 'barcode', 'number', 'email', 'date', 'time', 'checkbox', 'select', 'multiSelect']);
const sourceTypes = new Set([...matchInputTypes, 'currency', 'percent', 'progress', 'rating', 'formula']);

/** Select sources from this document only. The private approval binds their definitions, never their rows. */
export function publishedFormOutputBindings(document, table, view, questionIds, outputIds) {
  const inputs = new Set(questionIds), hidden = new Set(view.options.hiddenFieldIds ?? []);
  const selected = outputIds && new Set(outputIds);
  const fields = new Map(table.fields.map(field => [field.id, field]));
  const sourceTables = new Map(document.tables.map(item => [item.id, item]));
  let formulaDependencies, documentFields;
  function safeSourceFields(target, sourceIds) {
    const selected = new Map();
    const visit = (key, field) => {
      if (selected.has(key)) return true;
      if (!sourceTypes.has(field?.type)) return false;
      selected.set(key, field);
      if (field.type !== 'formula') return true;
      formulaDependencies ??= new Map(smartDerivedFieldOrder(document.tables)
        .filter(item => item.field.type === 'formula').map(item => [`${item.table.id}/${item.field.id}`, item.refs]));
      documentFields ??= new Map(document.tables.flatMap(item => item.fields.map(definition => [`${item.id}/${definition.id}`, definition])));
      return formulaDependencies.get(key)?.every(ref => visit(ref, documentFields.get(ref))) === true;
    };
    const byId = new Map(target.fields.map(field => [field.id, field]));
    return sourceIds.every(id => visit(`${target.id}/${id}`, byId.get(id))) ? [...selected] : null;
  }
  const bindings = [];
  for (const field of table.fields) {
    if (selected && !selected.has(field.id) || hidden.has(field.id) || inputs.has(field.id)) continue;
    const isLink = field.type === 'recordLink';
    const lookup = field.lookupSettings;
    if (!isLink && (!isSmartLookupField(field) || lookup?.source !== 'relation' || lookup.sourceDeleted || lookup.rules?.length)) continue;
    const relation = isLink ? field : fields.get(lookup.linkFieldId);
    const settings = relation?.recordLinkSettings;
    if (!isAutomaticRecordLink(relation) || settings.sourceResourceId !== undefined || settings.wpsSource || settings.sourceDeleted
      || settings.reciprocalFieldId || !settings.rules?.length) continue;
    const target = sourceTables.get(settings.tableId);
    if (!target || target === table) continue;
    const sourceView = settings.viewId ? target.views.find(item => item.id === settings.viewId) : undefined;
    if (settings.viewId && !supportsSmartAutomaticLinkView(sourceView)) continue;
    const matchFields = settings.rules.map(rule => fields.get(rule.currentFieldId));
    if (settings.rules.some((rule, index) => {
      const input = matchFields[index], source = target.fields.find(candidate => candidate.id === rule.targetFieldId);
      return !inputs.has(rule.currentFieldId) || hidden.has(rule.currentFieldId) || !matchInputTypes.has(input?.type)
        || input.choiceReference || input.barcodeScanOnly || !canAutoMatchRecordLinkFields(input, source, rule.operator);
    })) continue;
    const valueField = isLink ? smartRecordLinkTitleField(target) : target.fields.find(item => item.id === lookup.targetFieldId);
    if (!valueField) continue;
    const sourceIds = [...new Set([valueField.id, ...settings.rules.map(rule => rule.targetFieldId), ...smartRelationViewFieldIds(sourceView)])];
    const sourceFields = safeSourceFields(target, sourceIds);
    if (!sourceFields) continue;
    const formulaFields = sourceFields.some(([, source]) => source.type === 'formula');
    const approval = [field, settings, matchFields, target.id, valueField.id, sourceView, sourceFields,
      ...(formulaFields ? [document.workdayCalendar, document.tables.map(item => [item.id, item.title])] : [])];
    bindings.push({ field, relation, target, valueField, sourceIds, inputIds:[...new Set(matchFields.map(input => input.id))], approval });
  }
  return bindings;
}
