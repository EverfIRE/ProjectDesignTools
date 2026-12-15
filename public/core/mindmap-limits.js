/** Deliberately bounded, offline mind-map imports. Shared by browser and Node. */
export const MINDMAP_LIMITS = Object.freeze({
  inputBytes: 8 * 1024 * 1024,
  archiveBytes: 16 * 1024 * 1024,
  entries: 1024,
  expandedBytes: 64 * 1024 * 1024,
  ratio: 200,
  topicDepth: 128,
  xmlDepth: 256,
  xmlElements: 50000,
  jsonDepth: 512,
  nodes: 2000,
  edges: 10000,
  documents: 50,
  label: 2048,
  outputBytes: 2 * 1024 * 1024 - 8192,
});

export class MindmapImportError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'MindmapImportError';
    this.code = code;
  }
}
export function fail(code, message) { throw new MindmapImportError(code, message); }
export const byteLength = text => new TextEncoder().encode(text).byteLength;
export function checkText(source) {
  if (typeof source !== 'string') fail('INVALID_INPUT', '脑图内容必须是文本。');
  if (source.length > MINDMAP_LIMITS.inputBytes || byteLength(source) > MINDMAP_LIMITS.inputBytes) {
    fail('INPUT_TOO_LARGE', '脑图文本超过 8 MiB 上限。');
  }
  if (!source.trim()) fail('EMPTY_INPUT', '脑图内容为空。');
  return source.replace(/^\uFEFF/, '');
}
