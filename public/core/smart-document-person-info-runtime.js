import { SMART_PERSON_INFO_PARTS, smartPersonInfoContactId } from './smart-document-person-info.js';

const directoryByTables = new WeakMap();
const tablesOf = document => Array.isArray(document) ? document : document?.tables;

// Directory results belong to the live authorized session, outside the saved document.
export function setSmartPersonInfo(document, value) {
  const tables = tablesOf(document);
  if (Array.isArray(tables)) {
    if (typeof value === 'function') directoryByTables.set(tables, value);
    else directoryByTables.delete(tables);
  }
  return document;
}

export function copySmartPersonInfo(input, output) {
  return setSmartPersonInfo(output, directoryByTables.get(tablesOf(input)));
}

export function projectedSmartPersonInfo(document, resultField, sourceField, record) {
  const contactId = smartPersonInfoContactId(sourceField, record);
  const value = contactId && directoryByTables.get(tablesOf(document))?.(contactId, resultField.personInfoOutputSettings.part);
  return typeof value === 'string' && value ? value : null;
}

export function smartPersonInfoRequests(document, resolveRelationSource) {
  const contactParts = new Map(), seen = new Set();
  function scan(current) {
    if (!current || seen.has(current.tables)) return;
    seen.add(current.tables);
    for (const table of current.tables) {
      const fields = new Map(table.fields.map(field => [field.id, field]));
      const sourceParts = new Map();
      for (const field of table.fields) {
        const resourceId = field.recordLinkSettings?.sourceResourceId;
        if (resourceId) scan(resolveRelationSource?.(resourceId));
        if (field.type !== 'personInfoResult') continue;
        const { sourceFieldId, part } = field.personInfoOutputSettings;
        if (!sourceParts.has(sourceFieldId)) sourceParts.set(sourceFieldId, []);
        sourceParts.get(sourceFieldId).push(part);
      }
      for (const [sourceId, parts] of sourceParts) {
        for (const record of table.records) {
          const contactId = smartPersonInfoContactId(fields.get(sourceId), record);
          if (!contactId) continue;
          if (!contactParts.has(contactId)) contactParts.set(contactId, new Set());
          for (const part of parts) contactParts.get(contactId).add(part);
        }
      }
    }
  }
  scan(document);
  return [...contactParts].sort(([a], [b]) => a.localeCompare(b)).map(([contactId, parts]) => ({
    contactId, parts: Object.keys(SMART_PERSON_INFO_PARTS).filter(part => parts.has(part)),
  }));
}
