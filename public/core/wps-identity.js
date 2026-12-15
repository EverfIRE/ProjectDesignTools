const failure = (code, message) => Object.assign(new Error(message), { code });
const avatarDomains = ['wps.cn', 'wps.com', 'wpscdn.cn', 'wpscdn.com', 'qwps.cn', 'kdocs.cn'];

export function normalizeWpsAvatarUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || !/^https:\/\//i.test(value) || /[\s\u0000-\u001f\u007f?#\\]/u.test(value)) return undefined;
  try {
    const url = new URL(value);
    if (url.port || url.username || url.password || !avatarDomains.some(domain => url.hostname === domain || url.hostname.endsWith(`.${domain}`))) return undefined;
    return url.href;
  } catch { return undefined; }
}

export function normalizeWpsIdentity(input) {
  if (!input || typeof input !== 'object') throw failure('WPS_INVALID_RESPONSE', 'WPS 身份响应不完整。');
  const result = {};
  for (const key of ['appId', 'companyId', 'userId']) {
    const value = input[key];
    if (typeof value !== 'string' || !value.trim() || value !== value.trim() || value.length > 256 || /[\u0000-\u001f\u007f]/.test(value)) throw failure('WPS_INVALID_RESPONSE', 'WPS 身份响应无效。');
    result[key] = value;
  }
  if (typeof input.name !== 'string' || input.name.length > 256 || /[\u0000-\u001f\u007f]/.test(input.name)) throw failure('WPS_INVALID_RESPONSE', 'WPS 身份名称无效。');
  result.name = input.name;
  const avatarUrl = normalizeWpsAvatarUrl(input.avatarUrl);
  if (avatarUrl) result.avatarUrl = avatarUrl;
  return result;
}
