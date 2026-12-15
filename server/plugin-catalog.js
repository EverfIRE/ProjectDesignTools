import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { normalizeExtensionContentContract } from '../public/core/extension-resource.js';
import { normalizePluginRuleTemplate } from './plugin-rules.js';

const ID = /^[a-z][a-z0-9_.-]{0,63}$/;
const VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[a-z0-9]+(?:[.-][a-z0-9]+)*)?$/;
const ENTRY = /^[a-z0-9][a-z0-9_-]{0,62}\.html$/;
const HASH = /^[a-f0-9]{64}$/;
const LIMIT = { catalog:512 * 1024, package:4 * 1024 * 1024, entry:1024 * 1024, state:4 * 1024 * 1024, plugins:128, entries:32, rules:32 };
const CSP = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
const MISSING = '未找到此插件或版本';
const decoder = new TextDecoder('utf-8', { fatal:true });
const digest = value => createHash('sha256').update(value).digest('hex');
const field = (value, pattern) => typeof value === 'string' && pattern.test(value);
const object = value => value && Object.getPrototypeOf(value) === Object.prototype;
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const semver = value => field(value, VERSION) && value.length <= 64;
const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }); };
const invalid = () => fail(502, 'PLUGIN_CATALOG_INVALID', '插件目录的格式或版本无效');
const invalidPackage = () => fail(502, 'PLUGIN_PACKAGE_INVALID', '插件包的格式或版本无效');

function parse(bytes, reject) {
  try { return JSON.parse(decoder.decode(bytes)); }
  catch { return reject(); }
}

function base64url(value, reject) {
  if (!field(value, /^[A-Za-z0-9_-]+$/)) return reject();
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.toString('base64url') !== value) return reject();
  return bytes;
}

function httpsURL(value, base) {
  if (typeof value !== 'string' || !value || value.length > 2048) return invalid();
  let url;
  try { url = new URL(value, base); } catch { return invalid(); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || (base && url.origin !== base.origin)) return invalid();
  return url;
}

function name(value, min, max) {
  if (typeof value !== 'string' || value.trim().length < min || value.length > max) return invalid();
  return value.trim();
}

function normalizePlugin(value, catalogURL) {
  if (!object(value) || !field(value.id, ID) || !semver(value.version)
    || !object(value.package) || !field(value.package.sha256, HASH) || !integer(value.package.bytes, 1, LIMIT.package)
    || !Array.isArray(value.resources) || !integer(value.resources.length, 0, LIMIT.entries)) return invalid();
  const seen = new Set();
  const resources = value.resources.map(resource => {
    if (!object(resource) || !field(resource.resourceType, ID) || seen.has(resource.resourceType) || !field(resource.entry, ENTRY)
      || !Array.isArray(resource.dataVersions) || !integer(resource.dataVersions.length, 1, 16)
      || new Set(resource.dataVersions).size !== resource.dataVersions.length
      || resource.dataVersions.some(version => !integer(version, 1, 65535))) return invalid();
    seen.add(resource.resourceType);
    let contentByVersion;
    if (resource.contentByVersion !== undefined) {
      if (!object(resource.contentByVersion)) return invalid();
      const versions = new Set(resource.dataVersions.map(String));
      const entries = Object.entries(resource.contentByVersion);
      if (!entries.length || entries.some(([version])=>!versions.has(version))) return invalid();
      try {
        contentByVersion = Object.fromEntries(entries.map(([version,contract])=>[version,normalizeExtensionContentContract(contract)]));
      } catch { return invalid(); }
    }
    return { resourceType:resource.resourceType, name:name(resource.name, 1, 120), dataVersions:resource.dataVersions,
      entry:resource.entry, ...(contentByVersion && {contentByVersion}) };
  });
  const templates = value.rules === undefined ? [] : value.rules;
  if (!Array.isArray(templates) || templates.length > LIMIT.rules || Buffer.byteLength(JSON.stringify(templates)) > 64 * 1024) return invalid();
  let rules;
  try { rules = templates.map(normalizePluginRuleTemplate); } catch { return invalid(); }
  if (new Set(rules.map(rule => rule.id)).size !== rules.length || (!resources.length && !rules.length)) return invalid();
  return { id:value.id, version:value.version, name:name(value.name, 1, 120), description:name(value.description ?? '', 0, 500),
    package:{ url:httpsURL(value.package.url, catalogURL).href, bytes:value.package.bytes, sha256:value.package.sha256 }, resources, rules };
}

