import { createHash, randomBytes } from 'node:crypto';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { normalizeSmartFieldTemplate } from '../public/core/smart-document-field-templates.js';
import { smartHyperlinkAddress } from '../public/core/smart-document-hyperlink.js';
import { openRelativeFile, safeRoot } from './backup-files.js';

export const ENTERPRISE_FIELD_TEMPLATE_ID = /^fte_[a-f0-9]{32}$/u;
export const ENTERPRISE_FIELD_TEMPLATE_LIMIT = 256;
const folder = '.smart-field-templates';
const maxFileBytes = 4 * 1024 * 1024;
const statusError = (status, code, message) => Object.assign(new Error(message), { status, code });
const unavailable = () => statusError(503, 'FIELD_TEMPLATE_STORE_UNAVAILABLE', '企业字段模板库暂不可用');
const hash = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

export function normalizeEnterpriseFieldTemplate(input) {
  const field = normalizeSmartFieldTemplate(input);
  if (field.type === 'url' && field.defaultValue != null) {
    const address = new URL(smartHyperlinkAddress(field.defaultValue));
    if (address.username || address.password || /^\/api\/projects\/[^/]+\/assets(?:\/|$)/u.test(address.pathname)) {
      throw Error('企业模板的超链接默认值需使用可跨工程访问的链接');
    }
  }
  return field;
}

export function createEnterpriseFieldTemplateStore(directory) {
  const root = path.join(directory, folder);
  const queues = new Map();
  const scopeOf = ({ appId, companyId }) => hash([appId, companyId]);
  const authorOf = ({ appId, companyId, userId }) => hash([appId, companyId, userId]);
  const view = ({ id, field, author }, user) => ({ id, field, owned:author === user });

  async function read(scope) {
    let file;
    try {
      file = await openRelativeFile(directory, `${folder}/${scope}.json`, maxFileBytes);
      if (file.info.nlink !== 1) throw unavailable();
      const data = JSON.parse(await file.handle.readFile('utf8'));
      if (data?.version !== 1 || !Array.isArray(data.templates) || data.templates.length > ENTERPRISE_FIELD_TEMPLATE_LIMIT) throw unavailable();
      const ids = new Set();
      return data.templates.map(({ id, author, field }) => {
        if (typeof id !== 'string' || !ENTERPRISE_FIELD_TEMPLATE_ID.test(id) || ids.has(id)
          || typeof author !== 'string' || !/^[a-f0-9]{64}$/u.test(author)) throw unavailable();
        ids.add(id);
        return { id, author, field:normalizeEnterpriseFieldTemplate(field) };
      });
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw unavailable();
    } finally { await file?.handle.close(); }
  }

  async function syncCatalogue(allowMissing = false) {
    if (process.platform === 'win32') return;
    try {
      await safeRoot(root);
      for (const target of [root, directory]) {
        const handle = await open(target, 'r');
        try { await handle.sync(); }
        finally { await handle.close(); }
      }
    } catch (error) {
      if (!allowMissing || error.code !== 'ENOENT') throw unavailable();
    }
  }

  async function write(scope, templates, authorize) {
    const temporary = path.join(root, `.${randomBytes(16).toString('hex')}.tmp`);
    const content = JSON.stringify({ version:1, templates });
    if (Buffer.byteLength(content) > maxFileBytes) throw statusError(409, 'FIELD_TEMPLATE_LIMIT', '企业字段模板库已达到存储上限');
    let created = false;
    try {
      await mkdir(root, { mode:0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
      await safeRoot(root);
      const file = await open(temporary, 'wx', 0o600);
      created = true;
      try { await file.writeFile(content); await file.sync(); }
      finally { await file.close(); }
      authorize();
      await rename(temporary, path.join(root, `${scope}.json`));
      await syncCatalogue();
    } catch (error) {
      if (error.status === 401 || error.status === 403) throw error;
      throw unavailable();
    } finally { if (created) await rm(temporary, { force:true }).catch(() => {}); }
  }

  function mutate(scope, callback) {
    const task = (queues.get(scope) ?? Promise.resolve()).then(async () => callback(await read(scope)));
    const settled = task.catch(() => {});
    queues.set(scope, settled);
    void settled.then(() => { if (queues.get(scope) === settled) queues.delete(scope); });
    return task;
  }

  async function list(identity) {
    const records = await read(scopeOf(identity)), author = authorOf(identity);
    return records.map(record => view(record, author));
  }

  function share(identity, field, authorize) {
    const scope = scopeOf(identity), author = authorOf(identity);
    return mutate(scope, async records => {
      authorize();
      const existing = records.find(record => record.author === author && record.field.type === field.type && record.field.title === field.title);
      if (existing && JSON.stringify(existing.field) === JSON.stringify(field)) {
        await syncCatalogue();
        return view(existing, author);
      }
      if (!existing && records.length >= ENTERPRISE_FIELD_TEMPLATE_LIMIT) throw statusError(409, 'FIELD_TEMPLATE_LIMIT', '企业字段模板数量已达上限');
      const record = { id:existing?.id ?? `fte_${randomBytes(16).toString('hex')}`, author, field };
      await write(scope, [record, ...records.filter(item => item !== existing)], authorize);
      return view(record, author);
    });
  }

  function unshare(identity, id, authorize) {
    const scope = scopeOf(identity), author = authorOf(identity);
    return mutate(scope, async records => {
      authorize();
      const record = records.find(item => item.id === id);
      if (!record) return syncCatalogue(true);
      if (record.author !== author) throw statusError(403, 'FIELD_TEMPLATE_NOT_AUTHOR', '只有模板发布者可取消企业共享');
      await write(scope, records.filter(item => item !== record), authorize);
    });
  }

  return { list, share, unshare };
}
