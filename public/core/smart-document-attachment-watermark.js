import {
  canWatermarkSmartAttachment, normalizeSmartAttachmentWatermarkReceipt, smartAttachmentWatermarkTimeRow,
  SMART_ATTACHMENT_WATERMARK_TITLE_LIMIT, SMART_ATTACHMENT_WATERMARK_VALUE_LIMIT,
} from './smart-document-attachment.js';
import { applySmartDocumentOperations, isAutomaticRecordLink, smartDateTimeInShanghai } from './smart-document.js';
import { formatSmartValue, projectSmartRecordDraft, projectSmartRecords } from './smart-document-query.js';
import { parseSmartInput, smartReadOnlyTypes } from './smart-document-editor-state.js';

function snapshotText(value, limit) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, limit).replace(/[\uD800-\uDBFF]$/, '');
}

export function prepareSmartAttachmentWatermark(document, table, field, { recordId, rawValues, actor, actorContact, now = new Date().toISOString() }) {
  const settings = field.attachmentSettings?.watermark;
  if (!settings) return undefined;
  const time = smartDateTimeInShanghai(now);
  const context = { actor, actorContact, now };
  const fields = new Map(table.fields.map(item => [item.id, item]));
  const references = settings.fields.filter(entry => entry.type === 'field').map(entry => fields.get(entry.fieldId)).filter(Boolean);
  const parsed = {};
  const invalid = {};
  for (const [id, value] of Object.entries(rawValues ?? {})) {
    const target = fields.get(id);
    if (!target || smartReadOnlyTypes.has(target.type) || isAutomaticRecordLink(target)) continue;
    try { parsed[id] = parseSmartInput(target, value); }
    catch { if (typeof value === 'string') invalid[id] = value; }
  }
  let values = recordId ? table.records.find(record => record.id === recordId)?.values : Object.fromEntries(references.map(reference => [
    reference.id, reference.dateDefault === 'recordCreated' ? time
      : reference.contactDefault === 'recordCreator' && actorContact ? [actorContact] : reference.defaultValue,
  ]));
  if (references.some(reference => smartReadOnlyTypes.has(reference.type) || isAutomaticRecordLink(reference))) {
    if (recordId) {
      let projected = document;
      try {
        if (Object.keys(parsed).length) projected = applySmartDocumentOperations(document, [{
          type: 'record:update', tableId: table.id, recordId, values: parsed,
        }], context);
      } catch { /* Invalid drafts are retained independently from computed values. */ }
      const source = projected.tables.find(item => item.id === table.id);
      values = projectSmartRecords(projected, source, Date.parse(now)).find(record => record.id === recordId)?.values ?? values;
    } else {
      try { values = projectSmartRecordDraft(document, table.id, parsed, context).record.values; }
      catch { /* A partially filled form can still capture its typed inputs. */ }
    }
  }
  const rows = settings.fields.flatMap(entry => {
    if (entry.type === 'time') return [smartAttachmentWatermarkTimeRow(settings.preset, '上传时间', time)];
    if (entry.type === 'uploader') return [{ label: '上传人', value: snapshotText(actorContact?.name || actor, SMART_ATTACHMENT_WATERMARK_VALUE_LIMIT) }];
    const target = fields.get(entry.fieldId);
    if (!target) return [];
    const label = snapshotText(target.title, SMART_ATTACHMENT_WATERMARK_TITLE_LIMIT).trim();
    const actual = Object.hasOwn(parsed, target.id) ? parsed[target.id] : values?.[target.id];
    const value = Object.hasOwn(invalid, target.id) ? invalid[target.id] : formatSmartValue(target, actual);
    return [{ label, value: snapshotText(value, SMART_ATTACHMENT_WATERMARK_VALUE_LIMIT) }];
  });
  const watermark = normalizeSmartAttachmentWatermarkReceipt({
    title: settings.title, rows, background: settings.background, opacity: settings.opacity,
    ...(settings.fontSize ? { fontSize: settings.fontSize } : {}), ...(settings.logo ? { logo: settings.logo } : {}),
  });
  return asset => canWatermarkSmartAttachment(asset) ? { ...asset, watermark } : asset;
}
