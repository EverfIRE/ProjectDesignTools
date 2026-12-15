export const ACCESS_MODES = Object.freeze(['protected', 'public-read', 'open', 'wps']);

/** Absent metadata belongs to the original password-protected policy. */
export function accessMode(record) { return record.accessMode ?? 'protected'; }

export function projectAccess(record) {
  return { ...(record.discoverable!==undefined?{discoverable:record.discoverable}:{}), mode: accessMode(record), hasEditorPassword: Boolean(record.password), hasReaderPassword: Boolean(record.readerPassword) };
}

export function passwordRequired(record, role) {
  const mode = accessMode(record);
  if(mode==='wps')throw Object.assign(new Error('WPS 工程必须使用已验证的账号加入'),{code:'WPS_LOGIN_REQUIRED',status:401});
  return mode === 'protected' || (mode === 'public-read' && role === 'editor');
}
