import { parseMindmapText, MINDMAP_LIMITS, MindmapImportError } from './mindmap.js';
import { checkText, fail } from './mindmap-limits.js';
import { readXmindArchive } from './mindmap-zip.js';
export { parseMindmapText, MINDMAP_LIMITS, MindmapImportError };

function decodeFile(bytes) {
  let encoding = 'utf-8';
  if (bytes.length >= 4 && (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 254 && bytes[3] === 255 || bytes[0] === 255 && bytes[1] === 254 && bytes[2] === 0 && bytes[3] === 0)) fail('INVALID_ENCODING', '不支持 UTF-32 文件，请先转换为 UTF-8。');
  if (bytes[0] === 255 && bytes[1] === 254 || bytes[0] === 60 && bytes[1] === 0) encoding = 'utf-16le';
  else if (bytes[0] === 254 && bytes[1] === 255 || bytes[0] === 0 && bytes[1] === 60) encoding = 'utf-16be';
  let text;
  try { text = new TextDecoder(encoding, { fatal: true }).decode(bytes); } catch { fail('INVALID_ENCODING', '文件编码无效；支持 UTF-8 与 UTF-16。'); }
  const declaration = text.match(/^\s*<\?xml\s+[^?]*encoding\s*=\s*["']([^"']+)["']/i);
  if (declaration && !/^utf-?(?:8|16(?:le|be)?)$/i.test(declaration[1])) fail('INVALID_ENCODING', 'XML 声明的字符编码不受支持，请先转换为 UTF-8。');
  return text;
}
/** Parse bytes or a browser File/Blob without storage or network access. */
export async function parseMindmapFile(input, options = {}) {
  const filename = options.filename || (typeof input?.name === 'string' ? input.name : '');
  let bytes;
  if (typeof Blob !== 'undefined' && input instanceof Blob) {
    if (input.size > MINDMAP_LIMITS.archiveBytes) fail('INPUT_TOO_LARGE', '导入文件超过 16 MiB 上限。');
    bytes = new Uint8Array(await input.arrayBuffer());
  } else if (input instanceof Uint8Array) bytes = input;
  else if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
  else fail('INVALID_INPUT', '文件必须是 File、Blob、ArrayBuffer 或 Uint8Array。');
  if (bytes.length > MINDMAP_LIMITS.archiveBytes) fail('INPUT_TOO_LARGE', '导入文件超过 16 MiB 上限。');
  const isZip = bytes[0] === 80 && bytes[1] === 75 || /\.xmind$/i.test(filename) || options.format === 'xmind';
  if (isZip) {
    const archive = await readXmindArchive(bytes, options);
    const result = parseMindmapText(decodeFile(archive.content), { ...options, filename, format: archive.format });
    result.warnings.push(...archive.warnings);
    return result;
  }
  if (bytes.length > MINDMAP_LIMITS.inputBytes) fail('INPUT_TOO_LARGE', '文本脑图文件超过 8 MiB 上限。');
  return parseMindmapText(decodeFile(bytes), { ...options, filename });
}

function recognizedText(text) {
  if (typeof text !== 'string' || !text.trim()) return false;
  const start = text.replace(/^\uFEFF/, '').trimStart();
  if (start.startsWith('{') || start.startsWith('[')) {
    // An internal graph clipboard payload must continue through the application's own path.
    return /"(?:rootTopic|sheets)"\s*:/.test(start) || /"class"\s*:\s*"topic"/.test(start)
      || /"title"\s*:/.test(start) && /"children"\s*:/.test(start) && !/"(?:nodes|edges)"\s*:/.test(start);
  }
  if (/<(?:xmap-content|sheet|topic|map|node|opml)\b/.test(start)) return true;
  return /^(?:#{1,6}[ \t]+|[ \t]*(?:[-+*]|\d+[.)])[ \t]+)/m.test(text) || /\n[ \t]+\S/.test(text);
}
/** Readable clipboard formats only. `custom` is a MIME->string object or Map, already read by the caller. */
export function parseMindmapClipboard(clipboard = {}, options = {}) {
  if (!clipboard || typeof clipboard !== 'object') fail('INVALID_INPUT', '剪贴板数据无效。');
  const entries = clipboard.custom instanceof Map ? [...clipboard.custom.entries()]
    : clipboard.custom && typeof clipboard.custom === 'object' ? Object.entries(clipboard.custom) : [];
  if (entries.length > 64) fail('TOO_MANY_CLIPBOARD_TYPES', '剪贴板格式数量超过上限。');
  for (const [mime, value] of entries) {
    if (typeof value !== 'string' || !value.trim() || /wenshu|application\/x-graph/i.test(mime)) continue;
    checkText(value);
    if (recognizedText(value)) return parseMindmapText(value, { ...options, format: 'auto' });
  }
  if (typeof clipboard.html === 'string' && /<(?:ul|ol)\b/i.test(clipboard.html)) {
    return parseMindmapText(clipboard.html, { ...options, format: 'html' });
  }
  if (typeof clipboard.text === 'string') {
    if (clipboard.text.length > MINDMAP_LIMITS.inputBytes) fail('INPUT_TOO_LARGE', '剪贴板文本超过 8 MiB 上限。');
    if (recognizedText(clipboard.text)) return parseMindmapText(clipboard.text, { ...options, format: 'auto' });
  }
  return null;
}
