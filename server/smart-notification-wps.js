import { createHash } from 'node:crypto';
import { resolveSmartAutomationDocument } from '../public/core/smart-document-automation-events.js';
import { smartAutomationRecipientIds, smartAutomationScheduledDate } from '../public/core/smart-document-automation.js';
import { smartNotificationContactIssuer, smartNotificationRecipients } from './smart-notifications.js';

const projectId = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/u;
const deliveryBatchSize = 16;

export function configuredWpsNotificationProjects(env = process.env) {
  try { return JSON.parse(env.WENSHU_WPS_NOTIFICATION_PROJECT_IDS ?? '[]'); }
  catch { return []; }
}

function assignment(project, notice) {
  const document = resolveSmartAutomationDocument(project, notice.sourceId);
  const table = document?.tables.find(candidate => candidate.id === notice.tableId);
  const field = table?.fields.find(candidate => candidate.id === notice.fieldId);
  const row = table?.records.find(candidate => candidate.id === notice.recordId);
  if (!row || !field) return;
  if (notice.trigger === 'contactAdded') {
    if (field.type !== 'contact' || field.noticeNewContact !== true
        || !row.values[field.id]?.some(person => person.id === notice.recipientId)) return;
    return createHash('sha256').update('contactAdded').digest('hex');
  }
  const settings = field.automationSettings;
  if (field.type !== 'automation' || !settings?.enabled || settings.trigger !== notice.trigger
      || !smartAutomationRecipientIds(row.values, settings).has(notice.recipientId)) return;
  const triggerValue = row.values[settings.triggerFieldId];
  if (notice.trigger === 'checked' && triggerValue !== true) return;
  if (notice.trigger === 'dueDate') {
    // A save can record the previous deadline in the inbox before changing it.
    const date = smartAutomationScheduledDate(triggerValue, settings);
    if (!date || Date.parse(`${date.day}T${date.time || '00:00:00'}+08:00`) !== notice.atMs) return;
  }
  return createHash('sha256').update(JSON.stringify([settings, notice.trigger === 'dueDate' ? triggerValue : null])).digest('hex');
}

export function createSmartWpsNotificationDelivery({ provider, projectIds, policyAvailable, signal }) {
  const ids = new Set(Array.isArray(projectIds) && projectIds.length <= 100
    && projectIds.every(id => typeof id === 'string' && projectId.test(id)) ? projectIds : []);
  const enabled = record => Boolean(provider && record.accessMode === 'wps' && ids.has(record.project.id) && policyAvailable(record));

  function contactRevision(record, identity) {
    if (enabled(record) && provider.canSend(identity)) return record.accessRevision ?? 0;
  }

  function participants(record, notice, issuerId) {
    if (!enabled(record)) return;
    const members = smartNotificationRecipients(record);
    const actor = issuerId ? smartNotificationRecipients(record, { editorsOnly:true }).find(item => item.id === issuerId)?.identity
      : members[0]?.identity;
    const recipient = members.find(item => item.id === notice.recipientId)?.identity;
    if (!actor || !recipient || !provider.canSend(actor) || actor.appId !== recipient.appId || actor.companyId !== recipient.companyId) return;
    return { actor, recipient };
  }

  function eligibility(record, notice, entry) {
    if (!record || (record.accessRevision ?? 0) !== entry.accessRevision
        || assignment(record.project, notice) !== entry.assignment) return;
    return participants(record, notice, entry.issuerId);
  }

  function stage(previous, next, state) {
    if (!state || !enabled(next)) return state;
    const safeNotices = new Map(state.notices.map(notice => [notice.id, notice]));
    const known = new Set(previous.smartNotifications?.notices.map(notice => notice.id));
    const deliveries = [];
    for (const entry of previous.smartNotifications?.wpsDeliveries ?? []) {
      const notice = safeNotices.get(entry.noticeId);
      if (notice && eligibility(next, notice, entry)) deliveries.push(entry);
    }
    for (const notice of state.notices) {
      if (known.has(notice.id)) continue;
      const issuerId = notice.trigger === 'contactAdded' ? smartNotificationContactIssuer(previous, notice) : undefined;
      if (notice.trigger === 'contactAdded' && !issuerId) continue;
      const fingerprint = assignment(next.project, notice);
      if (!fingerprint || !participants(next, notice, issuerId)) continue;
      deliveries.push({ noticeId:notice.id, accessRevision:next.accessRevision ?? 0, assignment:fingerprint, ...(issuerId ? { issuerId } : {}) });
    }
    return deliveries.length ? { ...state, wpsDeliveries:deliveries } : state;
  }

  function claim(state) {
    if (!state?.wpsDeliveries?.length) return undefined;
    const { wpsDeliveries, ...base } = state;
    const entries = wpsDeliveries.slice(0, deliveryBatchSize);
    const remaining = wpsDeliveries.slice(entries.length);
    const notices = new Map(base.notices.map(notice => [notice.id, notice]));
    return { state:remaining.length ? { ...base, wpsDeliveries:remaining } : base,
      attempts:entries.map(entry => ({ entry, notice:notices.get(entry.noticeId) })).filter(item => item.notice) };
  }

  async function deliver({ notice, entry }, getLiveRecord) {
    const eligible = eligibility(getLiveRecord(), notice, entry);
    if (!eligible) return;
    const contact = notice.trigger === 'contactAdded';
    const { actor, recipient } = eligible;
    await provider.sendCard({ actor, receiver:{ type:'user', id:recipient.userId }, signal,
      title:contact ? '络简联系人提醒' : '络简自动任务提醒',
      body:'你收到一条智能表格提醒，请在络简项目的通知收件箱查看。',
      beforeSend() {
        signal.throwIfAborted();
        if (!eligibility(getLiveRecord(), notice, entry)) throw Error('WPS 通知的项目权限或来源已变更');
      } });
  }

  return { contactRevision, stage, claim, deliver };
}
