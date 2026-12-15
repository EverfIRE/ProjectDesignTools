import { coerceSmartValue, isAutomaticRecordLink, smartDerivedFieldOrder, smartRecordLinkTitleField,
  smartRelationViewFieldIds } from '../public/core/smart-document.js';
import { resolveSmartButtonSteps, smartButtonAssignmentParts, smartWpsMessageFieldIds } from '../public/core/smart-document-button.js';
import { isSmartLookupField } from '../public/core/smart-document-lookup.js';
import { resolveProjectSmartRelationSource } from '../public/core/smart-document-relation-sources.js';

export function smartButtonWpsSources(project, document, tableId, button, branchMayMatch) {
  const sources = new Map(), indexes = new Map();
  function index(sheet) {
    if (!indexes.has(sheet)) {
      indexes.set(sheet, {
        fields:new Map(sheet.tables.map(table => [table.id, new Map(table.fields.map(field => [field.id, field]))])),
        nodes:new Map(smartDerivedFieldOrder(sheet.tables).map(node => [`${node.table.id}/${node.field.id}`, node])),
        visited:new Set(),
      });
    }
    return indexes.get(sheet);
  }

  function visit(sheet, tableId, fieldId) {
    const info = index(sheet), key = `${tableId}/${fieldId}`;
    if (info.visited.has(key)) return;
    info.visited.add(key);
    const field = info.fields.get(tableId)?.get(fieldId);
    const node = info.nodes.get(key);
    for (const ref of node?.refs ?? []) visit(sheet, ...ref.split('/'));
    const link = node?.link ?? field;
    const settings = link?.recordLinkSettings;
    if (!settings?.sourceResourceId || settings.sourceDeleted) return;
    const automatic = isAutomaticRecordLink(link);
    const targetFields = isSmartLookupField(field)
      ? [field.lookupSettings.targetFieldId, ...(field.lookupSettings.rules ?? []).map(rule => rule.targetFieldId)]
      : automatic ? (settings.rules ?? []).map(rule => rule.targetFieldId) : [];
    if (settings.wpsSource) {
      if (!sources.has(settings.sourceResourceId)) sources.set(settings.sourceResourceId, { reference:settings.wpsSource, tables:new Map() });
      const { tables } = sources.get(settings.sourceResourceId);
      if (!tables.has(settings.tableId)) tables.set(settings.tableId, { fields:new Set(), views:new Set() });
      const required = tables.get(settings.tableId);
      for (const id of targetFields) required.fields.add(id);
      if (automatic && settings.viewId) required.views.add(settings.viewId);
    } else {
      const source = resolveProjectSmartRelationSource(project, settings.sourceResourceId);
      const target = source?.tables.find(table => table.id === settings.tableId);
      if (!target) return;
      if (automatic) targetFields.push(...smartRelationViewFieldIds(target.views.find(view => view.id === settings.viewId)));
      if (field.type === 'textReplace') targetFields.push(smartRecordLinkTitleField(target)?.id);
      for (const id of targetFields) if (id) visit(source, target.id, id);
    }
  }

  const add = (id, field) => visit(document, id, field);
  const plan = resolveSmartButtonSteps(button, tableId, coerceSmartValue, id => index(document).fields.get(id), branchMayMatch);
  const tableOf = new Map(plan.map(step => [step.stepNumber, step.tableId]));
  for (const { fieldId, operator, value } of button.buttonSettings.conditions ?? []) {
    if (operator !== 'between' || value.min !== null || value.max !== null) add(tableId, fieldId);
  }
  for (const step of plan) {
    if (step.branchPath?.excluded) continue;
    for (const { rule, source } of step.comparisons) {
      add(step.tableId, rule.fieldId);
      if (source) add(tableOf.get(rule.sourceStep) ?? tableId, source.id);
    }
    for (const { source, sourceStep } of step.assignments.flatMap(smartButtonAssignmentParts)) {
      if (source?.type === 'lookup') add(tableOf.get(sourceStep) ?? tableId, source.id);
    }
    for (const fieldId of step.fieldIds ?? []) add(step.tableId, fieldId);
    if (step.message) for (const id of smartWpsMessageFieldIds(step.message)) add(tableId, id);
  }
  return sources;
}
