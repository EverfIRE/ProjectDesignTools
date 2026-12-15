import { SMART_AUTOMATION_PROJECT_INBOX, smartAutomationRecipientIds, smartAutomationScheduledDate } from './smart-document-automation.js';
import { isAutomaticRecordLink, isTrackableSmartField, smartDerivedFieldOrder, smartRecordLinkTitleField,
  smartRelationViewFieldIds, supportsSmartAutomaticLinkView } from './smart-document.js';
import { isSmartLookupField } from './smart-document-lookup.js';
import { smartParentTitleField } from './smart-document-parent-record.js';
import { formatSmartValue, matchesSmartCondition, projectSmartRecords, smartRecordMetadataValue } from './smart-document-query.js';
import { setSmartRelationSources, smartRelationSourceResolver, smartWpsRelationSourceResolver } from './smart-document-relation-sources.js';

const byId = items => new Map(items.map(item => [item.id, item]));
const enabled = field => field.type === 'automation' && field.automationSettings.enabled === true;
const due = field => enabled(field) && field.automationSettings.trigger === 'dueDate';
const changeRule = field => enabled(field) && field.automationSettings.trigger !== 'dueDate';
const recipientSet = ids => ids instanceof Set ? ids : new Set(ids ?? []);
const sameValue = (previous, current) => Object.is(previous, current) || JSON.stringify(previous) === JSON.stringify(current);
const fieldRef = (tableId, fieldId) => `${tableId}/${fieldId}`;
const calculatedChangeTypes = new Set(['parentRecord', 'numbering', 'dateInterval', 'duplicateMark', 'accumulation']);
const modificationMetadataTypes = new Set(['updatedAt', 'updatedBy']);
const requiresSavedProjection = field => field?.type === 'formula' || isSmartLookupField(field) || isAutomaticRecordLink(field)
  || Boolean(field?.transformSettings) || calculatedChangeTypes.has(field?.type);

function createSavedProjection(project, readResource, readWps) {
  const resources = new Map(project?.resources?.filter(item => item.type === 'smartTable').map(item => [item.id, item.smartTable]));
  const getResource = readResource ?? (id => resources.get(id));
  const indexes = new WeakMap(), copies = new WeakMap();

  function index(document) {
    if (!indexes.has(document)) {
      const fields = new Map(document.tables.flatMap(table => table.fields.map(field => [fieldRef(table.id, field.id), field])));
      const derived = new Map(smartDerivedFieldOrder(document.tables).map(node => [fieldRef(node.table.id, node.field.id), node]));
      indexes.set(document, { tables: byId(document.tables), fields, derived, available: new Map() });
    }
    return indexes.get(document);
  }

  function available(document, ref) {
    const info = index(document);
    if (info.available.has(ref)) return info.available.get(ref);
    const field = info.fields.get(ref), node = info.derived.get(ref);
    // Revisiting a field means a cross-document dependency is circular.
    info.available.set(ref, false);
    if (!field || field.type === 'personInfoResult' || field.recordLinkSettings?.sourceDeleted || field.lookupSettings?.sourceDeleted) return false;
    const settings = (node?.link ?? field).recordLinkSettings;
    if (settings) {
      const { sourceResourceId, wpsSource, tableId, viewId } = settings;
      const source = wpsSource ? readWps?.(sourceResourceId, wpsSource) : sourceResourceId ? getResource(sourceResourceId) : document;
      if (sourceResourceId || isAutomaticRecordLink(field)) {
        const target = source && index(source).tables.get(tableId);
        if (!target) return false;
        const view = viewId === undefined ? undefined : target.views.find(item => item.id === viewId);
        if (isAutomaticRecordLink(field) && viewId !== undefined && !supportsSmartAutomaticLinkView(view)) return false;
        if (sourceResourceId) {
          const targetFields = isSmartLookupField(field)
            ? [field.lookupSettings.targetFieldId, ...(field.lookupSettings.rules ?? []).map(rule => rule.targetFieldId)]
            : field.type === 'textReplace' ? [smartRecordLinkTitleField(target)?.id]
            : isAutomaticRecordLink(field) ? [...(settings.rules ?? []).map(rule => rule.targetFieldId), ...smartRelationViewFieldIds(view)] : [];
          if (targetFields.some(id => !available(source, fieldRef(tableId, id)))) return false;
        }
      }
    }
    if (node?.refs.some(dependency => !available(document, dependency))) return false;
    info.available.set(ref, true);
    return true;
  }

  function savedCopy(document) {
    if (!copies.has(document)) {
      const copy = { ...document, tables: document.tables.slice() };
      copies.set(document, setSmartRelationSources(copy, resolveResource, readWps && resolveWps));
    }
    return copies.get(document);
  }
  function resolveResource(id) {
    const source = getResource(id);
    return source && savedCopy(source);
  }
  function resolveWps(id, reference) {
    const source = readWps(id, reference);
    return source && savedCopy(source);
  }

  return {
    available(document, tableId, fieldId) { return available(document, fieldRef(tableId, fieldId)); },
    records(document, table, now) {
      return byId(projectSmartRecords(savedCopy(document), table, now, { validateRows: false }));
    },
  };
}

