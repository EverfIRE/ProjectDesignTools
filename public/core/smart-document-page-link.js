const ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/u;
const MAX = 50;

function pageId(value) {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (ID.test(text)) return text;
  const match = /(?:^|[\s/#?=&·])((?:lj_)?page_[A-Za-z0-9_-]{1,56})$/u.exec(text);
  if (match && ID.test(match[1])) return match[1];
  try {
    const url = new URL(text, 'https://local.invalid');
    const hash = /^#\/page\/([^/]+)$/u.exec(url.hash);
    if (hash) {
      const id = decodeURIComponent(hash[1]);
      if (ID.test(id)) return id;
    }
    const path = /\/page\/([^/]+)$/u.exec(url.pathname);
    if (path) {
      const id = decodeURIComponent(path[1]);
      if (ID.test(id)) return id;
    }
  } catch { /* an invalid paste is reported by the caller */ }
  return '';
}

export function normalizePageLinks(value) {
  if (value == null || value === '') return [];
  const input = Array.isArray(value) ? value : [value];
  if (input.length > MAX) throw Error('关联页面最多选择 50 个');
  const result = [];
  for (const entry of input) {
    const id = typeof entry === 'object' && entry ? pageId(entry.id) : pageId(entry);
    if (!id) throw Error('关联页面 ID 无效');
    if (!result.includes(id)) result.push(id);
  }
  return result;
}

export function parsePageLinks(value, {pages, origin} = {}) {
  const input = Array.isArray(value) ? value : typeof value === 'string' && /[\n,，]/u.test(value)
    ? value.split(/[\n,，]/u).map(item => item.trim()).filter(Boolean) : [value];
  const baseOrigin = origin || (typeof location !== 'undefined' ? location.origin : '');
  if (baseOrigin) {
    for (const entry of input) {
      if (typeof entry !== 'string') continue;
      const text = entry.trim();
      if (!/^(?:[a-z][a-z\d+.-]*:)?\/\//iu.test(text)) continue;
      try {
        if (new URL(text, baseOrigin).origin !== baseOrigin) throw Error('只能关联当前工程中的页面');
      } catch (error) {
        if (error.message === '只能关联当前工程中的页面') throw error;
        throw Error('页面链接格式无效');
      }
    }
  }
  const ids = normalizePageLinks(input);
  if (!pages) return ids;
  const allowed = new Set((pages ?? []).map(page => page?.id).filter(id => typeof id === 'string'));
  const unknown = ids.filter(id => !allowed.has(id));
  if (unknown.length) throw Error('只能关联当前工程中可访问的页面');
  return ids;
}

export const SMART_PAGE_LINK_LIMIT = MAX;
