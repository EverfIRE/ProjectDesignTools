const failure = (code, message) => Object.assign(new Error(message), { code });
const avatarDomains = ['wps.cn', 'wps.com', 'wpscdn.cn', 'wpscdn.com', 'qwps.cn', 'kdocs.cn'];

// Provider-only source. Never expose its query string to the browser without
// going through normalizeWpsAvatarUrl or the server's authenticated image route.
export function wpsImageSource(value) {
  if (typeof value !== 'string' || value.length > 4096 || !/^(?:https?:)?\/\//i.test(value) || /[\s\u0000-\u001f\u007f#\\]/u.test(value)) return;
  try {
    const url = new URL(value.replace(/^(?:http:)?\/\//i, 'https://'));
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return;
    if (!avatarDomains.some(domain => url.hostname === domain || url.hostname.endsWith('.' + domain))
        && !['thirdwx.qlogo.cn','wx.qlogo.cn','q1.qlogo.cn','q2.qlogo.cn'].includes(url.hostname)) return;
    return url.href;
  } catch { return; }
}

export function normalizeWpsAvatarUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return;
  if (/^\/api\/auth\/wps\/avatar\/[a-zA-Z0-9_-]{32}$/.test(value)) return value;
  if (!/^https:\/\//i.test(value)) return;
  const source = wpsImageSource(value);
  if (!source) return;
  const url = new URL(source);
  if (!avatarDomains.some(domain => url.hostname === domain || url.hostname.endsWith('.' + domain))) return;
  if (url.search && !url.search.slice(1).split('&').every(parameter =>
    /^(?:(?:w|h|s|size|width|height|v|t|version)=[0-9]{1,16}|format=(?:webp|png|jpe?g|avif))$/i.test(parameter))) return;
  return source;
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
