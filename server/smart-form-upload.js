import { SMART_ATTACHMENT_LIMIT } from '../public/core/smart-document-attachment.js';
import { SMART_DOCUMENT_LIMITS } from '../public/core/smart-document.js';
import { PROJECT_MEDIA_BYTES } from '../public/core/project-asset-types.js';
import { isSmartFormId } from './smart-form-state.js';

export const SMART_FORM_UPLOAD_TYPE = 'application/vnd.wenshu.smart-form-submission';
const maxMetadataBytes = 1024 * 1024;
export const SMART_FORM_UPLOAD_MAX_BYTES = 4 + maxMetadataBytes + PROJECT_MEDIA_BYTES;

function invalidUpload() {
  return Object.assign(Error('附件提交不完整或格式无效，请重新选择文件后提交'), { status:400, code:'INVALID_FORM_UPLOAD' });
}

// A length-prefixed JSON descriptor is followed by the files in descriptor order.
// The iterator never collects file bytes between writes to the staging directory.
export async function readSmartFormUpload(request, consume) {
  if (request.headers['content-encoding'] && request.headers['content-encoding'] !== 'identity') throw invalidUpload();
  const stream = request.iterator({ destroyOnReturn:false });
  let buffered = Buffer.alloc(0);
  async function* chunks(length) {
    while (length > 0) {
      if (!buffered.length) {
        const next = await stream.next();
        if (next.done) throw invalidUpload();
        buffered = next.value;
      }
      const count = Math.min(length, buffered.length);
      yield buffered.subarray(0, count);
      buffered = buffered.subarray(count);
      length -= count;
    }
  }
  async function bytes(length) {
    const buffer = Buffer.alloc(length);
    let offset = 0;
    for await (const chunk of chunks(length)) offset += chunk.copy(buffer, offset);
    return buffer;
  }
  try {
    const size = (await bytes(4)).readUInt32BE();
    if (!size || size > maxMetadataBytes) throw invalidUpload();
    let header;
    try { header = JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(await bytes(size))); }
    catch { throw invalidUpload(); }
    if (!header || typeof header !== 'object' || Array.isArray(header)) throw invalidUpload();
    const { files, ...input } = header;
    if (!Array.isArray(files) || !files.length || files.length > SMART_DOCUMENT_LIMITS.fields * SMART_ATTACHMENT_LIMIT) throw invalidUpload();
    const counts = new Map();
    for (const file of files) {
      if (!file || typeof file !== 'object' || Array.isArray(file)
        || Object.keys(file).some(key => !['questionId', 'name', 'mime', 'size', 'captured'].includes(key))
        || !isSmartFormId(file.questionId) || typeof file.name !== 'string' || typeof file.mime !== 'string'
        || file.mime.length > 125 || !Number.isSafeInteger(file.size) || file.size <= 0
        || file.captured !== undefined && typeof file.captured !== 'boolean') throw invalidUpload();
      const count = (counts.get(file.questionId) ?? 0) + 1;
      if (count > SMART_ATTACHMENT_LIMIT) throw invalidUpload();
      counts.set(file.questionId, count);
    }
    return await consume(input, files, chunks, async () => {
      if (buffered.length || !(await stream.next()).done || !request.complete) throw invalidUpload();
    });
  } catch (error) {
    if (request.aborted) throw invalidUpload();
    throw error;
  } finally {
    await stream.return();
  }
}
