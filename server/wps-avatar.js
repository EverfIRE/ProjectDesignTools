import { randomBytes } from 'node:crypto';
import { normalizeWpsAvatarUrl, wpsImageSource } from '../public/core/wps-identity.js';

const limit = 512 * 1024;
const types = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];

function imageType(bytes) {
  if (bytes.subarray(0, 3).equals(Buffer.from([255,216,255]))) return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  const header = bytes.toString('latin1', 0, 16);
  if (/^RIFF[\s\S]{4}WEBP/.test(header)) return 'image/webp';
  if (/^GIF8[79]a/.test(header)) return 'image/gif';
  if (/^ftypavi[fs]/.test(header.slice(4))) return 'image/avif';
}

async function loadImage(source, fetchImpl) {
  const response = await fetchImpl(source, {
    signal:AbortSignal.timeout(5000), redirect:'error', credentials:'omit',
    headers:{accept:types.join(', ')},
  });
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (!response.ok || !types.includes(mime) || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    return;
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) return;
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (imageType(bytes) === mime) return { mime, bytes };
}

// Only the OAuth user response supplies upstream URLs. Signed links stay in
// memory, never in the public identity, peer broadcasts, project or logs.
export function createWpsAvatarStore(fetchImpl = globalThis.fetch) {
  const sources = new Map(), cache = new Map();
  let loading = 0;
  return {
    register(value, loginId) {
      const source = wpsImageSource(value);
      if (!source) return;
      if (normalizeWpsAvatarUrl(source)) return source;
      const path = '/api/auth/wps/avatar/' + randomBytes(24).toString('base64url');
      sources.set(path, { source, loginId });
      return path;
    },
    remove(path) {
      sources.delete(path);
      cache.delete(path);
    },
    async read(path, getLogin) {
      const item = sources.get(path);
      if (!item || !getLogin(item.loginId)) return;
      if (cache.has(path)) return cache.get(path);
      if (!item.pending) {
        if (loading >= 12 || Date.now() < item.retryAt) return;
        ++loading;
        item.pending = loadImage(item.source, fetchImpl).catch(() => undefined).then(image => {
          --loading;
          item.pending = null;
          if (!image) { item.retryAt = Date.now() + 30000; return; }
          if (sources.get(path) !== item || !getLogin(item.loginId)) return;
          if (cache.size >= 48) cache.delete(cache.keys().next().value);
          cache.set(path, image);
          return image;
        });
      }
      return item.pending;
    },
  };
}