export function smartAutomationUnavailableFields(document, table) {
  const unavailableByRule = new Map();
  const rules = table.fields.filter(field => field.type === 'automation');
  if (!rules.length) return unavailableByRule;
  const fields = byId(table.fields);
  const readResource = smartRelationSourceResolver(document), readWps = smartWpsRelationSourceResolver(document);
  const local = createSavedProjection(undefined, readResource);
  const wpsLinks = wpsSourceWatchLinks(document);
  const cloudProjections = new Map();
  for (const field of rules) {
    const { trigger, triggerFieldId, triggerFieldIds = [triggerFieldId], conditions = [] } = field.automationSettings;
    const conditionIds = conditions.map(({ fieldId }) => fieldId);
    const updatedIds = trigger === 'updated' ? triggerFieldIds : [];
    const monitored = new Set(conditionIds);
    for (const id of updatedIds) {
      const watched = fields.get(id);
      if (requiresSavedProjection(watched) && (watched.type !== 'formula' || wpsLinks.has(fieldRef(table.id, id)))) monitored.add(id);
    }
    const unavailable = new Set([...monitored].filter(id => !local.available(document, table.id, id)));
    if (!unavailable.size) continue;
    for (const id of updatedIds) {
      const required = readWps && wpsRuleSources(wpsLinks, table.id, id, conditions);
      if (!required?.size) continue;
      const key = JSON.stringify([...required.keys()].sort());
      if (!cloudProjections.has(key)) {
        cloudProjections.set(key, createSavedProjection(undefined, readResource,
          (sourceId, reference) => required.has(sourceId) ? readWps(sourceId, reference) : undefined));
      }
      const cloud = cloudProjections.get(key);
      if (![id, ...conditionIds].every(fieldId => cloud.available(document, table.id, fieldId))) continue;
      unavailable.delete(id);
      for (const fieldId of conditionIds) unavailable.delete(fieldId);
    }
    if (unavailable.size) unavailableByRule.set(field.id, unavailable);
  }
  return unavailableByRule;
}

function createSavedRuleAvailability(document, projection) {
  let wpsLinks;
  return (tableId, field, conditions) => {
    // WPS-dependent formulas are compared by the authorized source observer.
    const needsAvailableSource = requiresSavedProjection(field) && (field.type !== 'formula'
      || (wpsLinks ??= wpsSourceWatchLinks(document)).has(fieldRef(tableId, field.id)));
    if (!needsAvailableSource && !conditions?.length) return true;
    // An unavailable value must not turn into a match for a saved "is empty" condition.
    return (!needsAvailableSource || projection.available(document, tableId, field.id))
      && !conditions?.some(({ fieldId }) => !projection.available(document, tableId, fieldId));
  };
}