function verifyCatalog(bytes, keys, catalogURL) {
  const envelope = parse(bytes, invalid);
  if (!object(envelope) || !field(envelope.keyId, ID)) return invalid();
  const key = keys.get(envelope.keyId);
  const payload = base64url(envelope.manifest, invalid), signature = base64url(envelope.signature, invalid);
  if (!key || signature.byteLength !== 64 || !verify(null, payload, key, signature)) {
    return fail(502, 'PLUGIN_CATALOG_SIGNATURE', '无法验证插件目录签名');
  }
  const catalog = parse(payload, invalid);
  if (!object(catalog) || catalog.format !== 'luojian-plugin-catalog' || catalog.version !== 1
    || !Array.isArray(catalog.plugins) || catalog.plugins.length > LIMIT.plugins) return invalid();
  const plugins = catalog.plugins.map(value => normalizePlugin(value, catalogURL));
  if (new Set(plugins.map(plugin => `${plugin.id}/${plugin.version}`)).size !== plugins.length) return invalid();
  return plugins;
}

function verifyPackage(bytes, plugin) {
  if (bytes.byteLength !== plugin.package.bytes || digest(bytes) !== plugin.package.sha256) {
    return fail(502, 'PLUGIN_PACKAGE_DIGEST', '插件包与已签名的大小或摘要不一致');
  }
  const pack = parse(bytes, invalidPackage);
  if (!object(pack) || pack.format !== 'luojian-plugin-package' || pack.version !== 1
    || pack.id !== plugin.id || pack.pluginVersion !== plugin.version || !object(pack.entries)
    || Object.keys(pack.entries).length > LIMIT.entries) return invalidPackage();
  const entries = new Map();
  for (const [file, encoded] of Object.entries(pack.entries)) {
    if (!field(file, ENTRY)) return invalidPackage();
    const buffer = base64url(encoded, invalidPackage);
    if (!integer(buffer.byteLength, 1, LIMIT.entry)) return invalidPackage();
    try { decoder.decode(buffer); } catch { return invalidPackage(); }
    entries.set(file, buffer);
  }
  if (plugin.resources.some(resource => !entries.has(resource.entry))) return invalidPackage();
  return entries;
}

async function download(url, max, fetchImpl) {
  let reader;
  try {
    const response = await fetchImpl(url, { redirect:'error', signal:AbortSignal.timeout(12000), credentials:'omit' });
    if (!response.ok || response.redirected || !response.body) throw new Error('download failed');
    reader = response.body.getReader();
    if (Number(response.headers.get('content-length')) > max) throw new Error('download too large');
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > max) throw new Error('download too large');
      chunks.push(value);
    }
  } catch {
    return fail(502, 'PLUGIN_DOWNLOAD', '读取插件文件失败或超出大小限制');
  } finally {
    await reader?.cancel().catch(() => {});
    reader?.releaseLock();
  }
}

async function readLimited(filename, limit) {
  const handle = await open(filename, 'r');
  try {
    const { size } = await handle.stat();
    if (!integer(size, 1, limit)) throw new Error('插件存储文件大小无效');
    const bytes = Buffer.alloc(size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== size) throw new Error('无法完整读取插件存储文件');
    return bytes.subarray(0, size);
  } finally { await handle.close(); }
}

async function atomicWrite(filename, bytes) {
  const temporary = `${filename}.${randomBytes(8).toString('hex')}.tmp`;
  try {
    const handle = await open(temporary, 'wx', 0o600);
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { await handle.close(); }
    await rename(temporary, filename);
  } finally { await rm(temporary, { force:true }).catch(() => {}); }
}

function publicResource(plugin, resource) {
  return { resourceType:resource.resourceType, name:resource.name, dataVersions:[...resource.dataVersions],
    entryUrl:`/api/plugins/${plugin.id}/${plugin.version}/entries/${resource.entry}`,
    ...(resource.contentByVersion && {contractVersions:Object.keys(resource.contentByVersion).map(Number)}) };
}

