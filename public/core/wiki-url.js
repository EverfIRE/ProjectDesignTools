const ENTITIES = Object.freeze({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', colon: ':', Tab: '\t', NewLine: '\n',
  copy: '©', reg: '®', trade: '™', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
});
const text = value => typeof value === 'string' ? value : '';
export function decodeEntities(value) {
  return text(value).replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]*);/gi, (raw, entity) => {
    if (entity[0] !== '#') return Object.hasOwn(ENTITIES, entity) ? ENTITIES[entity] : raw;
    const point = entity[1].toLowerCase() === 'x' ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : '\ufffd';
  });
}

export function bundledAssetPath(value) {
  if (typeof value !== 'string') return '';
  let decoded;
  try { decoded = decodeURIComponent(value); } catch { return ''; }
  return /^\/assets\/[\p{L}\p{N}_./-]+$/u.test(decoded) &&
    !decoded.split('/').some(part=>part === '.' || part === '..') ? decoded : '';
}

/** Return an inert destination or a URL that can be placed in an escaped HTML attribute. */
export function safeUrl(value, { image = false } = {}) {
  if (typeof value !== 'string') return '';
  const url = decodeEntities(value.trim());
  if (!url || url.length > 4096 || /[\s\u0000-\u001f\u007f-\u009f<>"'`\\]/u.test(url) || url.startsWith('//')) return '';
  // Never interpret another entity layer after validation. This also rejects
  // malformed / unterminated numeric references and their ambiguous URL forms.
  if (/&(?:#|[a-z][a-z\d]*;)/i.test(url)) return '';
  if (/^local-asset:a_[a-f0-9]{32}(?:[?#][^\u0000-\u0020<>]*)?$/.test(url)) return url;
  if (/^https?:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      return parsed.hostname && !parsed.username && !parsed.password ? url : '';
    } catch { return ''; }
  }
  if (!image && /^(?:mailto|tel):[^:]+$/i.test(url)) return url;
  if (/^[a-z][a-z\d+.-]*:/i.test(url)) return '';
  if (image) {
    const path = url.split(/[?#]/, 1)[0];
    let decoded;
    try { decoded = decodeURIComponent(path); } catch { return ''; }
    if (/[\s\u0000-\u001f\u007f-\u009f<>"'`\\%]/u.test(decoded) || decoded.split('/').some(part => part === '.' || part === '..')) return '';
    if (bundledAssetPath(path)) return url;
    if (/^\/api\/projects\/[A-Za-z_][A-Za-z0-9_-]{0,63}\/assets\/[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(decoded)) return url;
    return '';
  }
  // URL resolves the same relative references the browser will. The fixed base
  // is a validator only; no network call is made and the original URL survives.
  try {
    const base = 'https://linkweave.invalid/';
    return new URL(url, base).origin === new URL(base).origin ? url : '';
  } catch { return ''; }
}

