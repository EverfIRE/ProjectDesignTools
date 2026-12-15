import { SMART_DOCUMENT_LIMITS } from '../public/core/smart-document.js';
import { SMART_FORM_OUTPUT_LIMIT } from '../public/core/smart-form-outputs.js';

export const SMART_FORM_SHARE_ID = /^sf_[a-f0-9]{48}$/u;
export const SMART_FORM_AUDIENCES = ['project', 'company', 'anyone'];
export const SMART_FORM_PUBLICATION_LIMIT = 128;
export const SMART_FORM_RECEIPT_LIMIT = 8192;
export const SMART_FORM_STATE_BYTES = 2 * 1024 * 1024;
const identifier = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/u;
const smartIdentifier = /^[A-Za-z0-9_-]{1,64}$/u;
const digest = /^[a-f0-9]{64}$/u;
const reservedIdentifiers = new Set(['__proto__', 'constructor', 'prototype']);
export const isSmartFormId = value => typeof value === 'string' && smartIdentifier.test(value) && !reservedIdentifiers.has(value);

function requireValue(condition) {
  if (!condition) throw Error('智能表格表单发布配置无效');
}

export function smartFormScheduleDate(value) {
  if (value === undefined) return undefined;
  requireValue(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(value) && Number.isFinite(Date.parse(value)));
  const normalized = new Date(value).toISOString();
  requireValue(value === normalized || value === normalized.replace('.000Z', 'Z'));
  return normalized;
}

export function smartFormPublicationSettings(input) {
  const { paused = false, startsAt, endsAt, maxResponses, title, description, questionIds, requiredIds, outputFieldIds } = input;
  const start = smartFormScheduleDate(startsAt);
  const end = smartFormScheduleDate(endsAt);
  requireValue(!start || !end || start < end);
  requireValue(typeof paused === 'boolean');
  requireValue(maxResponses === undefined || Number.isSafeInteger(maxResponses) && maxResponses > 0 && maxResponses <= SMART_FORM_RECEIPT_LIMIT);
  requireValue(title === undefined || typeof title === 'string' && title.trim().length && title.length <= SMART_DOCUMENT_LIMITS.title);
  requireValue(description === undefined || typeof description === 'string' && description.length <= SMART_DOCUMENT_LIMITS.text);
  for (const ids of [questionIds, requiredIds]) {
    requireValue(ids === undefined || Array.isArray(ids) && ids.length <= SMART_DOCUMENT_LIMITS.fields
      && ids.every(isSmartFormId) && new Set(ids).size === ids.length);
  }
  requireValue(outputFieldIds === undefined || Array.isArray(outputFieldIds) && outputFieldIds.length <= SMART_FORM_OUTPUT_LIMIT
    && outputFieldIds.every(isSmartFormId) && new Set(outputFieldIds).size === outputFieldIds.length);
  return { paused, ...(start ? { startsAt:start } : {}), ...(end ? { endsAt:end } : {}),
    ...(maxResponses === undefined ? {} : { maxResponses }),
    ...(title === undefined ? {} : { title:title.trim() }), ...(description === undefined ? {} : { description:description.trim() }),
    ...(questionIds === undefined ? {} : { questionIds:[...questionIds] }), ...(requiredIds === undefined ? {} : { requiredIds:[...requiredIds] }),
    ...(outputFieldIds === undefined ? {} : { outputFieldIds:[...outputFieldIds] }),
  };
}

export function normalizeSmartFormPublications(value, accessRevision) {
  requireValue(Array.isArray(value) && value.length <= SMART_FORM_PUBLICATION_LIMIT
    && Buffer.byteLength(JSON.stringify(value)) <= SMART_FORM_STATE_BYTES);
  const shares = new Set(), targets = new Set();
  let receiptCount = 0;
  return value.map(item => {
    requireValue(item && typeof item === 'object' && !Array.isArray(item));
    const { resourceId, tableId, viewId, shareId, audience, receipts, accessRevision:epoch, outputBindingsRevision, linkBindingsRevision } = item;
    requireValue(typeof resourceId === 'string' && identifier.test(resourceId) && isSmartFormId(tableId) && isSmartFormId(viewId));
    requireValue(typeof shareId === 'string' && SMART_FORM_SHARE_ID.test(shareId) && !shares.has(shareId));
    requireValue(SMART_FORM_AUDIENCES.includes(audience) && Number.isSafeInteger(epoch) && epoch >= 0 && epoch <= accessRevision);
    const target = JSON.stringify([resourceId, tableId, viewId]);
    requireValue(!targets.has(target) && Array.isArray(receipts));
    receiptCount += receipts.length;
    requireValue(receiptCount <= SMART_FORM_RECEIPT_LIMIT);
    const receiptIds = new Set();
    const cleanReceipts = receipts.map(receipt => {
      requireValue(receipt && typeof receipt.id === 'string' && digest.test(receipt.id) && !receiptIds.has(receipt.id)
        && typeof receipt.payload === 'string' && digest.test(receipt.payload));
      receiptIds.add(receipt.id);
      return { id:receipt.id, payload:receipt.payload };
    });
    shares.add(shareId);
    targets.add(target);
    const settings = smartFormPublicationSettings(item);
    requireValue(settings.questionIds?.length);
    requireValue(settings.outputFieldIds?.length ? typeof outputBindingsRevision === 'string' && digest.test(outputBindingsRevision)
      : outputBindingsRevision === undefined);
    requireValue(linkBindingsRevision === undefined || typeof linkBindingsRevision === 'string' && digest.test(linkBindingsRevision));
    return { resourceId, tableId, viewId, shareId, audience, accessRevision:epoch, ...settings,
      ...(outputBindingsRevision === undefined ? {} : { outputBindingsRevision }),
      ...(linkBindingsRevision === undefined ? {} : { linkBindingsRevision }), receipts:cleanReceipts };
  });
}
