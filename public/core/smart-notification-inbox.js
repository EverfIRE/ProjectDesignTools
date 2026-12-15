import { sha256Bytes } from './portable-archive.js';

export const SMART_NOTIFICATION_INBOX_LIMIT = 100;
export const SMART_NOTIFICATION_PROJECT_LIMIT = 2000;
export const SMART_NOTIFICATION_TITLE_LIMIT = 256;
export const SMART_NOTIFICATION_ID = /^n_[a-f0-9]{64}$/;

const encoder = new TextEncoder();
const title = value => String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, SMART_NOTIFICATION_TITLE_LIMIT);

export function eventNotice(event, revision) {
  const { recipientId, trigger, atMs, sourceId, tableId, recordId, fieldId, tableTitle, fieldTitle, recordTitle } = event;
  const identity = JSON.stringify([recipientId, trigger, atMs, sourceId, tableId, recordId, fieldId, event.batchId ?? (trigger === 'dueDate' ? null : revision)]);
  const id = `n_${sha256Bytes(encoder.encode(identity))}`;
  return { id, recipientId, trigger, atMs, sourceId, tableId, recordId, fieldId,
    tableTitle:title(tableTitle), fieldTitle:title(fieldTitle), recordTitle:title(recordTitle) };
}

export function mergeNotices(previous, events, revision) {
  const known = new Set(previous.map(notice => notice.id));
  const next = events.map(event => eventNotice(event, revision)).filter(notice => !known.has(notice.id));
  const seen = new Set(), counts = new Map();
  const latest = [...next, ...previous].sort((a, b) => b.atMs - a.atMs);
  const kept = [];
  for (const notice of latest) {
    if (seen.has(notice.id)) continue;
    seen.add(notice.id);
    const count = counts.get(notice.recipientId) ?? 0;
    if (count >= SMART_NOTIFICATION_INBOX_LIMIT) continue;
    counts.set(notice.recipientId, count + 1);
    kept.push(notice);
    if (kept.length >= SMART_NOTIFICATION_PROJECT_LIMIT) break;
  }
  return kept;
}

export function smartNotificationInbox(state, recipientId) {
  const notices = (state?.notices ?? []).filter(item => item.recipientId === recipientId).map(({ recipientId:_, atMs, readAtMs, ...notice }) => ({
    ...notice, createdAt:new Date(atMs).toISOString(), ...(readAtMs === undefined ? {} : { readAt:new Date(readAtMs).toISOString() }),
  }));
  return { notices, unread:notices.filter(notice => !notice.readAt).length };
}

export function markSmartNotificationsRead(state, recipientId, ids, now) {
  if (!state) return state;
  let changed = false;
  const notices = state.notices.map(notice => {
    if (notice.recipientId !== recipientId || notice.readAtMs !== undefined || !ids.has(notice.id)) return notice;
    changed = true;
    return { ...notice, readAtMs:Math.max(notice.atMs, now) };
  });
  return changed ? { ...state, notices } : state;
}
