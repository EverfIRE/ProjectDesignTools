import { createHash, randomBytes } from 'node:crypto';
import { smartAutomationContactId } from '../public/core/smart-document-contact-actor.js';
import { collectSmartAutomationChanges, collectSmartAutomationDue, collectSmartAutomationWpsSourceChanges,
  hasSmartAutomationDue, resolveSmartAutomationDocument } from '../public/core/smart-document-automation-events.js';
import { SMART_AUTOMATION_PROJECT_INBOX, SMART_AUTOMATION_TRIGGERS } from '../public/core/smart-document-automation.js';
import { smartParentTitleField } from '../public/core/smart-document-parent-record.js';
import { formatSmartValue } from '../public/core/smart-document-query.js';
import { eventNotice, mergeNotices, SMART_NOTIFICATION_ID, SMART_NOTIFICATION_INBOX_LIMIT,
  SMART_NOTIFICATION_PROJECT_LIMIT, SMART_NOTIFICATION_TITLE_LIMIT } from '../public/core/smart-notification-inbox.js';
export { SMART_NOTIFICATION_ID, SMART_NOTIFICATION_INBOX_LIMIT, smartNotificationInbox, markSmartNotificationsRead }
  from '../public/core/smart-notification-inbox.js';

export const CONTACT_REMINDER_ID = /^cr_[a-f0-9]{32}$/;
const CONTACT_REMINDER_DELAY = 5000;
const CONTACT_REMINDER_BATCH_LIMIT = 64;
const CONTACT_REMINDER_TARGET_LIMIT = 256;
const CONTACT_REMINDER_RECIPIENT_LIMIT = 512;
const RECIPIENT_ID = /^wps:[a-f0-9]{64}$/;
const FIELD_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SOURCE_ID = /^(?:resource:[A-Za-z0-9_-]{1,64}|(?:page|home):[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64})$/;
const noticeKeys = new Set(['id','recipientId','sourceId','tableId','recordId','fieldId','tableTitle','fieldTitle','recordTitle','trigger','atMs','readAtMs']);
const stateKeys = new Set(['watermark','notices','pendingContacts','wpsDeliveries']);
const deliveryKeys = new Set(['noticeId','accessRevision','assignment','issuerId']);
const assignmentHash = /^[a-f0-9]{64}$/u;
const targetKeys = new Set(['sourceId','tableId','recordId','fieldId','recipientIds']);
const batchKeys = new Set(['batchId','issuerId','cancelUntil','targets','wpsAccessRevision']);
const validTime = value => Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000;
const validString = (value, pattern) => typeof value === 'string' && pattern.test(value);
const validTitle = value => typeof value === 'string' && value.length <= SMART_NOTIFICATION_TITLE_LIMIT && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value);
const plainObject = value => value !== null && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const duePresence = new WeakMap();

function hasDue(project) {
  if (!duePresence.has(project)) duePresence.set(project, hasSmartAutomationDue(project));
  return duePresence.get(project);
}

export function smartNotificationRecipients(record, { editorsOnly = false } = {}) {
  const policy = record.wpsAccess;
  if (record.accessMode !== 'wps' || !policy) return [];
  const members = policy.members.filter(account => ['editor','manager'].includes(account.role) || (!editorsOnly && ['reader','downloader'].includes(account.role)));
  return [policy.owner, ...members].map(account => {
    const identity = { appId:policy.appId, companyId:account.companyId, userId:account.userId };
    return { id:smartAutomationContactId(identity), identity };
  });
}

const notificationRecipientIds = record => record.accessMode === 'wps'
  ? smartNotificationRecipients(record).map(item => item.id) : [SMART_AUTOMATION_PROJECT_INBOX];

export function normalizeContactReminderIntents(value) {
  const invalid = () => Object.assign(Error('联系人提醒的字段、记录或接收人无效'), { code:'INVALID_CONTACT_REMINDERS' });
  if (!Array.isArray(value) || value.length > CONTACT_REMINDER_TARGET_LIMIT) throw invalid();
  let recipientCount = 0;
  const cells = new Map();
  for (const target of value) {
    if (!plainObject(target) || Object.keys(target).some(key => !targetKeys.has(key)) || !validString(target.sourceId, SOURCE_ID)
      || ![target.tableId,target.recordId,target.fieldId].every(id => validString(id, FIELD_ID)) || !Array.isArray(target.recipientIds)
      || !target.recipientIds.length || target.recipientIds.length + recipientCount > CONTACT_REMINDER_RECIPIENT_LIMIT
      || !target.recipientIds.every(id => validString(id, RECIPIENT_ID))) throw invalid();
    recipientCount += target.recipientIds.length;
    const key = JSON.stringify([target.sourceId,target.tableId,target.recordId,target.fieldId]);
    const previous = cells.get(key);
    cells.set(key, { ...target, recipientIds:[...new Set([...(previous?.recipientIds ?? []), ...target.recipientIds])] });
  }
  return [...cells.values()];
}