export function resolveSmartAutomationDocument(project, sourceId) {
  if (!project || typeof sourceId !== 'string') return undefined;
  const [kind, id, blockId, extra] = sourceId.split(':');
  if (!id || extra !== undefined) return undefined;
  if (kind === 'resource' && blockId === undefined) {
    return project.resources?.find(item => item.id === id && item.type === 'smartTable')?.smartTable;
  }
  if (!blockId) return undefined;
  const block = kind === 'page'
    ? project.pages?.find(item => item.id === id && !item.archived)?.blocks?.find(item => item.id === blockId)
    : kind === 'home' ? project.home?.modules?.find(item => item.id === id && item.type === 'content')?.block : undefined;
  if (block?.id === blockId && block.type === 'smartTable' && block.smartTable && !block.resourceId) return block.smartTable;
}

export function smartAutomationDocumentOperations(project, sourceId, before, after) {
  const [kind, id, blockId] = sourceId.split(':');
  if (kind === 'resource') return [{ kind:'resource:update', resourceId:id, patch:{ smartTable:after }, expected:{ smartTable:before } }];
  if (kind === 'page') return [{ kind:'block:update', pageId:id, id:blockId, patch:{ smartTable:after }, expected:{ smartTable:before } }];
  const home = structuredClone(project.home);
  home.modules.find(module => module.id === id).block.smartTable = after;
  return [{ kind:'home:replace', home, expected:project.home }];
}

function* smartAutomationDocuments(project) {
  // Referenced blocks and standalone pages share the canonical resource's settings and rows.
  for (const resource of project?.resources ?? []) if (resource.type === 'smartTable') {
    yield [`resource:${resource.id}`, resource.smartTable];
  }
  for (const page of project?.pages ?? []) if (!page.archived) {
    for (const block of page.blocks ?? []) if (block.type === 'smartTable' && block.smartTable && !block.resourceId) {
      yield [`page:${page.id}:${block.id}`, block.smartTable];
    }
  }
  for (const module of project?.home?.modules ?? []) {
    const block = module.block;
    if (module.type === 'content' && block?.type === 'smartTable' && block.smartTable && !block.resourceId) {
      yield [`home:${module.id}:${block.id}`, block.smartTable];
    }
  }
}

export function hasSmartAutomationDue(project) {
  for (const [, document] of smartAutomationDocuments(project)) {
    if (document.tables.some(table => table.fields.some(due))) return true;
  }
  return false;
}

function appendTableEvents(events, sourceId, document, table, rules, recipients, now, projection, findTime, { storedTitleOnly = false } = {}) {
  const fieldsById = byId(table.fields);
  const titleField = smartParentTitleField(table);
  let savedProjection;
  const projectedRecord = id => (savedProjection ??= projection.records(document, table, now)).get(id);
  for (const rule of rules) {
    const settings = rule.automationSettings;
    const { trigger, conditions } = settings;
    for (const record of table.records) {
      const contacts = recipients?.has(SMART_AUTOMATION_PROJECT_INBOX) ? [SMART_AUTOMATION_PROJECT_INBOX]
        : [...smartAutomationRecipientIds(record.values, settings)].filter(id => !recipients || recipients.has(id));
      if (!contacts.length) continue;
      const atMs = findTime(settings, record, projectedRecord);
      if (atMs === null) continue;

      const displayRecord = conditions?.length || !storedTitleOnly && titleField && !isTrackableSmartField(titleField)
        ? projectedRecord(record.id) : record;
      if (conditions?.some(condition => displayRecord.issues?.some(issue => issue.fieldId === condition.fieldId)
        || !matchesSmartCondition(displayRecord.values[condition.fieldId], condition, fieldsById.get(condition.fieldId)))) continue;
      const titleRecord = storedTitleOnly ? record : displayRecord;
      const recordTitle = (titleField && formatSmartValue(titleField, titleRecord.values[titleField.id]).trim()) || record.id;
      for (const recipientId of contacts) {
        events.push({
          recipientId, trigger, atMs, sourceId, tableId: table.id, recordId: record.id, fieldId: rule.id,
          tableTitle: table.title, fieldTitle: rule.title, recordTitle,
        });
      }
    }
  }
}

