import { createBoundedCache } from './bounded-cache.js';

const base = '/vendor/address-regions/';
const idPattern = /^(?:[0-9]{12}|[0-9]{20})$/;
const cache = createBoundedCache({ maxEntries: 12, maxWeight: 4 * 1024 * 1024 });

function readEntries(entries) {
  if (!Array.isArray(entries)) throw Error('行政区划目录格式无效');
  return entries.map(entry => {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || !idPattern.test(entry[0]) || typeof entry[1] !== 'string' || !entry[1].trim()) {
      throw Error('行政区划条目格式无效');
    }
    return { id: entry[0], name: entry[1] };
  });
}

export async function loadSmartAddressChildren(parentId = '', { signal } = {}) {
  signal?.throwIfAborted();
  const root = parentId === '';
  if (!root && (typeof parentId !== 'string' || !idPattern.test(parentId))) throw Error('行政区划标识无效');
  if (parentId.length === 20) return [];

  const path = root ? 'provinces.json' : parentId.slice(6) === '000000'
    ? `provinces/${parentId.slice(0, 2)}.json` : `villages/${parentId.slice(0, 4)}.json`;
  let data = cache.get(path);
  if (data !== undefined) return readEntries(root ? data : data[parentId] ?? []);

  const response = await fetch(`${base}${path}`, { signal, mode: 'same-origin', redirect: 'error' });
  if (!response.ok) throw Error(`行政区划目录加载失败（HTTP ${response.status}）`);
  const source = await response.text();
  signal?.throwIfAborted();
  data = JSON.parse(source);
  if (!root && (!data || typeof data !== 'object' || Array.isArray(data))) throw Error('行政区划目录格式无效');
  const entries = readEntries(root ? data : data[parentId] ?? []);
  cache.set(path, data, source.length);
  return entries;
}
