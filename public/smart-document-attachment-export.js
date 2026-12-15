import { createPortableZip } from './core/portable-archive.js';
import { PROJECT_BACKUP_ARCHIVE_BYTES, PROJECT_MEDIA_BYTES, isProjectAssetSize, projectAssetDownloadName, projectAssetFileLimit, projectAssetMime } from './core/project-asset-types.js';

const maxNameBytes = 255;
const encoder = new TextEncoder();
const cloudLink = url => /^https?:\/\//i.test(url);
const reservedWindowsName = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;

function validNamePart(value) {
  return String(value ?? '').normalize('NFC').replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, '_').replace(/^[. ]+|[. ]+$/g, '');
}

function fitNamePart(value, bytes) {
  const { read } = encoder.encodeInto(value, new Uint8Array(bytes));
  return value.slice(0, read).replace(/[. ]+$/g, '');
}

function namedAttachment(titleValue, originalName, naming, names, suffixes) {
  const extension = /\.[a-z0-9]{1,10}$/i.exec(originalName)?.[0] ?? '';
  const originalStem = validNamePart(originalName.slice(0, originalName.length - extension.length)) || '附件';
  const recordTitle = validNamePart(titleValue);
  const withOriginal = naming === 'record-and-name' && !!recordTitle;

  function candidate(suffix = '') {
    const room = maxNameBytes - extension.length - suffix.length;
    // Keep space for the original name when a long record title uses the entire byte allowance.
    const title = withOriginal && encoder.encode(recordTitle + '_' + originalStem).length > room
      ? fitNamePart(recordTitle, Math.floor(room / 2)) : recordTitle;
    const stem = fitNamePart(withOriginal ? title + '_' + originalStem : title || originalStem, room) || '附件';
    const safeStem = reservedWindowsName.test(stem) ? '_' + fitNamePart(stem, room - 1) : stem;
    return safeStem + suffix + extension;
  }

  const base = candidate(), key = base.toLowerCase();
  let name = base, number = suffixes.get(key) ?? 2;
  while (names.has(name.toLowerCase())) name = candidate(` (${number++})`);
  names.add(name.toLowerCase());
  if (name !== base) suffixes.set(key, number);
  return name;
}

export async function exportSmartAttachments(files, { read, check, onProgress, naming, signal, workbook }) {
  const originalOnly = naming === 'original-name';
  const named = originalOnly || naming === 'record-and-name' || naming === 'record-only';
  const seen = new Set();
  const selected = files.filter(file => {
    const localByRecord = named && !cloudLink(file.url);
    if (localByRecord && !file.recordId) return true;
    const key = localByRecord ? JSON.stringify([file.recordId, file.url]) : file.url;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!selected.length && !workbook) throw Error('当前视图没有可以导出的附件');
  if (selected.length > 59998) throw Error('当前视图的附件数量超过 ZIP 上限');
  const entries = workbook ? [{ path:'表格.xlsx', blob:workbook }] : [];
  const cloud = [], names = new Set(), suffixes = new Map(), assets = new Map();
  let total = 0, index = 0;
  for (const file of selected) {
    check();
    index++;
    onProgress?.(index, selected.length);
    if (cloudLink(file.url)) {
      cloud.push({ name: file.name, url: file.url });
      continue;
    }
    let blob = assets.get(file.url);
    if (!blob) {
      blob = await read(file);
      check();
      assets.set(file.url, blob);
    }
    total += blob.size;
    const mime = projectAssetMime(file.name, file.mime);
    if (!isProjectAssetSize(mime, blob.size) || total > PROJECT_MEDIA_BYTES) throw Error('附件大小超过导出上限');
    const original = projectAssetDownloadName(file.name, mime);
    const fallback = original.replace(/[<>:"/\\|?*]/g, '_').replace(/[. ]+$/g, '') || '附件';
    const name = named ? namedAttachment(originalOnly ? '' : file.recordTitle, original, naming, names, suffixes)
      : `${String(index).padStart(4, '0')}-${fallback}`;
    entries.push({ path: `attachments/${name}`, blob });
  }
  if (cloud.length) entries.push({ path: '云文档链接.json', blob: new Blob([JSON.stringify(cloud, null, 2)], { type: 'application/json' }) });
  const { blob } = await createPortableZip(entries, { signal, maxBytes: PROJECT_BACKUP_ARCHIVE_BYTES, onProgress: check,
    entryLimit: path => path.startsWith('attachments/') ? projectAssetFileLimit(projectAssetMime(path)).bytes : undefined,
  });
  check();
  return blob;
}