function normalizePendingContacts(value) {
  if (!Array.isArray(value) || value.length > CONTACT_REMINDER_BATCH_LIMIT) throw Error('待发送的联系人提醒数据无效');
  const ids = new Set();
  return value.map(batch => {
    if (!plainObject(batch) || Object.keys(batch).some(key => !batchKeys.has(key)) || !validString(batch.batchId, CONTACT_REMINDER_ID)
      || !validString(batch.issuerId, RECIPIENT_ID) || !validTime(batch.cancelUntil) || ids.has(batch.batchId)
      || batch.wpsAccessRevision !== undefined && (!Number.isSafeInteger(batch.wpsAccessRevision) || batch.wpsAccessRevision < 0)) {
      throw Error('待发送的联系人提醒数据无效');
    }
    const targets = normalizeContactReminderIntents(batch.targets);
    if (!targets.length) throw Error('待发送的联系人提醒缺少接收人');
    ids.add(batch.batchId);
    return { ...batch, targets };
  });
}

function withPendingContacts(state, pendingContacts) {
  const { pendingContacts:_, ...base } = state;
  return pendingContacts.length ? { ...base, pendingContacts } : base;
}

export function normalizeSmartNotifications(value, { projectInbox = false } = {}) {
  if (!plainObject(value) || Object.keys(value).some(key => !stateKeys.has(key)) || !validTime(value.watermark)
    || (projectInbox && (value.pendingContacts !== undefined || value.wpsDeliveries !== undefined))
    || !Array.isArray(value.notices) || value.notices.length > SMART_NOTIFICATION_PROJECT_LIMIT) throw Error('智能表格通知数据无效');
  const ids = new Set(), counts = new Map();
  const notices = value.notices.map(notice => {
    if (!plainObject(notice) || Object.keys(notice).some(key => !noticeKeys.has(key)) || !validString(notice.id, SMART_NOTIFICATION_ID)
      || (projectInbox ? notice.recipientId !== SMART_AUTOMATION_PROJECT_INBOX || notice.trigger === 'contactAdded'
        : !validString(notice.recipientId, RECIPIENT_ID)) || !validString(notice.sourceId, SOURCE_ID)
      || ![notice.tableId, notice.recordId, notice.fieldId].every(id => validString(id, FIELD_ID))
      || ![notice.tableTitle, notice.fieldTitle, notice.recordTitle].every(validTitle)
      || typeof notice.trigger !== 'string' || notice.trigger !== 'contactAdded' && !Object.hasOwn(SMART_AUTOMATION_TRIGGERS, notice.trigger) || !validTime(notice.atMs)
      || notice.readAtMs !== undefined && (!validTime(notice.readAtMs) || notice.readAtMs < notice.atMs) || ids.has(notice.id)) {
      throw Error('智能表格通知记录无效');
    }
    ids.add(notice.id);
    const count = (counts.get(notice.recipientId) ?? 0) + 1;
    if (count > SMART_NOTIFICATION_INBOX_LIMIT) throw Error('智能表格通知数量无效');
    counts.set(notice.recipientId, count);
    return { ...notice };
  });
  const state = withPendingContacts({ watermark:value.watermark, notices }, value.pendingContacts === undefined ? [] : normalizePendingContacts(value.pendingContacts));
  if (value.wpsDeliveries === undefined) return state;
  if (!Array.isArray(value.wpsDeliveries) || value.wpsDeliveries.length > SMART_NOTIFICATION_PROJECT_LIMIT) throw Error('WPS 通知投递队列无效');
  const used = new Set();
  const wpsDeliveries = value.wpsDeliveries.map(entry => {
    if (!plainObject(entry) || Object.keys(entry).some(key => !deliveryKeys.has(key)) || !ids.has(entry.noticeId) || used.has(entry.noticeId)
      || !Number.isSafeInteger(entry.accessRevision) || entry.accessRevision < 0 || !validString(entry.assignment, assignmentHash)
      || entry.issuerId !== undefined && !validString(entry.issuerId, RECIPIENT_ID)) throw Error('WPS 通知投递数据无效');
    used.add(entry.noticeId);
    return { ...entry };
  });
  return wpsDeliveries.length ? { ...state, wpsDeliveries } : state;
}

export function smartNotificationContactIssuer(record, notice) {
  for (const batch of record.smartNotifications?.pendingContacts ?? []) {
    if (batch.cancelUntil !== notice.atMs || batch.wpsAccessRevision !== (record.accessRevision ?? 0)) continue;
    const matched = batch.targets.some(target => target.sourceId === notice.sourceId && target.tableId === notice.tableId
      && target.recordId === notice.recordId && target.fieldId === notice.fieldId && target.recipientIds.includes(notice.recipientId));
    if (matched && eventNotice({ ...notice, batchId:batch.batchId }, record.project.revision).id === notice.id) return batch.issuerId;
  }
}

