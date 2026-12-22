import { sha256Bytes } from './portable-archive.js';
import { normalizeWpsIdentity } from './wps-identity.js';

export const wpsContactId = /^wps:[a-f0-9]{64}$/u;
export const contactSearchKey = value => value.normalize('NFKC').replace(/\s+/gu, '').toLocaleLowerCase('zh-CN');

export function readSmartContacts(value) {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return []; }
  }
  return Array.isArray(value) ? value.filter(person => person && typeof person.id === 'string') : [];
}

export function smartAutomationContactId({ appId, companyId, userId }) {
  const identity = new TextEncoder().encode(JSON.stringify([appId, companyId, userId]));
  return `wps:${sha256Bytes(identity)}`;
}

/** Produce a contact only from the verified identity of the project session. */
export function smartProjectActorContact(session) {
  const room = session.isShared ? session.room : null;
  if (room?.authProvider !== 'wps' || !room.projectId || room.projectId !== session.project?.id) return null;
  try {
    const identity = normalizeWpsIdentity(room.wpsIdentity);
    return { id: smartAutomationContactId(identity), ...(identity.name ? { name: identity.name } : {}) };
  } catch { return null; }
}

export function smartProjectViewerContactId(session) {
  if (session.ready && !session.blocked && session.room?.token && ['synced', 'saving'].includes(session.status)) {
    return smartProjectActorContact(session)?.id;
  }
}
