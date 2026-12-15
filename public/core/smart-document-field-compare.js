import { smartHyperlinkAddress } from './smart-document-hyperlink.js';
import { plainSmartRichText } from './smart-document-rich-text.js';

const blank = value => value == null || value === '' || Array.isArray(value) && value.length === 0;
const sorted = values => [...values].sort();
const numericTypes = new Set(['number', 'currency', 'percent', 'progress', 'rating', 'accumulation', 'dateInterval', 'fieldCount']);
const blankNumeric = (field, value) => blank(value) && numericTypes.has(field?.type);

function comparisonKey(field, value, tableId) {
  if (blank(value)) return null;
  switch (field.type) {
    case 'recordLink':
      return ['recordLink', field.recordLinkSettings?.sourceResourceId ?? null,
        field.recordLinkSettings?.tableId ?? tableId, sorted(value)];
    case 'contact':
      return ['person', sorted(value.map(person => person.id))];
    case 'createdBy':
    case 'updatedBy':
      return typeof value === 'string' ? ['legacyPerson', value] : ['person', [value.id]];
    case 'department':
      return ['department', sorted(value.map(department => department.id))];
    case 'attachment':
      return ['attachment', sorted(value.map(file => file.url))];
    case 'multiSelect':
      return ['multiSelect', sorted(value)];
    case 'url':
      return ['url', smartHyperlinkAddress(value)];
    case 'richText':
      return ['string', plainSmartRichText(value)];
    case 'date':
    case 'time':
      return [field.type, value];
    case 'createdAt':
    case 'updatedAt':
      return ['timestamp', value];
    default:
      return [typeof value === 'object' ? field.type : typeof value, value];
  }
}

/** Compares normalized cell values using the identities of any linked entities. */
export function smartFieldValuesEqual(leftField, leftValue, rightField, rightValue, tableId) {
  if (leftValue === 0 && blankNumeric(rightField, rightValue) || rightValue === 0 && blankNumeric(leftField, leftValue)) return true;
  return JSON.stringify(comparisonKey(leftField, leftValue, tableId))
    === JSON.stringify(comparisonKey(rightField, rightValue, tableId));
}