function contactCell(project, { sourceId, tableId, recordId, fieldId }, { requireEnabled = true } = {}) {
  const document = resolveSmartAutomationDocument(project, sourceId);
  const table = document?.tables.find(item => item.id === tableId);
  const field = table?.fields.find(item => item.id === fieldId && item.type === 'contact' && (!requireEnabled || item.noticeNewContact === true));
  if (!field) return undefined;
  const record = table.records.find(item => item.id === recordId);
  return { table, field, record, recipientIds:new Set(record?.values[fieldId]?.map(item => item.id)) };
}

function assignedContactTargets(project, targets, recipientIds) {
  const assigned = [];
  for (const target of targets) {
    const cell = contactCell(project, target);
    if (!cell?.record) continue;
    const eligible = target.recipientIds.filter(id => recipientIds.has(id) && cell.recipientIds.has(id));
    if (eligible.length) assigned.push({ ...target, recipientIds:eligible });
  }
  return assigned;
}

function retainPendingContacts(record, pending, recipientIds) {
  if (!pending?.length) return [];
  const editorIds = new Set(smartNotificationRecipients(record, { editorsOnly:true }).map(item => item.id));
  return pending.flatMap(batch => {
    if (!editorIds.has(batch.issuerId)) return [];
    const targets = assignedContactTargets(record.project, batch.targets, recipientIds);
    return targets.length ? [{ ...batch, targets }] : [];
  });
}

export function stageContactReminders(previous, next, intents, issuerId, now, wpsAccessRevision) {
  const cancelUntil = now + CONTACT_REMINDER_DELAY;
  if (!intents.length || !validTime(cancelUntil)) return null;
  const recipients = new Set(smartNotificationRecipients(next).map(item => item.id));
  const targets = assignedContactTargets(next.project, intents, recipients).flatMap(target => {
    const prior = contactCell(previous.project, target, { requireEnabled:false });
    const recipientIds = target.recipientIds.filter(id => !prior?.recipientIds.has(id));
    return recipientIds.length ? [{ ...target, recipientIds }] : [];
  });
  if (!targets.length) return null;
  const state = next.smartNotifications ?? { watermark:now, notices:[] };
  const pending = state.pendingContacts ?? [];
  if (pending.length >= CONTACT_REMINDER_BATCH_LIMIT) {
    throw Object.assign(Error('待发送的联系人提醒较多，请稍后再试'), { code:'CONTACT_REMINDER_LIMIT' });
  }
  const batch = { batchId:`cr_${randomBytes(16).toString('hex')}`, issuerId, cancelUntil, targets,
    ...(wpsAccessRevision === undefined ? {} : { wpsAccessRevision }) };
  return { ack:contactReminderReceipt(batch), state:withPendingContacts(state, [...pending, batch]) };
}

function contactReminderReceipt({ batchId, cancelUntil, targets }) {
  const count = new Set(targets.flatMap(target => target.recipientIds)).size;
  return { batchId, count, cancelUntil };
}

export function recoverContactReminderReceipt(state, receipt, issuerId, now) {
  if (!receipt) return undefined;
  const batch = state?.pendingContacts?.find(item => item.batchId === receipt.batchId && item.issuerId === issuerId
    && item.cancelUntil === receipt.cancelUntil && now < item.cancelUntil);
  return batch ? contactReminderReceipt(batch) : undefined;
}

export function cancelContactReminder(state, batchId, issuerId, now) {
  const pending = state?.pendingContacts;
  if (!pending?.some(batch => batch.batchId === batchId && batch.issuerId === issuerId && now < batch.cancelUntil)) return null;
  return withPendingContacts(state, pending.filter(batch => batch.batchId !== batchId));
}

function contactEvents(record, pending) {
  return pending.flatMap(({ batchId, cancelUntil:atMs, targets }) => targets.flatMap(target => {
    const { table, field, record:row } = contactCell(record.project, target);
    const titleField = smartParentTitleField(table);
    const recordTitle = (titleField && formatSmartValue(titleField, row.values[titleField.id]).trim()) || row.id;
    const { sourceId, tableId, recordId, fieldId } = target;
    return target.recipientIds.map(recipientId => ({ recipientId, sourceId, tableId, recordId, fieldId, atMs, batchId,
      tableTitle:table.title, fieldTitle:field.title, recordTitle, trigger:'contactAdded' }));
  }));
}

export function initialSmartNotifications(record, now) {
  return needsSmartNotificationTick(record) ? { watermark:now, notices:[] } : undefined;
}

export function needsSmartNotificationTick(record) {
  return Boolean(record.smartNotifications?.pendingContacts?.length) || hasDue(record.project);
}