function publicPlugin(plugin) {
  return { id:plugin.id, version:plugin.version, name:plugin.name, description:plugin.description,
    resources:plugin.resources.map(resource => publicResource(plugin, resource)),
    ...(plugin.rules.length && { rules:plugin.rules.map(rule => ({ id:rule.id, trigger:{ ...rule.trigger } })) }) };
}

function installedPlugin(record) {
  const { reference, plugin } = record.active;
  const details = plugin ? publicPlugin(plugin) : { id:reference.id, version:reference.version, name:reference.id,
    description:'当前安装记录无法验证目录签名。', resources:[] };
  return { ...details, enabled:record.enabled && !!plugin, previousVersion:record.previous?.plugin?.version ?? null,
    ...(!plugin && { unverified:true }) };
}

export function configuredPluginCatalog(env = process.env) {
  return { url:env.WENSHU_PLUGIN_CATALOG_URL, adminSecret:env.WENSHU_PLUGIN_ADMIN_SECRET,
    trustedPublicKeys:env.WENSHU_PLUGIN_TRUSTED_KEYS ? JSON.parse(env.WENSHU_PLUGIN_TRUSTED_KEYS) : {} };
}

export async function createPluginCatalog(directory, { url, adminSecret, trustedPublicKeys = {}, fetchImpl = globalThis.fetch } = {}) {
  const catalogURL = url ? httpsURL(url) : null;
  if (!object(trustedPublicKeys) || (adminSecret !== undefined && (typeof adminSecret !== 'string' || /\s/.test(adminSecret)))) {
    throw new Error('插件目录配置无效');
  }
  const keys = new Map(Object.entries(trustedPublicKeys).map(([id, encoded]) => {
    const key = encoded?.type === 'public' ? encoded : createPublicKey(encoded);
    if (!field(id, ID) || key.asymmetricKeyType !== 'ed25519') throw new Error('插件目录公钥无效');
    return [id, key];
  }));
  const root = path.join(directory, 'plugin-catalog');
  const statePath = path.join(root, 'state.json');
  const packagePath = plugin => path.join(root, `${plugin.package.sha256}.package.json`);
  const catalogPath = reference => path.join(root, `${reference.catalogHash}.catalog.json`);
  let installed = new Map(), tail = Promise.resolve();
  async function restoreVersion(reference, verified) {
    if (!object(reference) || !field(reference.id, ID) || !semver(reference.version) || !field(reference.catalogHash, HASH)) return invalid();
    const source = httpsURL(reference.catalogURL);
    const cacheKey = `${reference.catalogHash}:${source.href}`;
    if (!verified.has(cacheKey)) {
      try {
        const bytes = await readLimited(catalogPath(reference), LIMIT.catalog);
        const plugins = digest(bytes) === reference.catalogHash ? verifyCatalog(bytes, keys, source) : [];
        verified.set(cacheKey, plugins);
      } catch { verified.set(cacheKey, []); }
    }
    const plugin = verified.get(cacheKey).find(item => item.id === reference.id && item.version === reference.version) ?? null;
    return { reference, plugin };
  }
  try {
    const state = parse(await readLimited(statePath, LIMIT.state), invalid);
    if (!object(state) || state.version !== 1 || !Array.isArray(state.installed) || state.installed.length > LIMIT.plugins) return invalid();
    const verified = new Map();
    for (const record of state.installed) {
      if (!object(record) || typeof record.enabled !== 'boolean') return invalid();
      const active = await restoreVersion(record.active, verified);
      const previous = record.previous === null ? null : await restoreVersion(record.previous, verified);
      const { id, version } = active.reference;
      if (installed.has(id) || (previous && (previous.reference.id !== id || previous.reference.version === version))) return invalid();
      installed.set(id, { active, previous, enabled:record.enabled });
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }

  function activePlugin(id) {
    const record = installed.get(id);
    return record?.enabled ? record.active.plugin : null;
  }
  function admin(authorization) {
    if (!adminSecret) return fail(404, 'PLUGIN_ADMIN_DISABLED', '插件管理未启用');
    const bearer = typeof authorization === 'string' && /^Bearer ([\S]+)$/i.exec(authorization);
    if (!bearer || !timingSafeEqual(Buffer.from(digest(bearer[1]), 'hex'), Buffer.from(digest(adminSecret), 'hex'))) {
      return fail(403, 'PLUGIN_ADMIN_FORBIDDEN', '需要插件管理员身份');
    }
  }
  async function catalog() {
    if (!catalogURL || !keys.size) return fail(503, 'PLUGIN_CATALOG_DISABLED', '尚未配置可信插件目录');
    const bytes = await download(catalogURL, LIMIT.catalog, fetchImpl);
    return { bytes, plugins:verifyCatalog(bytes, keys, catalogURL) };
  }
  function change(task) {
    const result = tail.then(async () => {
      const result = await task();
      const { record, discard } = result;
      const next = new Map(installed).set(record.active.reference.id, record);
      const references = [...next.values()].map(value => ({ active:value.active.reference,
        previous:value.previous?.reference ?? null, enabled:value.enabled }));
      const bytes = JSON.stringify({ version:1, installed:references });
      if (next.size > LIMIT.plugins || Buffer.byteLength(bytes) > LIMIT.state) return fail(409, 'PLUGIN_STATE_LIMIT', '已安装插件达到数量或容量上限');
      await mkdir(root, { recursive:true, mode:0o700 });
      await atomicWrite(statePath, bytes);
      installed = next;
      const discardedPlugin = discard?.plugin;
      if (discardedPlugin && ![...next.values()].some(value => [value.active.plugin, value.previous?.plugin]
        .some(plugin => plugin?.package.sha256 === discardedPlugin.package.sha256))) {
        await rm(packagePath(discardedPlugin), { force:true }).catch(() => {});
      }
      const discardedHash = discard?.reference.catalogHash;
      if (discardedHash && !references.some(value => value.active.catalogHash === discardedHash || value.previous?.catalogHash === discardedHash)) {
        await rm(catalogPath(discard.reference), { force:true }).catch(() => {});
      }
      return installedPlugin(record);
    });
    tail = result.catch(() => {});
    return result;
  }

  const store = {
    admin,
    activeManifest(id) { const plugin = activePlugin(id); return plugin ? structuredClone(plugin) : null; },
    resolveType({pluginId,resourceType,dataVersion}) {
      const plugin = activePlugin(pluginId);
      const resource = plugin?.resources.find(item => item.resourceType === resourceType && item.dataVersions.includes(dataVersion));
      if (!resource) return null;
      const content = resource.contentByVersion?.[dataVersion];
      return { ...publicResource(plugin, resource), pluginId, pluginVersion:plugin.version, dataVersion,
        ...(content && { content:structuredClone(content) }) };
    },
    listEnabled:() => [...installed.keys()].map(activePlugin).filter(Boolean).map(publicPlugin),
    listInstalled:() => [...installed.values()].map(installedPlugin),
    async listCatalog() { return (await catalog()).plugins.map(plugin => ({ ...publicPlugin(plugin), rules:structuredClone(plugin.rules) })); },
    install(id, version) {
      return change(async () => {
        const snapshot = await catalog();
        const plugin = snapshot.plugins.find(value => value.id === id && value.version === version);
        if (!plugin) return fail(404, 'PLUGIN_NOT_FOUND', MISSING);
        const current = installed.get(id);
        if (!current && installed.size >= LIMIT.plugins) return fail(409, 'PLUGIN_STATE_LIMIT', '已安装插件达到数量上限');
        const known = [current?.active.plugin, current?.previous?.plugin].find(value => value?.version === version);
        if (known && JSON.stringify(known) !== JSON.stringify(plugin)) return fail(409, 'PLUGIN_VERSION_CHANGED', '已安装版本的内容或声明发生变化，请使用新版本号');
        const bytes = await download(plugin.package.url, plugin.package.bytes, fetchImpl);
        verifyPackage(bytes, plugin);
        const reference = { id, version, catalogHash:digest(snapshot.bytes), catalogURL:catalogURL.href };
        const active = { reference, plugin };
        await mkdir(root, { recursive:true, mode:0o700 });
        await atomicWrite(packagePath(plugin), bytes);
        await atomicWrite(catalogPath(reference), snapshot.bytes);
        if (current?.active.reference.version === version) return { record:{ ...current, active }, discard:current.active };
        return { record:{ active, previous:current?.active ?? null, enabled:current?.enabled ?? false },
          discard:current?.previous?.reference.version === version ? null : current?.previous };
      });
    },
    setEnabled(id, enabled) {
      return change(async () => {
        const record = installed.get(id);
        if (!record) return fail(404, 'PLUGIN_NOT_FOUND', MISSING);
        if (enabled) {
          const { plugin } = record.active;
          if (!plugin) return fail(409, 'PLUGIN_CATALOG_SIGNATURE', '当前安装记录无法验证目录签名');
          verifyPackage(await readLimited(packagePath(plugin), LIMIT.package), plugin);
        }
        return { record:{ ...record, enabled } };
      });
    },
    rollback(id) {
      return change(async () => {
        const record = installed.get(id);
        const plugin = record?.previous?.plugin;
        if (!plugin) return fail(404, 'PLUGIN_ROLLBACK_UNAVAILABLE', '此插件没有可回滚的版本');
        verifyPackage(await readLimited(packagePath(plugin), LIMIT.package), plugin);
        return { record:{ ...record, active:record.previous, previous:record.active } };
      });
    },
    async readEntry(id, version, entry) {
      const plugin = activePlugin(id);
      if (!plugin || plugin.version !== version || !plugin.resources.some(resource => resource.entry === entry)) return null;
      const body = verifyPackage(await readLimited(packagePath(plugin), LIMIT.package), plugin).get(entry);
      return activePlugin(id) === plugin ? body : null;
    },
  };
  return store;
}

export function createPluginCatalogRoutes(store, { bodyJSON, json, onAdminForbidden }) {
  return async (request, response, pathname) => {
    const entry = /^\/api\/plugins\/([^/]+)\/([^/]+)\/entries\/([^/]+)$/.exec(pathname);
    const resource = /^\/api\/plugins\/([^/]+)\/types\/([^/]+)\/([1-9][0-9]{0,4})$/.exec(pathname);
    const adminRoute = /^\/api\/admin\/plugins(?:\/(catalog|install|enable|disable|rollback))?$/.exec(pathname);
    if (pathname !== '/api/plugins' && !entry && !resource && !adminRoute) return false;
    if (adminRoute) {
      try { store.admin(request.headers.authorization); }
      catch (error) {
        if (error.code === 'PLUGIN_ADMIN_FORBIDDEN') onAdminForbidden?.(request);
        throw error;
      }
    }
    const action = adminRoute?.[1];
    if (request.method !== (action && action !== 'catalog' ? 'POST' : 'GET')) return fail(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
    if (pathname === '/api/plugins') json(response, 200, { plugins:store.listEnabled() });
    else if (resource) {
      const [,pluginId,resourceType,dataVersion] = resource;
      if (!field(pluginId,ID) || !field(resourceType,ID)) return fail(404,'PLUGIN_TYPE_NOT_FOUND','未找到此扩展资料类型或版本');
      const descriptor = store.resolveType({pluginId,resourceType,dataVersion:Number(dataVersion)});
      if (!descriptor) return fail(404,'PLUGIN_TYPE_NOT_FOUND','未找到此扩展资料类型或版本');
      json(response,200,descriptor);
    } else if (entry) {
      const body = await store.readEntry(...entry.slice(1));
      if (!body) return fail(404, 'PLUGIN_ENTRY_NOT_FOUND', '未找到此插件入口');
      response.writeHead(200, { 'Content-Type':'text/html; charset=utf-8', 'Content-Length':body.byteLength,
        'Cache-Control':'no-store', 'Content-Security-Policy':CSP });
      response.end(body);
    } else if (!action) json(response, 200, { plugins:store.listInstalled() });
    else if (action === 'catalog') json(response, 200, { plugins:await store.listCatalog() });
    else {
      const { id, version } = await bodyJSON(request, 2048);
      if (!field(id, ID) || (action === 'install' && !semver(version))) return fail(400, 'PLUGIN_SELECTION_INVALID', '插件 ID 或版本无效');
      const result = action === 'install' ? await store.install(id, version) : action === 'rollback' ? await store.rollback(id)
        : await store.setEnabled(id, action === 'enable');
      json(response, 200, result);
    }
    return true;
  };
}
