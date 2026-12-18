// URL canonicalizes IPv4 (including shortened forms) and brackets IPv6.
export function isWorkspaceDomain(url) {
  const host = url.hostname.replace(/\.$/, '');
  return !!host && host !== 'localhost' && !host.startsWith('[') && !/^\d+(?:\.\d+){3}$/.test(host);
}

/** Do not replace a DNS entry with an IP or loopback alias from stale settings. */
export function workspaceHttpsOrigin(value, current = globalThis.location?.origin) {
  if (typeof value !== 'string') return '';
  try {
    const target = new URL(value);
    if (target.protocol !== 'https:' || target.origin !== value) return '';
    if (current && isWorkspaceDomain(new URL(current)) && !isWorkspaceDomain(target)) return '';
    return target.origin;
  } catch { return ''; }
}

export const wpsOriginMismatch = 'WPS 回调地址与工作空间域名不匹配，请管理员在服务器和 WPS 开放平台核对域名、协议和端口。';
