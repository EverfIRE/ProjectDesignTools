import { homeDraftDirty } from './wiki-home-drafts.js';

/** Reading is a view choice. Editing authorization is checked independently. */
export function pageEditAction(session) {
  if (session.blocked || session.role === 'reader') return 'authenticate';
  return session.writable ? 'edit' : 'wait';
}

export function hasProjectSnapshot(session) {
  return !session.isShared || session.project?.id === session.room?.projectId;
}

/** A download must never claim to contain unacknowledged or conflicted edits. */
export function backupReadiness(session, drafts, homeDraft = null) {
  if (!session.isShared) return 'local';
  if (session.blocked || session.status === 'expired') return 'expired';
  if (homeDraft?.conflict) return 'home-conflict';
  if (homeDraftDirty(homeDraft) && !homeDraft.pending) return 'home-unsaved';
  if (Object.values(drafts).some(draft => draft.conflict)) return 'conflict';
  if (!session.ready || ['connecting', 'reconnecting'].includes(session.status)) return 'offline';
  if (homeDraft?.pending || session.pending.length || session.inflight || Object.keys(drafts).length) return 'waiting';
  return session.status === 'synced' ? 'ready' : 'offline';
}