/** Issue overdue notices against the previous source before advancing to its replacement. */
export function commitSmartNotifications(previous, next, now, since) {
  const recipientIds = new Set(notificationRecipientIds(next));
  if (!recipientIds.size) return undefined;
  const previousIds = new Set(notificationRecipientIds(previous).filter(id => recipientIds.has(id)));
  const before = previous.smartNotifications, watermark = Math.max(before?.watermark ?? since, now);
  const retained = (before?.notices ?? []).filter(notice => recipientIds.has(notice.recipientId));
  const due = previousIds.size && hasDue(previous.project) ? collectSmartAutomationDue(previous.project, {
    after:before?.watermark ?? since, through:watermark, recipientIds:previousIds,
  }) : [];
  const changed = collectSmartAutomationChanges(previous.project, next.project, { now, recipientIds:previousIds });
  const pending = retainPendingContacts(next, before?.pendingContacts, recipientIds);
  if (!retained.length && !due.length && !changed.length && !pending.length && !hasDue(next.project)) return undefined;
  return withPendingContacts({ watermark, notices:mergeNotices(retained, [...due, ...changed], next.project.revision) }, pending);
}

export function countNewSmartNotificationRecipients(previous, next) {
  if (!next?.notices.length) return 0;
  const previousIds = new Set(previous?.notices.map(notice => notice.id));
  const recipients = new Set();
  for (const notice of next.notices) {
    if ((notice.trigger === 'checked' || notice.trigger === 'updated') && !previousIds.has(notice.id)) recipients.add(notice.recipientId);
  }
  return recipients.size;
}

function observeSmartWpsTitles(source, previous) {
  const tables = new Map(), changed = new Map();
  let weight = 1;
  for (const table of source.document.tables) {
    const primary = table.fields[0];
    if (!primary) continue;
    const old = previous?.get(table.id);
    const rows = new Map(), different = new Set();
    for (const row of table.records) {
      const digest = createHash('sha256').update(formatSmartValue(primary, row.values[primary.id]).trim() || '未命名记录').digest('hex');
      rows.set(row.id, digest);
      weight += row.id.length + digest.length;
      const oldDigest = old?.primaryId === primary.id && old.rows.get(row.id);
      if (oldDigest && oldDigest !== digest) different.add(row.id);
    }
    tables.set(table.id, { primaryId:primary.id, rows });
    if (different.size) changed.set(table.id, different);
  }
  return { tables, changed, weight };
}

export function observeSmartWpsSources(record, sources, previous, now, since, readOrder) {
  const tables = new Map(), titleChanges = new Map();
  let titleWeight = 0;
  for (const source of sources) {
    const titles = observeSmartWpsTitles(source, previous?.tables?.get(source.id));
    tables.set(source.id, titles.tables);
    titleChanges.set(source.id, titles.changed);
    titleWeight += titles.weight;
  }
  // Compare derived values against the same clock so day rollover alone is silent.
  const comparisonTime = previous?.comparisonTime ?? now;
  const recipients = new Set(smartNotificationRecipients(record).map(item => item.id));
  const projected = collectSmartAutomationWpsSourceChanges(record.project, sources, {
    titleChanges, previous:previous?.values, recipientIds:recipients, now, comparisonTime,
    fingerprint:value => createHash('sha256').update(JSON.stringify(value)).digest('hex'),
  });
  const result = {
    snapshot:{ tables, values:projected.values, comparisonTime },
    weight:titleWeight + projected.weight,
  };
  if (projected.events.length) {
    const state = record.smartNotifications ?? { watermark:since, notices:[] };
    const batchId = `wps-source:${sources.map(source => source.id).join(',')}:${readOrder}`;
    const events = projected.events.map(event => ({ ...event, batchId }));
    result.state = { ...state, notices:mergeNotices(state.notices, events, record.project.revision) };
  }
  return result;
}

export function dueSmartNotifications(record, now, since) {
  if (!needsSmartNotificationTick(record)) return null;
  const before = record.smartNotifications, after = before?.watermark ?? since;
  const pending = before?.pendingContacts ?? [];
  const ready = pending.filter(batch => batch.cancelUntil <= now);
  if (before && now <= after && !ready.length) return null;
  const recipientIds = new Set(notificationRecipientIds(record));
  const watermark = Math.max(after, now);
  const due = hasDue(record.project) ? collectSmartAutomationDue(record.project, { after, through:watermark, recipientIds }) : [];
  if (before && !due.length && !ready.length) return null;
  const contacts = contactEvents(record, retainPendingContacts(record, ready, recipientIds));
  return withPendingContacts({ watermark, notices:mergeNotices(before?.notices ?? [], [...due, ...contacts], record.project.revision) },
    pending.filter(batch => batch.cancelUntil > now));
}