function wpsSourceWatchLinks(document) {
  const links = new Map();
  for (const table of document.tables) for (const field of table.fields) {
    const { recordLinkSettings: settings } = field;
    if (field.type === 'recordLink' && settings?.wpsSource && !settings.sourceDeleted) {
      links.set(fieldRef(table.id, field.id), new Map([[{ table, field }, false]]));
    }
  }
  if (!links.size) return links;
  for (const { table, field, refs, formula, link } of smartDerivedFieldOrder(document.tables)) {
    if (!requiresSavedProjection(field)) continue;
    const id = fieldRef(table.id, field.id);
    const dependencies = new Map(links.get(id));
    const columns = new Set(formula?.columns.map(ref => fieldRef(ref.tableId ?? table.id, ref.fieldId)));
    const rowLocal = formula || isSmartLookupField(field) && link?.recordLinkSettings?.sourceResourceId
      || isAutomaticRecordLink(field) && field.recordLinkSettings.sourceResourceId;
    for (const ref of refs) for (const [dependency, allRows] of links.get(ref) ?? []) {
      // Column reads and joins can use another row's manual links.
      dependencies.set(dependency, Boolean(allRows || dependencies.get(dependency) || dependency.table !== table
        || !rowLocal || columns.has(ref)));
    }
    if (dependencies.size) links.set(id, dependencies);
  }
  return links;
}

function wpsRuleSources(links, tableId, triggerId, conditions = []) {
  const sources = new Map();
  function add(fieldId) {
    for (const { field } of links.get(fieldRef(tableId, fieldId))?.keys() ?? []) {
      const { sourceResourceId, wpsSource } = field.recordLinkSettings;
      sources.set(sourceResourceId, wpsSource);
    }
  }
  add(triggerId);
  if (sources.size) for (const { fieldId } of conditions) add(fieldId);
  return sources;
}

function* wpsSourceWatchTables(project, { includePaused = false } = {}) {
  for (const [sourceId, document] of smartAutomationDocuments(project)) {
    const sources = wpsSourceWatchLinks(document);
    if (!sources.size) continue;
    for (const table of document.tables) {
      const watched = new Map();
      const rules = table.fields.filter(field => {
        if (field.type !== 'automation' || field.automationSettings.trigger !== 'updated'
          || (!includePaused && !enabled(field))) return false;
        const settings = field.automationSettings;
        const paths = (settings.triggerFieldIds ?? [settings.triggerFieldId])
          .map(id => ({ id, required:wpsRuleSources(sources, table.id, id, settings.conditions) }))
          .filter(path => path.required.size);
        if (!paths.length) return false;
        watched.set(settings, paths);
        return true;
      });
      if (rules.length) yield { sourceId, document, table, sources, rules, watched };
    }
  }
}

export function smartAutomationWpsSourceGroups(project, sourceId, options) {
  const groups = new Map();
  for (const { watched } of wpsSourceWatchTables(project, options)) for (const paths of watched.values()) for (const { required } of paths) {
    if (sourceId !== undefined && !required.has(sourceId)) continue;
    const ids = [...required.keys()].sort();
    groups.set(JSON.stringify(ids), ids.map(id => ({ id, wpsSource:required.get(id) })));
  }
  return [...groups.values()];
}

export function hasSmartAutomationWpsSourceWatch(project, sourceId) {
  return smartAutomationWpsSourceGroups(project, sourceId).length > 0;
}

function sameWpsSourceGroup(required, sources) {
  return required.size === sources.size && [...required.keys()].every(id => sources.has(id));
}

