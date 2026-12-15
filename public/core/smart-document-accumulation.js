import { smartDuplicateMarkIndexValue as readIndex } from './smart-document-duplicate-mark.js';

export const isSmartAccumulationValue = field => ['number', 'currency'].includes(field?.type);
export const isSmartAccumulationIndex = field => ['date', 'createdAt'].includes(field?.type)
  || field?.type === 'numbering' && (!field.numberingFormat || field.numberingFormat.mode === 'simple');
export const isSmartAccumulationGroup = field => ['text', 'longText', 'select'].includes(field?.type);

function splitDecimal(value) {
  if (!Number.isFinite(value)) return null;
  const [mantissa, exponent = '0'] = String(value).split('e');
  const [integer, fraction = ''] = mantissa.split('.');
  return { coefficient: BigInt(integer + fraction), exponent: Number(exponent) - fraction.length };
}

const add = (earlier, amount) => earlier === null ? amount : amount === null ? earlier : earlier + amount;

function groupBy(rows, keyOf) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (groups.has(key)) groups.get(key).push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

function ascendingBuckets(rows, keyOf) {
  return [...groupBy(rows, keyOf)].sort(([left], [right]) => {
    if (left === right) return 0;
    if (left === null) return 1;
    if (right === null) return -1;
    return left < right ? -1 : 1;
  });
}

export function calculateSmartAccumulation(records, fields, numbering, settings) {
  const { valueFieldId, indexFieldId, groupFieldId, secondaryIndexFieldId } = settings;
  const primaryField = fields.get(indexFieldId), secondaryField = fields.get(secondaryIndexFieldId);
  const decimals = records.map(record => splitDecimal(record.values[valueFieldId]));
  // Sum in decimal units so each published prefix rounds only once.
  const exponent = decimals.reduce((minimum, item) => item ? Math.min(minimum, item.exponent) : minimum, 0);
  const results = new Map(), indexed = [];
  const publish = (id, total) => {
    const value = total === null ? null : Number(`${total}e${exponent}`);
    results.set(id, value === null || Number.isFinite(value) ? value : undefined);
  };
  for (const [position, record] of records.entries()) {
    const decimal = decimals[position];
    const amount = decimal ? decimal.coefficient * 10n ** BigInt(decimal.exponent - exponent) : null;
    const primary = readIndex(record, primaryField, numbering);
    if (primary === null) {
      publish(record.id, amount);
      continue;
    }
    indexed.push({ id: record.id, amount, primary, group: groupFieldId === undefined ? null : record.values[groupFieldId] ?? null,
      secondary: secondaryField ? readIndex(record, secondaryField, numbering) : null });
  }
  for (const group of groupBy(indexed, row => row.group).values()) {
    let earlierPrimary = null;
    for (const [, peers] of ascendingBuckets(group, row => row.primary)) {
      let earlierSecondary = null, primarySubtotal = null;
      for (const [secondary, tied] of ascendingBuckets(peers, row => row.secondary)) {
        const prefix = secondary === null ? earlierPrimary : add(earlierPrimary, earlierSecondary);
        let subtotal = null;
        for (const { id, amount } of tied) {
          publish(id, add(prefix, amount));
          subtotal = add(subtotal, amount);
        }
        // Rows sharing both indexes are peers. Only later keys include their subtotal.
        if (secondary !== null) earlierSecondary = add(earlierSecondary, subtotal);
        primarySubtotal = add(primarySubtotal, subtotal);
      }
      earlierPrimary = add(earlierPrimary, primarySubtotal);
    }
  }
  return results;
}
