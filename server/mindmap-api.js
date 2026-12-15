import { inflateRaw } from 'node:zlib';
import { promisify } from 'node:util';
import { parseMindmapFile, MINDMAP_LIMITS } from '../public/core/mindmap-import.js';

const inflate = promisify(inflateRaw);
const contentTypes = new Set(['application/octet-stream','application/zip','application/x-xmind','application/xml','text/xml','text/plain','text/markdown','application/json']);
let activeParses = 0;

/** The caller authenticates a project session before reading any file bytes. */
export async function parseMindmapRequest(request, url, RequestError) {
  const fail = (status, code, message) => { request.resume(); throw new RequestError(status, code, message); };
  const filename = url.searchParams.get('filename');
  if (!filename || filename.length > 256 || /[\x00-\x1f/\\]/.test(filename)) fail(400,'INVALID_FILENAME','请在 filename 参数中提供脑图文件名');
  if ([...url.searchParams.keys()].some(key => key !== 'filename') || url.searchParams.getAll('filename').length !== 1) fail(400,'INVALID_INPUT','只接受一个 filename 参数');
  const type = (request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!contentTypes.has(type)) fail(415,'CONTENT_TYPE','请发送脑图文件的原始字节，不使用 multipart 或 Base64 包装');
  const limit = MINDMAP_LIMITS.archiveBytes;
  if (Number(request.headers['content-length']) > limit) fail(413,'MINDMAP_TOO_LARGE',`脑图文件不能超过 ${limit / 1024 / 1024} MiB`);
  if (activeParses >= 2) fail(429,'MINDMAP_BUSY','脑图解析任务已满，请稍后重试');
  activeParses++;
  try {
    const chunks = []; let length = 0;
    for await (const chunk of request.iterator({destroyOnReturn:false})) {
      length += chunk.length;
      if (length > limit) fail(413,'MINDMAP_TOO_LARGE',`脑图文件不能超过 ${limit / 1024 / 1024} MiB`);
      chunks.push(chunk);
    }
    return await parseMindmapFile(Buffer.concat(chunks,length), {
      filename,
      // Node 22 compatibility: never rely on newer DecompressionStream formats on the server.
      inflateRaw: async (bytes, options = {}) => new Uint8Array(await inflate(bytes,{maxOutputLength:typeof options==='number'?options:options.maxOutputBytes??options.maxBytes??MINDMAP_LIMITS.expandedBytes})),
    });
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(/LIMIT|LARGE|SIZE|RATIO/.test(error.code ?? '')?413:400,error.code??'INVALID_MINDMAP',error.message || '脑图文件无法解析');
  } finally { activeParses--; }
}