export function smartAutomationWpsSourceInputs(project, sourceIds) {
  const sources = new Set(sourceIds);
  const documents = new Map(smartAutomationDocuments(project));
  const inputs = new Map();
  function include(id) {
    if (inputs.has(id)) return;
    const document = documents.get(id);
    inputs.set(id, document);
    for (const table of document?.tables ?? []) for (const field of table.fields) {
      const settings = field.recordLinkSettings;
      if (settings?.sourceResourceId && !settings.wpsSource && !settings.sourceDeleted) {
        include('resource:' + settings.sourceResourceId);
      }
    }
  }
  for (const { sourceId, watched } of wpsSourceWatchTables(project)) {
    if ([...watched.values()].some(paths => paths.some(({ required }) => sameWpsSourceGroup(required, sources)))) {
      include(sourceId);
    }
  }
  return [...inputs.keys()].sort().map(id => [id, inputs.get(id)]);
}

/** Compare WPS-dependent outputs without retaining the source values. */
export function collectSmartAutomationWpsSourceChanges(project, sourceBatch, {
  titleChanges, previous, fingerprint, now, comparisonTime, recipientIds,
}) {
  const events = [], values = new Map();
  let weight = 0;
  const cloud = byId(sourceBatch);
  const projection = createSavedProjection(project, undefined, id => cloud.get(id)?.document);
  const cloudRows = new Map(sourceBatch.map(({ id, document }) => [id,
    new Map(document.tables.map(table => [table.id, new Set(table.records.map(row => row.id))])),
  ]));
  for (const { sourceId, document, table, sources, rules, watched } of wpsSourceWatchTables(project)) {
    const batchFields = new Map();
    for (const [settings, paths] of watched) {
      const ids = paths.filter(({ required }) => sameWpsSourceGroup(required, cloud))
        .map(path => path.id);
      if (ids.length) batchFields.set(settings, ids);
    }
    if (!batchFields.size) continue;
    const fields = byId(table.fields);
    const changesByField = new Map();
    const readableTables = new Map();
    function linksReadable(fieldId, record) {
      for (const [dependency, allRows] of sources.get(fieldRef(table.id, fieldId)) ?? []) {
        const { field } = dependency;
        if (isAutomaticRecordLink(field)) continue;
        const { sourceResourceId, tableId } = field.recordLinkSettings;
        const visible = cloudRows.get(sourceResourceId)?.get(tableId);
        const readable = row => !row.values[field.id]?.some(id => !visible?.has(id));
        if (!allRows) {
          if (!readable(record)) return false;
        } else {
          if (!readableTables.has(dependency)) readableTables.set(dependency, dependency.table.records.every(readable));
          if (!readableTables.get(dependency)) return false;
        }
      }
      return true;
    }
    let computed;
    for (const id of new Set([...batchFields.values()].flat())) {
      const field = fields.get(id);
      const changed = new Set();
      changesByField.set(id, changed);
      if (field.type === 'recordLink' && !isAutomaticRecordLink(field)) {
        const { sourceResourceId, tableId } = field.recordLinkSettings;
        const renamed = titleChanges.get(sourceResourceId)?.get(tableId);
        if (!renamed) continue;
        for (const record of table.records) {
          if (record.values[id]?.some(linkedId => renamed.has(linkedId))) changed.add(record.id);
        }
        continue;
      }
      if (!projection.available(document, table.id, id)) continue;
      const watchFields = new Set([id]);
      for (const dependency of sources.get(fieldRef(table.id, id)).keys()) {
        if (dependency.table === table) watchFields.add(dependency.field.id);
      }
      computed ??= projection.records(document, table, comparisonTime);
      for (const record of table.records) {
        const result = computed.get(record.id);
        if (result.issues?.some(issue => watchFields.has(issue.fieldId)) || !linksReadable(id, record)) continue;
        const key = JSON.stringify([sourceId, table.id, id, record.id]);
        const digest = fingerprint(result.values[id] ?? null);
        values.set(key, digest);
        weight += key.length + digest.length;
        if (previous?.has(key) && previous.get(key) !== digest) changed.add(record.id);
      }
    }
    const available = createSavedRuleAvailability(document, projection);
    const activeRules = rules.filter(({ automationSettings }) => batchFields.has(automationSettings)
      && available(table.id, undefined, automationSettings.conditions));
    appendTableEvents(events, sourceId, document, table, activeRules, recipientIds, now, projection, (settings, record) =>
      batchFields.get(settings).some(id => changesByField.get(id).has(record.id))
      && !settings.conditions?.some(condition => !linksReadable(condition.fieldId, record)) ? now : null,
    { storedTitleOnly:true });
  }
  return { events, values, weight };
}

