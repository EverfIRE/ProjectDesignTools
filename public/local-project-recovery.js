function readRecovery(key, projectId) {
  try {
    const raw = globalThis.localStorage.getItem(key);
    const data = JSON.parse(raw);
    if (data?.project?.id === projectId && data.baseProject?.id === projectId
      && Number.isSafeInteger(data.baseVersion) && data.baseVersion >= 1) return { key, raw, data };
  } catch { /* An unreadable record is left intact. */ }
  return null;
}

function* recoveryKeys(prefix, legacyKey) {
  try {
    const storage = globalThis.localStorage;
    if (storage.getItem(legacyKey) !== null) yield legacyKey;
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key?.startsWith(prefix)) yield key;
    }
  } catch { /* Storage can be blocked or unavailable. */ }
}

export function hasLocalRecoveries(prefix, legacyKey) {
  return !!recoveryKeys(prefix, legacyKey).next().value;
}

export function readLocalRecoveries(projectId, prefix, legacyKey) {
  const date = value => typeof value === 'string' ? value : '';
  return [...recoveryKeys(prefix, legacyKey)].map(key => readRecovery(key, projectId)).filter(Boolean).sort((left, right) => {
    return date(right.data.updatedAt).localeCompare(date(left.data.updatedAt)) || left.key.localeCompare(right.key);
  });
}

export function saveLocalRecovery(key, data) {
  try {
    const raw = JSON.stringify(data);
    globalThis.localStorage.setItem(key, raw);
    return { key, raw, data };
  } catch { return null; }
}

export function localRecoveryExists(record) {
  try { return !!record && globalThis.localStorage.getItem(record.key) === record.raw; }
  catch { return false; }
}

export function removeLocalRecovery(record) {
  try {
    if (localRecoveryExists(record)) globalThis.localStorage.removeItem(record.key);
  } catch { /* A cleanup failure leaves the recovery record available. */ }
}