function appendDocumentChanges(events, sourceId, before, after, recipients, now, beforeProjection, afterProjection, tableId) {
  if (!before || before === after && (beforeProjection === afterProjection
    || !after.tables.some(table => table.fields.some(field => field.recordLinkSettings?.sourceResourceId && !field.recordLinkSettings.wpsSource)))) return;
  const oldTables = byId(before.tables);
  const availableBefore = createSavedRuleAvailability(before, beforeProjection);
  const availableAfter = createSavedRuleAvailability(after, afterProjection);
  for (const table of after.tables) {
    const oldTable = oldTables.get(table.id);
    if (!oldTable) continue;
    const oldFields = byId(oldTable.fields);
    const fields = byId(table.fields);
    const metadataScopes = new Map();
    const sourcesByRule = new Map();
    const inDraftTable = tableId === undefined || table.id === tableId;
    for (const field of table.fields) {
      if (!changeRule(field)) continue;
      const settings = field.automationSettings;
      if (!sameValue(oldFields.get(field.id)?.automationSettings, settings)) continue;
      const { triggerFieldId, triggerFieldIds = [triggerFieldId], conditions } = settings;
      const sources = triggerFieldIds.filter(id => {
        const current = fields.get(id), previous = oldFields.get(id);
        if (!current || previous?.type !== current.type
          || (isAutomaticRecordLink(current) !== isAutomaticRecordLink(previous))
          || (isAutomaticRecordLink(current) && !sameValue(previous.recordLinkSettings, current.recordLinkSettings))
          || !availableBefore(table.id, previous, conditions) || !availableAfter(table.id, current, conditions)) return false;
        if (current.type === 'formula' && beforeProjection !== afterProjection
          && beforeProjection.available(before, table.id, id) !== afterProjection.available(after, table.id, id)) return false;
        if (modificationMetadataTypes.has(current.type)) {
          if (!sameValue(previous.trackedFieldIds, current.trackedFieldIds)) return false;
          const { trackedFieldIds } = current;
          metadataScopes.set(id, trackedFieldIds === undefined ? null : new Set(trackedFieldIds));
        }
        // A calculated result can change after an edit in a different local table.
        return requiresSavedProjection(current) || (inDraftTable && oldTable !== table);
      });
      if (sources.length) sourcesByRule.set(settings, sources);
    }
    const rules = table.fields.filter(field => sourcesByRule.has(field.automationSettings));
    if (!rules.length) continue;
    const oldRows = byId(oldTable.records);
    let oldProjection;
    appendTableEvents(events, sourceId, after, table, rules, recipients, now, afterProjection, (settings, record, projectedRecord) => {
      const old = oldRows.get(record.id);
      if (!old) return null;
      const changed = sourcesByRule.get(settings).some(id => {
        const field = fields.get(id);
        if (requiresSavedProjection(field)) {
          oldProjection ??= beforeProjection.records(before, oldTable, now);
          const previous = oldProjection.get(record.id), current = projectedRecord(record.id);
          if (previous.issues?.some(issue => issue.fieldId === id) || current.issues?.some(issue => issue.fieldId === id)) return false;
          return !sameValue(previous.values[id], current.values[id]);
        }
        if (metadataScopes.has(id)) {
          const scope = metadataScopes.get(id);
          return !sameValue(smartRecordMetadataValue(old, field.type, scope), smartRecordMetadataValue(record, field.type, scope));
        }
        const previousValue = old.values[id], currentValue = record.values[id];
        return settings.trigger === 'checked'
          ? (previousValue == null || previousValue === false) && currentValue === true
          : !sameValue(previousValue, currentValue);
      });
      return changed ? now : null;
    });
  }
}

export function hasSmartAutomationDraftRules(document, tableId) {
  if (!document.tables.some(table => table.id === tableId)) return false;
  const available = createSavedRuleAvailability(document, createSavedProjection());
  return document.tables.some(table => {
    const fields = byId(table.fields);
    return table.fields.some(field => {
      if (!changeRule(field)) return false;
      const { triggerFieldId, triggerFieldIds = [triggerFieldId], conditions } = field.automationSettings;
      return triggerFieldIds.some(id => {
        const source = fields.get(id);
        return (requiresSavedProjection(source) || table.id === tableId) && available(table.id, source, conditions);
      });
    });
  });
}

/** Draft candidates require an independent authorization check before displaying names. */
export function smartAutomationDraftRecipientIds(before, after, tableId, now, { project, sourceId } = {}) {
  if (typeof tableId !== 'string' || !Number.isFinite(now) || !before?.tables.some(table => table.id === tableId)
    || !after.tables.some(table => table.id === tableId)) return [];
  const events = [];
  if (project && sourceId) {
    if (!resolveSmartAutomationDocument(project, sourceId)) return [];
    const resources = new Map(project.resources?.filter(resource => resource.type === 'smartTable')
      .map(resource => [resource.id, resource.smartTable]));
    const resourceId = sourceId.startsWith('resource:') ? sourceId.slice('resource:'.length) : undefined;
    const beforeProjection = createSavedProjection(undefined, id => id === resourceId ? before : resources.get(id));
    const afterProjection = resourceId ? createSavedProjection(undefined, id => id === resourceId ? after : resources.get(id)) : beforeProjection;
    appendDocumentChanges(events, sourceId, before, after, null, now, beforeProjection, afterProjection, tableId);
    if (resourceId) {
      for (const [id, document] of smartAutomationDocuments(project)) {
        if (id !== sourceId) appendDocumentChanges(events, id, document, document, null, now, beforeProjection, afterProjection);
      }
    }
  } else {
    const projection = createSavedProjection();
    appendDocumentChanges(events, undefined, before, after, null, now, projection, projection, tableId);
  }
  return [...new Set(events.map(event => event.recipientId))];
}

/** Plan events for committed value changes on existing rows with stable, explicitly enabled rules. */
export function collectSmartAutomationChanges(before, after, { now, recipientIds } = {}) {
  const recipients = recipientSet(recipientIds);
  if (!Number.isFinite(now) || !recipients.size || before === after) return [];
  const oldDocuments = new Map(smartAutomationDocuments(before));
  const beforeProjection = createSavedProjection(before), afterProjection = createSavedProjection(after);
  const events = [];
  for (const [sourceId, document] of smartAutomationDocuments(after)) {
    appendDocumentChanges(events, sourceId, oldDocuments.get(sourceId), document, recipients, now, beforeProjection, afterProjection);
  }
  return events;
}

/** Plan scheduled events in (after, through] using Shanghai calendar times. */
export function collectSmartAutomationDue(project, { after, through, recipientIds } = {}) {
  const recipients = recipientSet(recipientIds);
  if (!Number.isFinite(after) || !Number.isFinite(through) || after >= through || !recipients.size) return [];
  const events = [];
  const projection = createSavedProjection(project);
  for (const [sourceId, document] of smartAutomationDocuments(project)) {
    const available = createSavedRuleAvailability(document, projection);
    for (const table of document.tables) {
      const rules = table.fields.filter(field => due(field) && available(table.id, undefined, field.automationSettings.conditions));
      if (!rules.length) continue;
      appendTableEvents(events, sourceId, document, table, rules, recipients, through, projection, (settings, record) => {
        const date = smartAutomationScheduledDate(record.values[settings.triggerFieldId], settings);
        if (!date) return null;
        const atMs = Date.parse(`${date.day}T${date.time || '00:00:00'}+08:00`);
        return atMs > after && atMs <= through ? atMs : null;
      });
    }
  }
  return events;
}
