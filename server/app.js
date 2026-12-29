import {createReleaseStatus} from './release-status.js';
import {archiveDirectory,packPage,unpackPage} from '../public/core/document-archive.js';
import {createAiChecks} from './ai-rules.js';
import {aiRuleViolations,auditsFiles,enforceAiWrite,allowedAiFilename} from '../public/core/ai-audit.js';
import {editingGuide} from '../public/core/editing-guide.js';
import {createMcpLogin,retainMcpGrants,mcpActor} from './mcp-login.js';
import {atLeast,permissionFor,visibleProject,assetAllowed,checkPageChanges,savePageVersions,restoreChanges} from './page-permissions.js';
import {createWpsAdminAccess} from './wps-admin-access.js';
import {expandTextEdit,expandBoardMove} from '../public/core/collaboration-updates.js';
import {createRuntimeActivity,wpsSummary} from './runtime-activity.js';
import {createLiveEdits,liveEditSize} from './live-edits.js';
import {peerPatch,projectUpdates} from './collaboration-updates.js';
import {resourcePresence} from './resource-presence.js';
import {createDeviceProfiles} from './device-profile.js';
import {isLocalProfileRequest} from './local-profile.js';
import {shaderToyMediaPath,shaderToyMedia} from './gpu-shadertoy-media.js';
import { ACCESS_MODES, accessMode, projectAccess, passwordRequired } from './project-access.js';
import {createWpsAuthentication} from './wps-auth.js';
import {createBrowserSessions} from './browser-sessions.js';
import { checkWpsDirectory, createWpsDepartmentDirectory, validDirectoryCheckIds, WPS_PERSON_INFO_BATCH_LIMIT } from './wps-department-directory.js';
import { createWpsCloudFiles, WPS_CLOUD_SELECTION_LIMIT } from './wps-cloud-files.js';
import { createWpsCloudDbsheet } from './wps-cloud-dbsheet.js';
import { configuredWpsMessageProvider, configuredWpsMessageGroups, createSmartButtonMessages, SMART_BUTTON_MESSAGE_RUN_LIMIT,
  SMART_BUTTON_MESSAGE_RUN_TTL, wpsMessageRunUnknown } from './smart-button-messages.js';
import { configuredSmartButtonAirScripts, createSmartButtonAirScripts } from './smart-button-airscripts.js';
import { createSmartButtonDelays } from './smart-button-delays.js';
import { configuredWpsCardCallback, createWpsCardCallbacks, WPS_CARD_CALLBACK_PATH, wpsCardCallbackError } from './wps-card-callback.js';
import {normalizeWpsAccess,withWpsParticipantName,wpsRole,wpsOwner} from './wps-policy.js';
import {createWpsProjectDirectory} from './wps-project-directory.js';
import http from 'node:http';
import {createDuckDns,maintenanceDomain,savedPublicEndpoint} from './duckdns.js';
import {isolateDomainTls} from './duckdns-https.js';
import {workspaceHttpsOrigin} from '../public/core/workspace-origin.js';
import {listenOn,startLanAliases,startLanHttp,redirectToLan} from './lan-listeners.js';
import https from 'node:https';
import { loadServerTls, publicHttpsOrigin } from './local-tls.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { realpath, stat, readFile } from 'node:fs/promises';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { applyOperations, validateProject, LIMITS } from '../public/core/operations.js';
import { projectCapabilities } from '../public/core/project-capabilities.js';
import { compactProject, hydrateResourceBlocks } from '../public/core/resources.js';
import { createStorage, DEDUPE_LIMIT } from './storage.js';
import {readExampleProject} from './example-project.js';
import { createSmartFormRoutes, removeMissingSmartFormTargets } from './smart-form-routes.js';
import {createRecycleAdmin} from './recycle-admin.js';
import { enqueue } from './queue.js';
import { createMediaStorage, MEDIA_LIMITS, MEDIA_RECEIPT_WINDOW } from './media.js';
import { configuredPluginConnections, configureRule, stageRuleEvents, stageRuleTimers, ruleForJob, setRuleJob } from './plugin-rules.js';
import { createActionPreparation } from './action-preparation.js';
import { projectAssetFileLimit, projectAssetMime } from '../public/core/project-asset-types.js';
import { requestBodyTimeouts, watchRequestBody } from './request-body-deadline.js';
import { derivePasswordKey } from './password.js';
import { collectMediaReferences, prepareProjectBackup, sendProjectBackup } from './backup.js';
import {projectMediaIds, projectOwnedMediaId} from '../public/core/embedded-media.js';
import {projectNoteFiles} from '../public/core/model-notes.js';
import {VIDEO_PLAYER_ORIGINS} from '../public/core/board-video.js';
import {boardAssetError, boardAssetIds} from '../public/core/visual-board.js';
import { createProjectImports } from './project-imports.js';
import { restoreValidatedBackup } from './restore.js';
import { compileAction, planGeneratedGraphOperations } from './automation-actions.js';
import { createProjectCommitter } from './project-commit.js';
import { assertExtensionContent } from '../public/core/extension-resource.js';
import { createAutomationAPI } from './automation-api.js';
import { createAiAPI } from './ai-api.js';
import { configuredAiClients, configuredAiProxies, aiMutationReceipt, aiMutationResponse } from './ai-state.js';
import { createPageRenderer } from './page-renderer.js';
import { createRenderingPlugins } from './rendering-plugins.js';
import { configuredPluginCatalog, createPluginCatalog, createPluginCatalogRoutes } from './plugin-catalog.js';
import { createEnterpriseFieldTemplateStore, ENTERPRISE_FIELD_TEMPLATE_ID, normalizeEnterpriseFieldTemplate } from './smart-document-enterprise-templates.js';
import { safeWpsCloudDownloadUrl, smartWpsRelationSourceId, stableWpsCloudOriginalLink } from '../public/core/smart-document-wps-source.js';
import { normalizeSmartWpsAttachmentReference } from '../public/core/smart-document-attachment.js';
import { supportsSmartAutomaticLinkView } from '../public/core/smart-document.js';
import { smartDocumentAttachmentItems, portableMediaReference } from '../public/core/smart-document-media.js';
import { normalizeSmartDepartments } from '../public/core/smart-document-department.js';
import { SMART_PERSON_INFO_PARTS, smartPersonInfoContactId } from '../public/core/smart-document-person-info.js';
import { resourceBlocks } from '../public/core/resources.js';
import { createBoundedCache } from '../public/core/bounded-cache.js';
import { smartAutomationContactId, contactSearchKey } from '../public/core/smart-document-contact-actor.js';
import { resolveSmartAutomationDocument, smartAutomationWpsSourceGroups, smartAutomationWpsSourceInputs } from '../public/core/smart-document-automation-events.js';
import { SMART_AUTOMATION_PROJECT_INBOX } from '../public/core/smart-document-automation.js';
import { normalizeWpsAvatarUrl } from '../public/core/wps-identity.js';
import { commitSmartNotifications, dueSmartNotifications, initialSmartNotifications, markSmartNotificationsRead, needsSmartNotificationTick,
  SMART_NOTIFICATION_ID, SMART_NOTIFICATION_INBOX_LIMIT, smartNotificationInbox, smartNotificationRecipients,
  cancelContactReminder, CONTACT_REMINDER_ID, countNewSmartNotificationRecipients, normalizeContactReminderIntents,
  observeSmartWpsSources, recoverContactReminderReceipt, stageContactReminders } from './smart-notifications.js';
import { configuredWpsNotificationProjects, createSmartWpsNotificationDelivery } from './smart-notification-wps.js';

const VERSION = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version;
const ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const wpsSourceWatchInterval = 30_000;
const wpsSourceWatchLimit = 128;
const wpsSourceReadConcurrency = 4;
const wpsSourceWatchKey = (projectId, sources) => JSON.stringify([projectId, ...sources.map(source => source.id)]);
const OP_ID = /^[A-Za-z0-9_-]{1,128}$/;
const SESSION_MS = 24 * 60 * 60 * 1000;
const BODY_LIMIT = 8 * 1024 * 1024;
const WS_LIMIT = 2 * 1024 * 1024;
const PERSON_INFO_BODY_LIMIT = 16 * 1024;
const WPS_CLOUD_ID = /^[A-Za-z0-9_-]{1,128}$/u;
const WPS_CLOUD_VIEWS = new Set(['recent', 'personal', 'shared', 'starred', 'frequent', 'libraries', 'folder']);
const PERSON_INFO_LENGTHS = Object.freeze({ department: 1024, manager: 128, email: 254, employeeId: 100 });
const PEER_COLORS = ['#168573', '#4d79b0', '#b47428', '#b45c75', '#7962ac', '#657784'];
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon',
  '.gif': 'image/gif', '.webp': 'image/webp', '.mp4': 'video/mp4', '.webm': 'video/webm', '.ogv': 'video/ogg', '.ogg': 'video/ogg',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json',
};

class RequestError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

function inputString(value, label, max, min = 1, trim = true) {
  if (typeof value !== 'string') throw new RequestError(400, 'INVALID_INPUT', `${label}必须填写`);
  const result = trim ? value.trim() : value;
  if (result.length < min || result.length > max) throw new RequestError(400, 'INVALID_INPUT', `${label}长度应为 ${min}–${max} 个字符`);
  return result;
}

function sameOrigin(request) {
  if (!request.headers.origin) return true;
  try {
    const origin = new URL(request.headers.origin);
    // A local reverse proxy may terminate TLS; it must preserve Host and supply this header.
    const protocol = request.socket.encrypted || request.headers['x-forwarded-proto'] === 'https' ? 'https:' : 'http:';
    return origin.origin === `${protocol}//${request.headers.host}` && request.headers.origin === origin.origin;
  } catch { return false; }
}

function headers(response, workspace) {
  const players = workspace ? ' ' + Object.values(VIDEO_PLAYER_ORIGINS).join(' ') : '';
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Frame-Options', 'SAMEORIGIN');
  response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: http: https:; media-src 'self' blob: http: https:; font-src 'self' data:; connect-src 'self'; frame-src 'self' blob:" + players + "; object-src 'none'; base-uri 'none'; frame-ancestors 'self'");
}

function json(response, status, value) {
  if (response.destroyed || response.headersSent) return;
  const body = JSON.stringify(value);
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  response.end(body);
}

async function bodyJSON(request, limit = BODY_LIMIT) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
    request.resume();
    throw new RequestError(415, 'CONTENT_TYPE', '请使用 application/json 请求');
  }
  const tooLarge = () => new RequestError(413, 'PAYLOAD_TOO_LARGE', `请求数据不能超过 ${limit / (1024 * 1024)} MB`);
  if (Number(request.headers['content-length']) > limit) {
    request.resume();
    throw tooLarge();
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) throw tooLarge();
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks, length).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
    return value;
  } catch { throw new RequestError(400, 'INVALID_JSON', '请求中包含无效 JSON'); }
}

function personInfoRequests(body) {
  const { requests } = body;
  const valid = entry => entry && typeof entry === 'object' && !Array.isArray(entry)
    && Object.keys(entry).length === 2 && typeof entry.contactId === 'string' && /^wps:[a-f0-9]{64}$/.test(entry.contactId)
    && Array.isArray(entry.parts) && entry.parts.length > 0 && entry.parts.length <= Object.keys(SMART_PERSON_INFO_PARTS).length
    && entry.parts.every(part => typeof part === 'string' && Object.hasOwn(SMART_PERSON_INFO_PARTS, part))
    && new Set(entry.parts).size === entry.parts.length;
  if (Object.keys(body).length !== 1 || !Array.isArray(requests) || !requests.length || requests.length > WPS_PERSON_INFO_BATCH_LIMIT
    || !requests.every(valid) || new Set(requests.map(entry => entry.contactId)).size !== requests.length) {
    throw new RequestError(400, 'INVALID_INPUT', '人员信息查询的联系人或选项无效');
  }
  return requests;
}

function* projectSmartDocuments(project) {
  for (const resource of project.resources ?? []) if (resource.type === 'smartTable') yield resource.smartTable;
  const pages = (project.pages ?? []).filter(page => !page.archived);
  for (const block of resourceBlocks({ pages, home: project.home })) {
    if (block.type === 'smartTable' && block.smartTable && !block.resourceId) yield block.smartTable;
  }
}

function hasWpsAttachment(project, { url, wpsSource: { driveId, fileId } }) {
  for (const document of projectSmartDocuments(project)) {
    for (const file of smartDocumentAttachmentItems(document)) {
      if (file.url === url && file.wpsSource?.driveId === driveId && file.wpsSource.fileId === fileId) return true;
    }
  }
  return false;
}

function assertPersonInfoConfigured(project, requests) {
  const remaining = new Map(requests.map(({ contactId, parts }) => [contactId, new Set(parts)]));
  for (const document of projectSmartDocuments(project)) for (const table of document.tables) {
    for (const source of table.fields) {
      // The document validator requires exactly one result column for each selected part.
      const parts = source.personInfoSettings?.parts;
      if (!parts?.length) continue;
      for (const record of table.records) {
        const id = smartPersonInfoContactId(source, record);
        const pending = remaining.get(id);
        if (!pending) continue;
        for (const part of parts) pending.delete(part);
        if (!pending.size) remaining.delete(id);
        if (!remaining.size) return;
      }
    }
  }
  throw new RequestError(403, 'WPS_DIRECTORY_FORBIDDEN', '此项目的已保存表格未授权查询这些人员信息');
}

function limiter() {
  const windows = new Map();
  return {
    allow(key, limit, duration) {
      const now = Date.now();
      let window = windows.get(key);
      if (!window || window.expires <= now) { window = { count: 0, expires: now + duration }; windows.set(key, window); }
      return ++window.count <= limit;
    },
    prune() { const now = Date.now(); for (const [key, value] of windows) if (value.expires <= now) windows.delete(key); },
  };
}

function emptyDocument() {
  return { id: `d_${randomBytes(8).toString('hex')}`, name: '画布 1', mode: 'graph', source: '', graph: { direction: 'LR', nodes: [], edges: [], groups: [] } };
}

// POST /projects also accepts pasted/imported content. The creator need not
// have written it, and this request is not a verified backup or a saved edit.
function projectFromSeed(seed) {
  const project = validateProject(seed,{compact:true});
  for (const item of [project.home,...project.documents,...(project.resources ?? [])]) delete item.paragraphAuthors;
  let repacked = false;
  for (const page of project.pages) {
    delete page.paragraphAuthors;
    if (!page.vault) continue;
    // Validate the aggregate expansion limit above before opening any vault.
    const restored = unpackPage(page);
    if (restored.paragraphAuthors === undefined) continue;
    delete restored.paragraphAuthors;
    packPage(restored,page.vault.at);
    page.vault = restored.vault;
    repacked = true;
  }
  return repacked ? validateProject(project,{compact:true}) : project;
}

export const DEFAULT_DATA_DIR = fileURLToPath(new URL('../data/', import.meta.url));

function configuredWpsDepartmentDirectory(env = process.env) {
  const companyId = env.WENSHU_WPS_DIRECTORY_COMPANY_ID;
  const rootDepartmentId = env.WENSHU_WPS_DIRECTORY_ROOT_ID;
  if (!companyId || !rootDepartmentId) return undefined;
  try {
    return createWpsDepartmentDirectory({ appId: env.WENSHU_WPS_APP_ID, appSecret: env.WENSHU_WPS_APP_SECRET, companyId, rootDepartmentId,
      readEnterpriseMailbox: env.WENSHU_WPS_DIRECTORY_MAILBOX === '1' });
  } catch {
    return undefined;
  }
}

function configuredWpsCloudFiles(env = process.env, forRelations = false) {
  if (env[forRelations ? 'WENSHU_WPS_CLOUD_RELATIONS' : 'WENSHU_WPS_CLOUD_FILES'] !== '1') return undefined;
  try { return createWpsCloudFiles({ appId: env.WENSHU_WPS_APP_ID, appSecret: env.WENSHU_WPS_APP_SECRET }); }
  catch { return undefined; }
}

function configuredWpsCloudDbsheet(env = process.env) {
  if (env.WENSHU_WPS_CLOUD_RELATIONS !== '1') return undefined;
  try { return createWpsCloudDbsheet({ appId: env.WENSHU_WPS_APP_ID, appSecret: env.WENSHU_WPS_APP_SECRET }); }
  catch { return undefined; }
}

/** Start the real LAN application. Tokens remain in memory; all acknowledged edits are on disk. */
export async function createApp({ dataDir = DEFAULT_DATA_DIR, port = 0, host = '127.0.0.1', publicDir = fileURLToPath(new URL('../public/', import.meta.url)),
  renderer: suppliedRenderer, renderOptions = {}, tls, publicUrl, access, accessMode:entryMode=access?.mode, standardPorts=false, httpAddress, httpPort, wpsOAuthClient, desktopNickname, monitorKey, initialWpsMembers, recycleNow=Date.now,
  wpsEnv = process.env, wpsDepartmentDirectory = configuredWpsDepartmentDirectory(wpsEnv), wpsDirectoryCheck = checkWpsDirectory,
  wpsEnterpriseContacts = wpsEnv.WENSHU_WPS_ENTERPRISE_CONTACTS === '1',
  wpsPartnerContacts = wpsEnv.WENSHU_WPS_PARTNER_CONTACTS === '1',
  wpsCloudFiles = configuredWpsCloudFiles(wpsEnv),
  wpsCloudDbsheet = configuredWpsCloudDbsheet(wpsEnv), wpsCloudRelationFiles = wpsCloudFiles ?? configuredWpsCloudFiles(wpsEnv, true),
  wpsCloudWiki = wpsEnv.WENSHU_WPS_CLOUD_WIKI === '1',
  wpsMessageProvider = configuredWpsMessageProvider(wpsEnv), wpsMessageGroups = configuredWpsMessageGroups(),
  wpsAirScripts = configuredSmartButtonAirScripts(), wpsAirScriptFetch = globalThis.fetch,
  wpsNotificationProjectIds = configuredWpsNotificationProjects(),
  wpsCardCallback = configuredWpsCardCallback(),
  automationNow = Date.now, automationTickMs = 30_000, requestBodyTimeouts: suppliedBodyTimeouts,
  materialPlugin, aiClients, aiTrustedProxies, pluginCatalog: pluginCatalogOptions = configuredPluginCatalog(), pluginConnections } = {}) {
  if (!Number.isInteger(Number(port)) || Number(port) < 0 || Number(port) > 65535) throw new Error('PORT 必须是 0–65535 之间的整数');
  if (typeof automationNow !== 'function' || !Number.isSafeInteger(automationTickMs) || automationTickMs < 0 || automationTickMs > 2 ** 31 - 1) {
    throw Error('智能表格到期调度参数无效');
  }
  const readLimit = (key,fallback) => {
    const n = Number(process.env[key] || fallback);
    if (!Number.isSafeInteger(n) || n < 1 || n > 10000) throw Error(key + ' 必须为 1–10000 的整数');
    return n;
  };
  const maxClients=readLimit('WENSHU_MAX_CLIENTS',1024);
  const maxRoomClients=Math.min(maxClients,readLimit('WENSHU_PROJECT_CLIENTS',256));
  const bodyTimeouts = requestBodyTimeouts(suppliedBodyTimeouts);
  const ruleConnections = configuredPluginConnections(pluginConnections);
  const actionPreparation = createActionPreparation();
  const aiClientRegistry = configuredAiClients(aiClients);
  const aiProxyAllowed = configuredAiProxies(aiTrustedProxies);
  function notificationTime() {
    const time = automationNow();
    if (!Number.isSafeInteger(time) || time < 0 || time > 8640000000000000) throw Error('智能表格到期调度时间无效');
    return time;
  }
  const automationStartedAt = notificationTime();
  const publicRoot = path.resolve(publicDir);
  const publicDirectory = await realpath(publicRoot).catch(error=>{
    if(error.code==='ENOENT')return publicRoot;
    throw error;
  });
  const storage = await createStorage(dataDir,{publicDirectory,recycleNow});
  let media, imports, server, serverTls, publicOrigin, domainTls, publicCert, stored, pluginCatalog, browserSessions;
  try {
    browserSessions = await createBrowserSessions(storage);
    if(entryMode&&!tls)throw Error('统一访问地址需要 HTTPS。');
    if(entryMode){
      stored=await savedPublicEndpoint(storage.directory);
      const name=access?.alias||access?.hostname;
      if(name&&!name.endsWith('.duckdns.org')&&name!==access?.address)
        tls={...tls,names:[tls.names,name].filter(Boolean).join(',')};
    }
    if (tls) serverTls = await loadServerTls(storage.directory, host, tls);
    if(serverTls?.caPath&&entryMode){
      if(access?.mode==='domain'&&access.hostname.endsWith('.duckdns.org')){
        if(stored?.domain!==access.hostname||stored.address!==access.address)
          throw Error('未找到与所选域名和网卡匹配的 DuckDNS 证书配置。');
        publicCert=createDuckDns({data:storage.directory,host,selected:access,
          ensurePort:async()=>{if(!lanPorts?.https&&server.address()?.port!==443)throw Error('需要 443 端口');},
          releasePort:()=>{}});
        domainTls=publicCert;
      }else if(stored){
        // A valid previous certificate lets old bookmarks reach the redirect.
        // No DNS write or renewal is allowed while the hostname is inactive.
        domainTls=maintenanceDomain(storage.directory);
      }
    }
    publicOrigin=publicHttpsOrigin(publicUrl,serverTls?.options.cert);
    server = serverTls ? https.createServer(serverTls.options) : http.createServer();
    server.keepAliveTimeout = 15000;
    media = await createMediaStorage(storage.directory, storage.records, {isLegacyProject:storage.isLegacyProject,recycle:storage.recycle});
    pluginCatalog = await createPluginCatalog(storage.directory, pluginCatalogOptions);
    imports = await createProjectImports({ dataDir: storage.directory });
  }
  catch (error) { await storage.close(); throw error; }
  const protocol = serverTls ? 'https' : 'http';
  const enterpriseFieldTemplates = createEnterpriseFieldTemplateStore(storage.directory);
  const rooms = new Map([...storage.records].map(([id, record]) => [id, { record, clients: new Map(), queue: Promise.resolve(), queued: 0, storageError: false }]));
  const demoCreations = new Map();
  let demoTemplate;
  const commits = createProjectCommitter({storage,RequestError,historyLimit:DEDUPE_LIMIT,
    checkTargets:removeMissingSmartFormTargets,stageEffects:attachCommittedNotifications});
  const recycleAdmin=createRecycleAdmin({storage,rooms,media,commits,now:recycleNow,publishCommitted,revokeProjectAccess});
  media.useCurrentRecord(id => rooms.get(id)?.record);
  const sessions = new Map();
  const connections = new Set();
  const startedAt=Date.now();
  let received=0, sent=0;
  const endpoints=[server];
  let lanPorts,lanHttp;
  function countConnection(socket){
    connections.add(socket);
    socket.once('close',()=>{
      connections.delete(socket);
      received+=socket.bytesRead;
      sent+=socket.bytesWritten;
    });
  }
  const monitorSecret=typeof monitorKey==='string'&&/^[a-f0-9]{64}$/.test(monitorKey)?Buffer.from(monitorKey):null;
  const activity=monitorSecret?createRuntimeActivity(rooms,sessions):null;
  function isLocalMonitorAuthorized(request){
    const h=request.headers,key=h['x-luojian-monitor-key'];
    return !!monitorSecret&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(request.socket.remoteAddress)
      &&!Object.keys(h).some(name=>name==='origin'||name==='forwarded'||name==='x-real-ip'||name.startsWith('x-forwarded-')||name==='sec-fetch-site'||name==='sec-fetch-dest')
      &&h['x-luojian-local-monitor']==='1'&&typeof key==='string'&&/^[a-f0-9]{64}$/.test(key)
      &&timingSafeEqual(Buffer.from(key),monitorSecret);
  }
  const releaseStatus=createReleaseStatus({version:VERSION});
  function localRuntime(request,response) {
    const ip=request.socket.remoteAddress;
    if (!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(ip) || request.headers['x-forwarded-for'] || request.headers.forwarded ||
        request.headers['x-luojian-local-monitor']!=='1') throw new RequestError(404,'NOT_FOUND','找不到此接口');
    if(isLocalMonitorAuthorized(request))releaseStatus.observe(request.headers['x-luojian-controller']);
    let inbound=received,outbound=sent,clients=0,queued=0,uploads=0,projects=0,listed=0;
    const needsDocumentArchive=[...rooms.values()].some(room=>room.record.project.pages.some(p=>p.vault));
    const needsAiWriteLimits=[...rooms.values()].some(room=>room.record.project.aiRules?.writeLimits);
    for (const socket of connections) {inbound+=socket.bytesRead;outbound+=socket.bytesWritten;}
    for (const [id,room] of rooms) {
      clients+=room.clients.size;queued+=room.queued;uploads+=room.uploads?.size||0;
      if (!id.startsWith('demo_')) {projects++;if(room.record.discoverable!==false)listed++;}
    }
    const needsPagePermissions=[...rooms.values()].some(({record:{wpsAccess:p}})=>p&&(p.pages?.length||
      p.members.some(m=>['manager','downloader'].includes(m.role))||p.groups?.some(g=>!['reader','editor'].includes(g.role))));
    return json(response,200,{...(needsAiWriteLimits&&{needsAiWriteLimits:true}),...(needsDocumentArchive&&{needsDocumentArchive:true}),...(needsPagePermissions&&{needsPagePermissions:true}),version:VERSION,pid:process.pid,startedAt,at:Date.now(),rss:process.memoryUsage.rss(),
      clients,maxClients,maxRoomClients,connections:connections.size,queued,uploads,projects,listed,inbound,outbound,publicUrl:publicOrigin||null,lanPorts,lanHttp,access:entryStatus(),
      ...(isLocalMonitorAuthorized(request)&&{savedDomain:stored?.domain,savedAddress:stored?.address,activity:activity.snapshot(wps),wps:wpsSummary(wpsEnv,wps,wpsEnterpriseContacts&&wpsDepartmentDirectory)}),
      listenHost:server.address().address,listenPort:server.address().port,mcpCaFingerprint:serverTls?.caFingerprint});
  }
  const enterpriseContactCursors = createBoundedCache({ maxEntries: 512, maxWeight: 512 });
  const partnerDirectoryHandles = createBoundedCache({ maxEntries: 4096, maxWeight: 4096 });
  const wpsRelationSyncTimes = new WeakMap();
  const wpsSourceObservations = createBoundedCache({ maxEntries:128, maxWeight:8 * 1024 * 1024 });
  const wpsSourceWatches = new Map();
  let wpsSourceWatchTimer;
  let wpsSourceReadOrder = 0;
  const exportTickets = new Map();
  const deletionReceipts = new Map();
  let desktopName;
  const deviceProfile = createDeviceProfiles({json, bodyJSON, rate});
  const rates = limiter();
  const requests = new Set();
  const receivingLargeBodies = new Set();
  let closing = false;
  let closePromise;
  let activeDerivations = 0;
  const passwordWaiters = [];
  const stopDepartmentReads = new AbortController();
  const accessDirectory=createWpsProjectDirectory({provider:wpsEnterpriseContacts?wpsDepartmentDirectory:null,
    signal:stopDepartmentReads.signal,RequestError});
  const stopWpsCloudFiles = new AbortController();
  const stopWpsMessages = new AbortController();
  const stopButtonDelays = new AbortController();
  const wpsCardCallbacks = createWpsCardCallbacks({
    config:wpsCardCallback, getRoom:id => rooms.get(id), save:saveWpsCardRecord, commit:commitWpsCardAction,
  });
  const smartButtonMessages = createSmartButtonMessages({
    provider: wpsMessageProvider, groups: wpsMessageGroups, callbacks:wpsCardCallbacks, signal: stopWpsMessages.signal, rate,
  });
  const smartButtonDelays = createSmartButtonDelays({ mutate, readProject:readDelayedButtonProject,
    readWpsSources:readDelayedButtonWpsSources, checkWpsMessages:checkButtonFlowWpsMessages,
    sendWpsMessage:sendButtonFlowWpsMessage, RequestError, signal:stopButtonDelays.signal });
  const smartButtonAirScripts = createSmartButtonAirScripts({ entries:wpsAirScripts, fetchImpl:wpsAirScriptFetch,
    signal:stopWpsMessages.signal, rate });
  const wpsNotificationDelivery = createSmartWpsNotificationDelivery({ provider:wpsMessageProvider,
    projectIds:wpsNotificationProjectIds, policyAvailable:record => wps.available && record.wpsAccess?.appId === wps.appId,
    signal:stopWpsMessages.signal });
  let exportSlots = 0;
  let renderer;
  let runningNotificationTick;
  let pendingWpsDeliveryTick;
  const runningWpsSourceReads = new Map();
  let contactReminderTimer;
  const workspaceOrigin=()=>publicOrigin;
  function entryStatus(){
    if(!entryMode)return;
    const cert=publicCert?.status();
    return {mode:entryMode,address:access?.address,origin:publicOrigin,
      publicCertificate:!!publicCert,...(cert&&{fingerprint:cert.fingerprint,expires:cert.expires}),ready:!!publicOrigin&&(!publicCert||!!publicCert.activeDomain()),
      ...(!access?{message:'所选内网 IP 已不可用，请在服务配置中重新选择网卡。'}:
        publicCert&&!publicCert.activeDomain()?{message:cert.message||'域名证书尚未就绪，请检查证书及服务配置。'}:{})};
  }
  const wps=createWpsAuthentication({client:wpsOAuthClient,env:wpsEnv,workspaceOrigin,canonicalOrigin:entryMode?workspaceOrigin:null,entryMode,onLogout:revokeWpsIdentity,
    onAuthResult:code=>activity?.log('WPS 授权','web',null,code),
    onCloudRelationsAuthorized:restoreWpsSourceWatches,cloudFilesEnabled:!!wpsCloudFiles,
    cloudRelationsEnabled:!!wpsCloudDbsheet&&!!wpsCloudRelationFiles,
    wikiEnabled:!!(wpsCloudWiki && wpsCloudDbsheet && wpsCloudRelationFiles?.listWiki && wpsCloudRelationFiles?.resolveWikiFile)});

  function getRenderer() {
    if (closing) throw new RequestError(503, 'SERVER_CLOSING', '服务正在关闭');
    if (!renderer) renderer = suppliedRenderer ?? createPageRenderer({
      ...renderOptions, tlsPin: serverTls?.pin, getBaseUrl: () => {
        const { address, port } = server.address();
        const renderHost = address === '0.0.0.0' ? '127.0.0.1' : address === '::' ? '::1' : address;
        return `${protocol}://${renderHost.includes(':') ? `[${renderHost}]` : renderHost}:${port}`;
      },
    });
    return renderer;
  }

  function rate(key, count, duration = 60000) {
    if (!rates.allow(key, count, duration)) throw new RequestError(429, 'RATE_LIMITED', '请求过于频繁，请稍后重试');
  }

  async function passwordHash(password, salt) {
    // Keep the original CPU/memory ceiling while queuing short login bursts.
    if (activeDerivations < 4) activeDerivations++;
    else {
      if (passwordWaiters.length >= 64) throw new RequestError(429,'RATE_LIMITED','验证队列已满，请稍后重试');
      await new Promise(resolve=>passwordWaiters.push(resolve));
    }
    try { return await derivePasswordKey(password, salt); }
    finally { if (passwordWaiters.length) passwordWaiters.shift()(); else activeDerivations--; }
  }

  async function verifyProjectPassword(record, role, value) {
    if (!passwordRequired(record, role)) return;
    const password = inputString(value, '项目密码', 128, 1, false);
    const expected = record.password;
    const actual = await passwordHash(password, expected.salt);
    let valid = timingSafeEqual(actual, Buffer.from(expected.hash, 'hex'));
    if (role === 'reader' && record.readerPassword) {
      const readerActual = await passwordHash(password, record.readerPassword.salt);
      valid = timingSafeEqual(readerActual, Buffer.from(record.readerPassword.hash, 'hex')) || valid;
    }
    if (!valid) throw new RequestError(401, 'AUTH_INVALID', '项目密码不正确');
  }

  async function credentials(input, previous = null,request) {
    if (input.discoverable!==undefined && typeof input.discoverable!=='boolean')
      throw new RequestError(400,'INVALID_VISIBILITY','是否公开必须为布尔值');
    const listing = input.discoverable===undefined ? {} : {discoverable:input.discoverable};
    const mode = input.accessMode ?? (previous ? accessMode(previous) : 'protected');
    if (!ACCESS_MODES.includes(mode)) throw new RequestError(400, 'INVALID_ACCESS_MODE', '请选择有效的项目访问模式');
    if(mode==='wps'){
      if(input.password!==undefined||input.readerPassword!==undefined)throw new RequestError(400,'WPS_PASSWORD_FORBIDDEN','WPS 工程不使用阅读或编辑密码。');
      if(input.wpsAccess!==undefined||input.owner!==undefined||input.wpsOwner!==undefined)throw new RequestError(400,'INVALID_INPUT','WPS 所有者由已验证的账号确定，不能由客户端指定。');
      const principal=wps.current(request);
      const owner={companyId:principal.identity.companyId,userId:principal.identity.userId};
      if([input.wpsMembers,input.wpsGroups].some(list=>list!==undefined&&(!Array.isArray(list)||list.length)))
        throw new RequestError(403,'WPS_ADMIN_REQUIRED','WPS 人员、部门和用户组权限只能在服务端管理页配置。');
      // Only an in-process policy provider can provision a preexisting roster.
      // The deployed service always starts a new WPS project with its owner alone.
      const members=initialWpsMembers?.({...owner})??[];
      const wpsAccess=normalizeWpsAccess({version:1,appId:wps.appId,owner,members});
      return {...listing,accessMode:'wps',password:null,readerPassword:null,wpsAccess,wpsParticipantNames:withWpsParticipantName({},principal.identity)};
    }
    if (mode === 'open') return { ...listing, accessMode: mode, password: null, readerPassword: null };
    async function hash(value, label) {
      const text = inputString(value, label, 128, 6, false);
      const salt = randomBytes(16).toString('hex');
      return { algorithm: 'scrypt', salt, hash: (await passwordHash(text, salt)).toString('hex') };
    }
    const password = previous?.password && (input.password === undefined || input.password === '')
      ? previous.password : await hash(input.password, '编辑密码');
    let readerPassword = null;
    if (mode === 'protected') {
      if (input.readerPassword === undefined && previous) readerPassword = previous.readerPassword;
      else if (input.readerPassword !== undefined && input.readerPassword !== null && input.readerPassword !== '') readerPassword = await hash(input.readerPassword, '阅读密码');
    }
    return { ...listing, accessMode: mode, password, readerPassword };
  }

  async function revokeProjectAccess(projectId, room) {
    // Detach every old capability before cleanup yields. New joins use the new
    // accessRevision and must not be caught by a live Map iterator after await.
    const previousSessions = [...sessions].filter(([, value]) => value.projectId === projectId);
    const previousTickets = [...exportTickets].filter(([, value]) => value.projectId === projectId);
    const previousClients = [...room.clients];
    for (const [token] of previousSessions) sessions.delete(token);
    for (const [ticket] of previousTickets) exportTickets.delete(ticket);
    for (const [clientId, socket] of previousClients) {
      if (room.clients.get(clientId) === socket) room.clients.delete(clientId);
      errorMessage(socket, new RequestError(401, 'AUTH_REQUIRED', '项目访问设置已更改，请重新加入'));
      socket.close(4001, 'Project access changed');
    }
    await Promise.allSettled(previousTickets.map(([, value]) => value.backup.cleanup()));
  }
  async function revokeWpsIdentity(identitySessionId){
    for (const [key, watch] of wpsSourceWatches) {
      if (watch.identitySessionId === identitySessionId) forgetWpsSourceWatch(key, watch);
    }
    const revoked=new Set([...sessions].filter(([,session])=>session.wpsSessionId===identitySessionId).map(([token])=>token));
    for(const token of revoked)sessions.delete(token);
    const tickets=[...exportTickets].filter(([,value])=>revoked.has(value.sessionToken));for(const [ticket]of tickets)exportTickets.delete(ticket);
    for(const room of rooms.values()){
      let changed=false;
      for(const [clientId,socket]of room.clients)if(revoked.has(socket.session?.token)){
        room.clients.delete(clientId);
        changed=true;
        errorMessage(socket,new RequestError(401,'AUTH_REQUIRED','WPS 身份已失效，请重新登录。'));
        socket.close(4001,'WPS identity changed');
      }
      if(changed)publishPeers(room);
    }
    await Promise.allSettled(tickets.map(([,value])=>value.backup.cleanup()));
  }
  function requirePolicyManager(session){requireEditor(session);
    if(session.mcpGrantId)throw new RequestError(403,'MCP_CONTENT_ONLY','本机 MCP 授权不包括管理权限或删除工程。');
    const record=getRoom(session.projectId).record;if(accessMode(record)==='wps'&&!wpsOwner(record.wpsAccess,session.wpsIdentity))throw new RequestError(403,'WPS_OWNER_REQUIRED','只有项目所有者可以管理此项设置。');}
  function projectPermission(session){
    if(session.authProvider!=='wps')return null;
    const identity=session.mcpGrantId?session.wpsIdentity:wps.get(session.wpsSessionId)?.identity;
    return accessDirectory.permission(getRoom(session.projectId).record.wpsAccess,identity);
  }
  function scopedProject(session,project,minimum){
    return visibleProject(project,session?.wpsScope,minimum);
  }
  function canDownload(session){
    if(session.authProvider!=='wps')return true;
    const project=getRoom(session.projectId).record.project;
    return atLeast(projectPermission(session),'downloader')&&scopedProject(session,project,'downloader')===project;
  }
  function requireDownload(session,pageId){
    if(pageId&&session.wpsScope&&atLeast(permissionFor(session.wpsScope,pageId),'downloader'))return;
    if(!canDownload(session))throw new RequestError(403,'DOWNLOAD_FORBIDDEN','下载或导出需要对所选内容具备可下载及以上权限。');
  }
  function isCreator(record,request){
    return !!record.creatorHash&&record.creatorHash===browserSessions.creatorProof(request);
  }
  function sessionAccess(record,session){
    const value=projectAccess(record);
    if(session?.mcpGrantId)value.canManageAccess=false;
    else if(accessMode(record)==='wps')value.canManageAccess=wpsOwner(record.wpsAccess,session?.wpsIdentity);
    if(accessMode(record)==='wps'&&session){
      const level=projectPermission(session);
      value.permission=level||'deny';
      if(session.wpsScope)value.pagePermissions=session.wpsScope.pages;
      value.canDownload=canDownload(session);
      value.isOwner=value.canManageAccess;
      value.canDeleteProject=false;
      value.canManageAccess=!session.mcpGrantId&&level==='manager';
    }else if(session)value.canDeleteProject=!!session.creator&&!session.mcpGrantId;
    return value;
  }
  function requireImportIdentity(request,result){if(result.authProvider!=='wps')return;const principal=wps.current(request);if(principal.identity.appId!==result.wpsIdentity.appId||principal.identity.companyId!==result.wpsIdentity.companyId||principal.identity.userId!==result.wpsIdentity.userId)throw new RequestError(403,'WPS_IMPORT_FORBIDDEN','此导入结果属于另一个已验证的 WPS 账号。');}

  async function updateAccess(session, input, request, response) {
    requirePolicyManager(session);
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw new RequestError(400, 'INVALID_REVISION', '请提供当前项目版本');
    if (!ACCESS_MODES.includes(input.accessMode)) throw new RequestError(400, 'INVALID_ACCESS_MODE', '请选择有效的项目访问模式');
    for (const key of Object.keys(input)) if (!['expectedRevision', 'accessMode', 'password', 'readerPassword','wpsMembers','wpsGroups','discoverable'].includes(key)) throw new RequestError(400, 'INVALID_INPUT', `不支持的参数：${key}`);
    rate(`access:${session.clientId}`, 20);
    const room = getRoom(session.projectId);
    if(accessMode(room.record)==='wps')throw new RequestError(403,'WPS_ADMIN_REQUIRED','WPS 人员、部门和用户组权限只能在服务端管理页配置。');
    const authorize=()=>requirePolicyManager(sessionFor(session.token,session.projectId,session.clientId));
    return saveAccess(room,authorize,previous=>{
      if (previous.project.revision !== input.expectedRevision) {
        const error = new RequestError(409, 'STALE_REVISION', '项目已有新修改，请刷新后重新保存访问设置');
        error.revision = previous.project.revision; throw error;
      }
      return credentials(input,previous,request);
    },(record,project)=>({project,...issueSession(session.projectId, session.nickname, 'editor', request, response, session.creator)}),request,session);
  }

  function saveAccess(room,authorize,changes,describe,request,session){
    return enqueue(room, async () => {
      authorize();
      if (room.storageError) throw new RequestError(503, 'STORAGE_ERROR', '项目存储尚未确认安全，请检查磁盘并重启服务');
      const previous=room.record;
      const nextCredentials=await changes(previous);
      authorize();
      if(!nextCredentials)return describe(previous);
      const record = { ...previous, ...nextCredentials, accessRevision: (previous.accessRevision ?? 0) + 1,
        project: { ...previous.project, revision: previous.project.revision + 1, updatedAt: new Date().toISOString() } };
      const responseProject = session?compatibleProject(record.project,request):undefined;
      if(accessMode(record)!=='wps'){
        delete record.wpsAccess;
        delete record.wpsPageHistory;
        delete record.wpsParticipantNames;
        delete record.wpsMessageRuns;
      }
      retainMcpGrants(previous,record);
      delete record.wpsCardReceipts;
      attachCommittedNotifications(room, previous, record);
      try {
        const saving=storage.save(record, previous, {beforeCommit:authorize});
        activity?.track(saving,'修改访问权限',record.project,request,session??{nickname:'服务管理员'});
        await saving;
      }
      catch (error) {
        if (error instanceof RequestError && !error.committed) throw error;
        if (error.committed) {
          room.record = record; room.storageError = true;
          if(record.wpsAccess)accessDirectory.policyChanged(record.wpsAccess);
          await revokeProjectAccess(record.project.id, room);
        }
        throw new RequestError(503, 'STORAGE_ERROR', error.committed ? '访问设置已写入但磁盘持久化未确认，旧会话已失效；请检查磁盘并重启服务后重新加入' : '访问设置未保存，请检查数据目录和磁盘空间');
      }
      room.record = record;
      if(record.wpsAccess)accessDirectory.policyChanged(record.wpsAccess);
      await revokeProjectAccess(record.project.id, room);
      return describe(record,responseProject);
    }, () => new RequestError(429, 'RATE_LIMITED', '项目有较多待保存操作，请稍后重试'));
  }

  function sessionFor(token, projectId, clientId) {
    const session = typeof token === 'string' ? sessions.get(token) : undefined;
    if (!session) throw new RequestError(401, 'AUTH_REQUIRED', '项目会话无效，请重新加入');
    if (session.expiresAt <= Date.now()) { sessions.delete(token); throw new RequestError(401, 'SESSION_EXPIRED', '项目会话已过期，请重新加入'); }
    if (session.projectId !== projectId || (clientId !== undefined && session.clientId !== clientId)) throw new RequestError(403, 'AUTH_FORBIDDEN', '此会话无权访问该项目或客户端');
    if ((rooms.get(projectId)?.record.accessRevision ?? 0) !== session.accessRevision) { sessions.delete(token); throw new RequestError(401, 'AUTH_REQUIRED', '项目访问设置已更改，请重新加入'); }
    const record=getRoom(projectId).record;
    if(session.mcpGrantId){
      const grant=record.mcpGrants?.find(item=>item.id===session.mcpGrantId);
      if(!grant||grant.role!==session.role||grant.nickname!==session.nickname||grant.mode!==accessMode(record))
        throw new RequestError(401,'MCP_LOGIN_REQUIRED','本机 MCP 授权已失效。');
      if(grant.identity){
        wps.assertPolicy(record.wpsAccess);
        const scope=accessDirectory.scope(record.wpsAccess,session.wpsIdentity);
        if(!scope.role||scope.role==='reader'&&session.role==='editor'||JSON.stringify(session.wpsScope)!==JSON.stringify(scope))throw new RequestError(401,'MCP_LOGIN_REQUIRED','WPS 项目权限已失效。');
      }
    }else if(accessMode(record)==='wps'){
      wps.assertPolicy(record.wpsAccess);const principal=wps.get(session.wpsSessionId);
      if(session.authProvider!=='wps'||!principal||JSON.stringify(accessDirectory.scope(record.wpsAccess,principal.identity))!==JSON.stringify(session.wpsScope))throw new RequestError(401,'WPS_LOGIN_REQUIRED','WPS 身份或项目成员权限已失效，请重新登录。');
    }else if(session.authProvider==='wps')throw new RequestError(401,'AUTH_REQUIRED','项目访问模式已改变，请重新加入。');
    return session;
  }

  function mediaCookie(projectId, token, request, response) {
    const secure = request.socket.encrypted || request.headers['x-forwarded-proto'] === 'https';
    if(response.headersSent||response.destroyed)return;
    const cookie=`lw_media_${projectId}=${token}; Path=/api/projects/${projectId}/assets; Max-Age=86400; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
    const existing=response.getHeader('Set-Cookie');
    response.setHeader('Set-Cookie',[cookie,...(existing?[existing].flat():[])]);
  }

  function verifiedWpsProjectMember(record, request) {
    wps.assertPolicy(record.wpsAccess);
    const principal = wps.current(request);
    const {role} = accessDirectory.scope(record.wpsAccess, principal.identity);
    if (!role) throw new RequestError(403, 'WPS_NOT_MEMBER', accessDirectory.denialMessage(record.wpsAccess,principal.identity));
    return { principal, role };
  }

  function issueSession(projectId, nickname, role, request, response,creator=false) {
    const room = getRoom(projectId); // Credential work may overlap a completed deletion.
    if (sessions.size >= 10000) throw new RequestError(503, 'SERVER_BUSY', '当前会话已满，请稍后再试');
    const token = randomBytes(32).toString('base64url');
    const clientId = `c_${randomBytes(12).toString('hex')}`;
    const color = PEER_COLORS[parseInt(clientId.slice(-4), 16) % PEER_COLORS.length];
    let principal = null;
    if (accessMode(room.record) === 'wps') {
      const member = verifiedWpsProjectMember(room.record, request);
      principal = member.principal;
      role = member.role;
      nickname = principal.identity.name.slice(0, 48).replace(/[\uD800-\uDBFF]$/, '').trimEnd() || 'WPS 用户';
    }
    const session = { token, clientId, nickname, projectId, role, color, accessRevision: room.record.accessRevision ?? 0, expiresAt: Math.min(Date.now() + SESSION_MS,principal?.expiresAt??Infinity),...(principal?{authProvider:'wps',wpsSessionId:principal.id,wpsScope:accessDirectory.scope(room.record.wpsAccess,principal.identity),wpsIdentity:{...principal.identity}}:{}) };
    if(!principal&&role==='editor'&&(creator||isCreator(room.record,request)))session.creator=true;
    sessions.set(token, session);
    activity?.visit(session,request);
    mediaCookie(projectId, token, request, response);
    return { token, clientId, nickname, role, access: sessionAccess(room.record,session),
      ...(request.headers['x-wenshu-resume']==='1'?browserSessions.issue(room.record,session):{}),
      ...(principal?{authProvider:'wps',wpsIdentity:{...principal.identity}}:{}) };
  }

  function issueMcpSession(projectId,grant,request){
    const record=getRoom(projectId).record;
    if(!record.mcpGrants?.includes(grant))throw new RequestError(401,'MCP_LOGIN_REQUIRED','请重新授权本机 MCP。');
    const {nickname,role,identity}=grant;
    const accessRevision=record.accessRevision??0;
    let session;
    for(const existing of sessions.values()){
      if(existing.mcpGrantId===grant.id&&existing.projectId===projectId&&existing.accessRevision===accessRevision&&existing.expiresAt>Date.now()+60000){
        session=existing;
        break;
      }
    }
    if(!session){
      if(sessions.size>=10000)throw new RequestError(503,'SERVER_BUSY','当前会话已满，请稍后再试');
      // A resumed device keeps its deduplication scope without disclosing
      // the management ID or reusing the previous bearer across restarts.
      const clientId='c_'+createHash('sha256').update(JSON.stringify([browserSessions.mcpScope,projectId,grant.id])).digest('hex').slice(0,24);
      session={token:randomBytes(32).toString('base64url'),clientId,
        projectId,nickname,role,mcpGrantId:grant.id,accessRevision,expiresAt:Date.now()+SESSION_MS,
        ...(identity&&{authProvider:'wps',wpsIdentity:identity})};
      sessions.set(session.token,session);
      activity?.log('MCP 登录','mcp',session);
    }
    if(identity)session.wpsScope=accessDirectory.scope(record.wpsAccess,identity);
    const project=compatibleProject(scopedProject(session,record.project),request);
    activity?.visit(session,request,'mcp');
    return {project:archiveDirectory(project),token:session.token,clientId:session.clientId,role,nickname,access:sessionAccess(record,session),
      ...(identity&&{authProvider:'wps'})};
  }
  async function disconnectMcp(grantId){
    const tokens=new Set();
    for(const [token,session] of sessions)if(session.mcpGrantId===grantId){
      activity?.log('撤销 MCP 授权','system',session);
      sessions.delete(token);tokens.add(token);
    }
    const clean=[];
    for(const [key,entry] of exportTickets)if(tokens.has(entry.sessionToken)){
      exportTickets.delete(key);
      clean.push(entry.backup.cleanup());
    }
    await Promise.allSettled(clean);
  }
  const mcpLogin=createMcpLogin({rooms,getRoom,mcpScope:browserSessions.mcpScope,wps,accessDirectory,bodyJSON,json,RequestError,rate,
    verifyProjectPassword,sessionFor,issue:issueMcpSession,saveState:savePrivateState,disconnect:disconnectMcp,trustedProxy:aiProxyAllowed});

  async function resumeBrowserSession(id,request,response) {
    const input=await bodyJSON(request,4096);
    const bearer=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization||'')?.[1];
    const room=await openRoom(id);
    const verified=browserSessions.verify(room.record,bearer,input);
    if (!verified) throw new RequestError(401,'AUTH_REQUIRED','原登录已失效，请按当前访问设置重新加入。');
    let session=sessions.get(bearer)??sessions.get(verified.token);
    if (!session) {
      if (sessions.size>=10000) throw new RequestError(503,'SERVER_BUSY','当前会话已满，请稍后再试');
      const color=PEER_COLORS[parseInt(verified.clientId.slice(-4),16)%PEER_COLORS.length];
      session={...verified,color};
      sessions.set(session.token,session);
    }
    sessionFor(session.token,id,input.clientId);
    activity?.visit(session,request);
    mediaCookie(id,session.token,request,response);
    const {token,clientId,nickname,role}=session;
    return json(response,200,{token,clientId,nickname,role,access:sessionAccess(room.record,session),...browserSessions.issue(room.record,session)});
  }

  async function joinWpsProject(projectId, room, request, response) {
    // Network reads must not block other participants' writes in the room queue.
    const {wpsAccess:policy,accessRevision=0}=room.record;
    wps.assertPolicy(policy);
    await accessDirectory.prepare(policy,wps.current(request).identity,{fresh:true});
    const work = enqueue(room, async () => {
      const previous = room.record;
      if (getRoom(projectId)!==room || accessMode(previous) !== 'wps' || (previous.accessRevision??0)!==accessRevision)
        throw new RequestError(409, 'ACCESS_CHANGED', '项目访问设置已更改，请重新加入');
      const { principal } = verifiedWpsProjectMember(previous, request);
      if (sessions.size >= 10000) throw new RequestError(503, 'SERVER_BUSY', '当前会话已满，请稍后再试');
      // Do not persist group members as individual grantees or retain their names after leaving.
      const wpsParticipantNames = wpsRole(previous.wpsAccess,principal.identity)
        ? withWpsParticipantName(previous.wpsParticipantNames, principal.identity) : previous.wpsParticipantNames;
      if (wpsParticipantNames !== previous.wpsParticipantNames) {
        if (room.storageError) throw new RequestError(503, 'STORAGE_ERROR', '项目存储尚未确认安全，请检查磁盘并重启服务');
        const next = { ...previous, wpsParticipantNames };
        try { await storage.save(next, previous, { backup:false }); }
        catch (error) {
          if (error.committed) { room.record = next; room.storageError = true; }
          throw new RequestError(503, 'STORAGE_ERROR', '无法保存工程参与记录，请稍后重新加入');
        }
        room.record = next;
      }
      const joined=issueSession(projectId,'','reader',request,response);
      const result={project:compatibleProject(scopedProject(sessions.get(joined.token),room.record.project),request),...joined};
      if (enrollSavedWpsSourceWatches(room, principal)) tickWpsSourceWatches();
      return result;
    }, () => new RequestError(429, 'RATE_LIMITED', '项目有较多待保存操作，请稍后重新加入'));
    return work;
  }

  function bearerSession(request, projectId, allowMediaCookie = false) {
    const authorization = request.headers.authorization;
    let token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization || '')?.[1];
    if (!authorization && allowMediaCookie) {
      const cookieName = `lw_media_${projectId}`;
      const matches = (request.headers.cookie || '').split(';').map(value => value.trim()).filter(value => value.startsWith(`${cookieName}=`));
      if (matches.length === 1) token = matches[0].slice(cookieName.length + 1);
    }
    const session=sessionFor(token, projectId);
    activity?.visit(session,request);
    return session;
  }

  function requireEditor(session) {
    if (session.role !== 'editor') throw new RequestError(403, 'READ_ONLY',session.authProvider==='wps'?'当前 WPS 账号只有阅读权限，请联系服务器管理员调整成员角色。':'此会话只有阅读权限，请使用编辑密码重新加入后修改');
  }

  function getRoom(projectId) {
    const room = rooms.get(projectId);
    if (!room) throw new RequestError(404, 'PROJECT_NOT_FOUND', '找不到此项目，请检查项目码');
    return room;
  }

  async function openRoom(projectId) {
    const room=getRoom(projectId);
    // Concurrent opens must all see the outcome of the same disk refresh.
    // A refresh in flight is not a pending edit.
    if (room.opening) return room.opening;
    // During a queued save or policy transition, the acknowledged room
    // snapshot remains available. Disk refresh is for idle rooms opening.
    if (room.queued || room.storageError) return room;
    room.opening = enqueue(room,async()=>{
      getRoom(projectId);
      if (room.storageError) return;
      try { room.record=await storage.readForOpen(projectId,room.record,{hasEditors:room.clients.size>0}); }
      catch(error) {
        if (error.code==='PROJECT_CHANGED_ON_DISK') throw new RequestError(409,error.code,error.message);
        throw new RequestError(503,'STORAGE_ERROR','无法读取服务端工程文件，请检查项目目录。');
      }
    },()=>new RequestError(429,'RATE_LIMITED','项目有较多待保存操作，请稍后重试打开')).then(()=>room);
    try { return await room.opening; }
    finally { room.opening = null; }
  }

  async function pruneExportTickets() {
    const expired = [...exportTickets].filter(([, value]) => value.expiresAt <= Date.now());
    for (const [ticket, value] of expired) { exportTickets.delete(ticket); await value.backup.cleanup(); }
  }

  async function prepareExport(projectId, session, selectProject) {
    requireDownload(session);
    await pruneExportTickets();
    rate(`export:${session.clientId}`, 10);
    if (exportSlots >= 2) throw new RequestError(429, 'EXPORT_BUSY', '服务器正在准备或等待下载其他备份，请完成下载或两分钟后重试');
    const room = getRoom(projectId);
    exportSlots++;
    const work = enqueue(room, async () => {
      sessionFor(session.token, projectId);
      return media.snapshot(projectId, () => room.record.project);
    }, () => { exportSlots--; throw new RequestError(429, 'RATE_LIMITED', '项目正在保存较多修改，请稍后重试下载'); });
    try {
      const snapshot = await work;
      let backup;
      try {
        if (selectProject) {
          snapshot.project = selectProject(snapshot.project);
          const urls = new Set(collectMediaReferences(snapshot.project).local.map(ref => ref.pathname));
          const ids = projectMediaIds(snapshot.project);
          snapshot.assets = snapshot.assets.filter(asset => urls.has(asset.url) || ids.has(asset.id));
        }
        backup = await prepareProjectBackup({snapshot,media,publicDir:publicRoot,appVersion:VERSION});
      } finally { snapshot.release(); }
      const cleanup = backup.cleanup; let removed = false;
      backup.cleanup = async () => { if (!removed) { removed = true; exportSlots--; await cleanup(); } };
      return backup;
    } catch (error) { exportSlots--; throw error; }
  }

  function legacyProject(project, {scope = false} = {}) {
    let projected;
    try { projected = hydrateResourceBlocks(compactProject(project)); }
    catch { throw new RequestError(409,'UPGRADE_REQUIRED','此工程需要更新后的客户端，请刷新页面后重新加入'); }
    if (scope) delete projected.resources;
    if (Buffer.byteLength(JSON.stringify(projected)) > LIMITS.projectBytes) {
      throw new RequestError(409,'UPGRADE_REQUIRED','此工程需要更新后的客户端，请刷新页面后重新加入');
    }
    return projected;
  }

  function compatibleProject(project, request) {
    return request?.headers['x-wenshu-project-encoding'] === 'compact' ? project : legacyProject(project);
  }

  function send(socket, message, encoded) {
    if (socket.readyState !== WebSocket.OPEN) return;
    if(socket.session&&!['error','deleted'].includes(message.type))try{sessionFor(socket.session.token,socket.session.projectId,socket.session.clientId);}catch(error){socket.send(JSON.stringify({type:'error',code:error.code||'AUTH_REQUIRED',message:error.message}));socket.close(4001,'Session authorization changed');return;}
    if (socket.bufferedAmount > 16 * 1024 * 1024) { socket.terminate(); return; }
    if (message.project) {
      if(socket.session?.wpsScope){
        try{sessionFor(socket.session.token,socket.session.projectId);}
        catch{delete message.project;}
        if(message.project)message={...message,project:scopedProject(socket.session,message.project)};
      }
    }
    if (message.project) {
      if (socket.compactProject) message = {...message,projectEncoding:'compact'};
      else {
        try { message = {...message,project:legacyProject(message.project)}; }
        catch (error) {
          socket.send(JSON.stringify({type:'error',code:error.code,message:error.message}));
          socket.close(4001,'Client upgrade required');
          return;
        }
      }
    }
    socket.send(encoded ?? JSON.stringify(message));
  }

  // A random label exists only while the account is connected in this room.
  // Never accept it from presence messages or expose a tenant/user identifier.
  function onlineMember(room,session) {
    const identity=session.authProvider==='wps'&&session.wpsIdentity;
    if(!identity)return {};
    for(const socket of room.clients.values()){
      const other=socket.session.wpsIdentity;
      if(other?.appId===identity.appId&&other.companyId===identity.companyId&&other.userId===identity.userId){
        return {memberId:socket.peer.memberId,color:socket.peer.color};
      }
    }
    return {memberId:randomBytes(16).toString('hex')};
  }

  function peerProfile({clientId,nickname,role,color,memberId,avatarUrl}) {
    return {clientId,nickname,role,color,...(memberId&&{memberId}),...(avatarUrl&&{avatarUrl})};
  }

  function onlineCount(room) {
    const members=new Set();
    for(const socket of room.clients.values()){
      if(socket.readyState===WebSocket.OPEN)members.add(socket.peer.memberId??socket.peer.clientId);
    }
    return members.size;
  }

  function peers(room) {
    return [...room.clients.values()].filter(socket => socket.readyState === WebSocket.OPEN).map(socket => ({ ...socket.peer, selection: [...socket.peer.selection], cursor: socket.peer.cursor ? { ...socket.peer.cursor } : null }));
  }

  function recentOpIds(room, clientId) {
    return room.record.appliedOperations.filter(operation => operation.clientId === clientId).slice(-256).map(operation => operation.opId);
  }

  function recentContactReminderReceipts(room, session, opIds) {
    const state = room.record.smartNotifications;
    if (!room.receipts || !state?.pendingContacts?.length || session.authProvider !== 'wps' || session.role !== 'editor' || !session.wpsIdentity) return [];
    const issuerId = smartAutomationContactId(session.wpsIdentity), now = notificationTime();
    return opIds.flatMap(opId => {
      const receipt = room.receipts.get(`${session.clientId}:${opId}`)?.contactReminder;
      const current = recoverContactReminderReceipt(state, receipt, issuerId, now);
      return current ? [{ opId, ...current }] : [];
    });
  }

  // Do not queue stale pointer positions behind a large transfer. A lagging
  // socket gets one fresh roster when drained, even if everyone stopped moving.
  function catchUpPeers(room,socket){
    if(socket.peerCatchup)return;
    socket.peerCatchup=setTimeout(()=>{
      socket.peerCatchup=null;
      if(closing||socket.readyState!==WebSocket.OPEN||room.clients.get(socket.session.clientId)!==socket)return;
      if(socket.bufferedAmount>256*1024||room.fullPeers)return catchUpPeers(room,socket);
      // Use the same baseline as the next delta, never a position still queued.
      send(socket,{type:'peers',peers:[...room.clients.values()].map(client=>client.publishedPeer)});
    },80);
    socket.peerCatchup.unref();
  }

  function publishPeers(room, changedId) {
    if (closing || !room.clients.size) return;
    if (!changedId) room.fullPeers = true;
    else (room.dirtyPeers ??= new Set()).add(changedId);
    if (room.peerTimer) return;
    room.peerTimer = setTimeout(() => {
      room.peerTimer = null;
      const dirty = room.dirtyPeers, full = room.fullPeers;
      room.fullPeers = false;
      room.dirtyPeers = null;
      if (closing || !room.clients.size) return;
      const patches=[],changed=[];
      if(full){
        for(const socket of room.clients.values())socket.publishedPeer={...socket.peer};
      }else{
        for(const id of dirty){
          const socket=room.clients.get(id);
          if(!socket)continue;
          const patch=peerPatch(socket.publishedPeer,socket.peer);
          if(!patch)continue;
          patches.push(patch);
          changed.push(socket.peer);
          socket.publishedPeer={...socket.peer};
        }
        if(!patches.length)return;
      }
      let snapshot,delta,fields;
      for(const socket of room.clients.values()){
        if(socket.bufferedAmount>256*1024||socket.peerCatchup){
          catchUpPeers(room,socket);
        }else if(!full&&socket.peerPatches){
          fields??=JSON.stringify({type:'peer-patches',patches});
          send(socket,{type:'peer-patches'},fields);
        }else if(!full&&socket.peerChanges){
          delta??=JSON.stringify({type:'peer-changes',peers:changed});
          send(socket,{type:'peer-changes'},delta);
        }else{
          snapshot??=JSON.stringify({type:'peers',peers:peers(room)});
          send(socket,{type:'peers'},snapshot);
        }
      }
    },room.clients.size>64?12:room.clients.size>16?6:3);
    room.peerTimer.unref();
  }

  function publishChangedNotificationInboxes(room, previousState, nextState) {
    if (previousState?.notices === nextState?.notices || !room.clients.size) return;
    const before = new Map((previousState?.notices ?? []).map(notice => [notice.id, notice]));
    const changed = new Set();
    for (const notice of nextState?.notices ?? []) {
      const previous = before.get(notice.id);
      if (!previous || previous.readAtMs !== notice.readAtMs) changed.add(notice.recipientId);
      before.delete(notice.id);
    }
    for (const notice of before.values()) changed.add(notice.recipientId);
    if (!changed.size) return;
    for (const socket of room.clients.values()) {
      const session = socket.session;
      if (session && changed.has(notificationRecipient(session))) {
        send(socket, { type:'smart-notifications-changed' });
      }
    }
  }

  function update(socket,room,opId,clientId,notificationFeedback,broadcast){
    const recent=broadcast?broadcast.recent.get(socket.session.clientId)??[]:recentOpIds(room,socket.session.clientId);
    const message={type:'update',opId,clientId,recentOpIds:recent,...notificationFeedback};
    const changes=socket.compactProject&&((socket.liveDelta&&broadcast?.live)||broadcast?.[socket.projectPatches?'patches':'whole']);
    // Only the validated project delta is shared. Receipts and notification
    // counts belong to this specific session.
    if(!broadcast||!socket.compactProject||scopedProject(socket.session,room.record.project)!==room.record.project)return send(socket,{...message,project:room.record.project});
    const payload=changes?'"changes":'+changes:
      '"projectEncoding":"compact","project":'+(broadcast.snapshot??=JSON.stringify(room.record.project));
    send(socket,message,JSON.stringify(message).slice(0,-1)+','+payload+'}');
  }

  function errorMessage(socket, error, opId, room) {
    activity?.log('协作连接','web',socket.session,error.code||'INTERNAL_ERROR',error.status||500);
    send(socket, { type: 'error', ...(opId ? { opId } : {}), message: error.message, code: error.code || 'INVALID_OPERATION', ...(room ? { project: room.record.project } : {}) });
  }

  // A canonical payload digest prevents a retry ID from silently accepting different work.
  function mutationDigest(input) {
    const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
    const payload = { expectedRevision: input.expectedRevision, ...(input.action !== undefined ? { action: input.action, args: input.args } : { ops: input.ops }) };
    return createHash('sha256').update(JSON.stringify(canonical(payload))).digest('hex');
  }

  function mutationResponse(session, room, input, { project = room.record.project, applied = false, deduplicated = false, result = {} } = {}, compact = false) {
    project=archiveDirectory(scopedProject(session,project),input.dryRun?scopedProject(session,room.record.project):null);
    return { projectId: project.id, revision: project.revision, requestId: input.requestId,
      applied, deduplicated, dryRun: Boolean(input.dryRun), result, project:compact ? project : legacyProject(project) };
  }

  function publishMutation(room, requestId, clientId, sender, notificationFeedback, previous, liveAuthors, live) {
    const project = room.record.project;
    let broadcast;
    if(previous&&room.clients.size){
      const clients=[...room.clients.values()].filter(c=>!live||!c.liveDelta);
      const whole=clients.some(c=>c.compactProject&&!c.projectPatches),patches=clients.some(c=>c.projectPatches);
      const recent=new Map();
      if(liveAuthors&&!clients.length){
        for(const [socket,op] of liveAuthors)recent.set(socket.session.clientId,[op.opId]);
      }else for(const {clientId,opId} of room.record.appliedOperations){
        if(!room.clients.has(clientId))continue;
        if(!recent.has(clientId))recent.set(clientId,[]);
        recent.get(clientId).push(opId);
      }
      for(const [id,ids] of recent)if(ids.length>256)recent.set(id,ids.slice(-256));
      broadcast={live,recent,...(whole||patches?projectUpdates(previous,project,{whole,patches}):{})};
    }
    updateSavedWpsSourceWatches(project);
    let peersChanged = false;
    for (const client of room.clients.values()) {
      const doc = project.documents.find(d => d.id === client.peer.docId);
      if (!doc) { client.peer.docId = project.documents[0].id; client.peer.cursor = null; client.peer.selection = []; peersChanged = true; }
      else {
        const selection = selectionFor(project,doc,client.peer,client.peer.selection);
        if (selection.length !== client.peer.selection.length) { client.peer.selection = selection; peersChanged = true; }
      }
      const page = project.pages?.find(p => p.id === client.peer.pageId && !p.archived);
      const peer=client.peer;
      if(peer.pageId&&!page||peer.surface==='board'&&!project.resources?.some(r=>r.id===peer.resourceId&&r.board)){
        client.peer={...peerProfile(peer),
          docId:peer.docId,pageId:null,blockId:null,surface:'workspace',cursor:null,selection:[]};
        peersChanged=true;
      }else{
        if(peer.blockId&&!page?.blocks.some(block=>block.id===peer.blockId)){
          peer.blockId=null;delete peer.range;delete peer.motion;peer.editing=false;peersChanged=true;
        }
        const anchors=peer.surface==='home'?project.home?.modules:page?.blocks;
        if(peer.anchorId&&!anchors?.some(item=>item.id===peer.anchorId)){
          delete peer.anchorId;peer.cursor=null;peersChanged=true;
        }
      }
      // A removed source, row or field must not keep an edit indicator.
      if(client.peer.sourceKey){
        const peer=client.peer, next=resourcePresence(peer,project,peer.role);
        if(next&&['surface','sourceKey','sheetId','row','tableId','viewId','recordId','fieldId'].some(k=>peer[k]!==next[k])){
          client.peer={...peerProfile(peer),docId:peer.docId,pageId:null,blockId:null,cursor:null,selection:[],...next};
          peersChanged=true;
        }
      }
      const own=liveAuthors?.get(client);
      const feedback=own?.skippedBoardRemovals?{skippedBoardRemovals:own.skippedBoardRemovals}:client===sender?notificationFeedback:undefined;
      update(client, room, own?.opId??requestId, own?client.session.clientId:clientId, feedback, broadcast);
    }
    if (peersChanged) publishPeers(room);
  }

  function publishCommitted(room, previous, requestId, clientId, sender, notificationFeedback) {
    publishMutation(room,requestId,clientId,sender,notificationFeedback,previous.project);
    publishChangedNotificationInboxes(room,previous.smartNotifications,room.record.smartNotifications);
  }

  async function replaceProjectAsset(id, assetId, request, allowLargeBody, actor, authenticate) {
    authenticate();
    const revisionHeader = request.headers['x-expected-revision'];
    const revision = Number(revisionHeader);
    const requestId = request.headers['idempotency-key'];
    const sha256 = request.headers['x-asset-sha256'];
    if (!/^\d+$/.test(revisionHeader ?? '') || !Number.isSafeInteger(revision) ||
        !OP_ID.test(requestId ?? '') || !/^[a-f0-9]{64}$/.test(sha256 ?? '') || !/^a_[a-f0-9]{32}$/.test(assetId)) {
      throw new RequestError(400,'INVALID_REPLACEMENT','请提供附件 ID、预期修订号、请求 ID 及新版 SHA-256');
    }
    rate(`replace:${actor.id}`,30);
    const room = getRoom(id);
    const hash = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
    const key = hash([id, actor.id, requestId]);
    const digest = hash([assetId, revision, sha256]);
    function existing(record) {
      const receipt = record.mediaState?.receipts.find(item => item.key === key);
      if (!receipt) return null;
      if (receipt.expiresAt <= Date.now()) throw new RequestError(409,'HISTORY_EXPIRED','附件换版回执已过期，请读取当前版本');
      if (receipt.digest !== digest) throw new RequestError(409,'IDEMPOTENCY_CONFLICT','同一请求已用于不同的附件版本');
      return {projectId:id, revision:receipt.revision, asset:media.publicAsset(id,{...receipt,id:assetId})};
    }
    const replay = existing(room.record);
    if (!replay && revision !== room.record.project.revision) throw new RequestError(409,'STALE_REVISION','工程版本已变化，请重新读取');
    const staged = await media.stageReplacement(id, assetId, request, sha256, allowLargeBody);
    let published = false;
    try {
      const work = enqueue(room, async () => {
        authenticate();
        if (getRoom(id) !== room || room.storageError) throw new RequestError(503,'STORAGE_ERROR','工程当前无法保存');
        const previous = room.record, replay = existing(previous);
        if (replay) return replay;
        if (previous.project.revision !== revision) throw new RequestError(409,'STALE_REVISION','工程版本已变化，请重新读取');
        const {asset} = staged;
        const current = await media.list(id);
        if (!current.some(item=>item.id === asset.id)) throw new RequestError(404,'ASSET_NOT_FOUND','附件已被移除，请重新读取');
        if((actor.audit||request.url?.startsWith('/api/v1/'))&&previous.project.aiRules&&auditsFiles(previous.project.aiRules)){
          const file=current.find(item=>item.id===asset.id);
          for(const problem of aiRuleViolations(previous.project,[file])){
            if(problem.kind==='file')throw new RequestError(400,'AI_RULE_VIOLATION','替换的文件不符合项目 AI 写入规则，请先核对原件名称与归档目录。');
          }
        }
        const used = current.filter(item => item.id !== asset.id).reduce((sum,item)=>sum+item.size,0);
        if (used + asset.size > MEDIA_LIMITS.projectBytes) throw new RequestError(413,'MEDIA_QUOTA_EXCEEDED','工程附件超过容量限制');
        const now = Date.now();
        const project = structuredClone(previous.project);
        const stamp = {updatedAt:new Date(now).toISOString(),updatedBy:actor.nickname};
        const changed = new Set();
        function refreshAttachments(document) {
          let touched = false;
          for (const item of smartDocumentAttachmentItems(document)) {
            const target = portableMediaReference(item.url,{rich:true});
            if (target?.projectId !== id || target.assetId !== assetId || item.sha256 === asset.sha256) continue;
            item.size = asset.size;
            item.sha256 = asset.sha256;
            touched = true;
          }
          return touched;
        }
        for (const resource of project.resources ?? []) {
          if (resource.type !== 'smartTable' || !refreshAttachments(resource.smartTable)) continue;
          Object.assign(resource,stamp);
          changed.add(resource.id);
        }
        for (const page of project.pages) {
          let touched = changed.has(page.resourceId);
          for (const block of page.blocks) {
            if (changed.has(block.resourceId) || (block.type === 'smartTable' && !block.resourceId && refreshAttachments(block.smartTable))) touched = true;
          }
          if (touched) Object.assign(page,stamp);
        }
        for (const module of project.home.modules) {
          const block = module.block;
          if (block?.type === 'smartTable' && !block.resourceId) refreshAttachments(block.smartTable);
        }
        const receipts = (previous.mediaState?.receipts ?? []).filter(item => item.expiresAt > now);
        if (receipts.length >= 256) throw new RequestError(429,'RATE_LIMITED','附件换版次数达到 24 小时上限');
        const {name,mime,size} = asset;
        const next = commits.prepare(room,validateProject(project,{compact:true}),{now,effectTime:notificationTime(),clientId:'asset_replace',requestId:key,actor:actor.audit,
          recordChanges:saved=>({mediaState:{
          versions:[...(previous.mediaState?.versions ?? []).filter(item => item.id !== assetId),asset],
          receipts:[...receipts,{key,digest,revision:saved.revision,expiresAt:now+MEDIA_RECEIPT_WINDOW,assetId,name,mime,size,sha256}],
        }})});
        try {
          const saving=commits.save(room,previous,next,{beforeCommit:authenticate});
          activity?.track(saving,'替换附件',next.project,request,undefined,undefined,next.project.revision);
          await saving;
        }
        catch (error) {
          if (error.code === 'STORAGE_OUTCOME_UNKNOWN') published = true;
          throw error;
        }
        published = true;
        publishCommitted(room,previous,requestId,actor.id);
        return {projectId:id,revision:next.project.revision,asset:media.publicAsset(id,asset)};
      }, () => new RequestError(429,'RATE_LIMITED','待保存的修改较多，请稍后重试'));
      return await work;
    } finally {
      await staged.release(published).catch(error => console.warn('清理附件暂存失败：',error.message));
    }
  }

  function deletionKey(token, projectId, requestId) {
    return createHash('sha256').update(`${token}\0${projectId}\0${requestId}`).digest('hex');
  }
  function deletionReplay(key, digest) {
    const receipt = deletionReceipts.get(key);
    if (!receipt) return null;
    if (receipt.expiresAt <= Date.now()) { deletionReceipts.delete(key); return null; }
    if (receipt.digest !== digest) throw new RequestError(409, 'IDEMPOTENCY_CONFLICT', '同一个 requestId 已用于不同的删除请求');
    return receipt.result;
  }
  async function deleteProject(request, projectId) {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization || '')?.[1];
    if (!token) bearerSession(request, projectId);
    const input = await bodyJSON(request);
    if (Object.keys(input).some(key => !['expectedRevision', 'confirmName', 'requestId', 'expectedAssetIds'].includes(key))) throw new RequestError(400, 'INVALID_INPUT', '删除请求包含不支持的参数');
    if (!OP_ID.test(input.requestId || '')) throw new RequestError(400, 'INVALID_REQUEST_ID', 'requestId 必须是 1–128 位字母、数字、下划线或连字符');
    if (input.expectedAssetIds !== undefined && (!Array.isArray(input.expectedAssetIds) || input.expectedAssetIds.length > 60000 ||
      input.expectedAssetIds.some(id => typeof id !== 'string' || !/^a_[a-f0-9]{32}$/.test(id)) || new Set(input.expectedAssetIds).size !== input.expectedAssetIds.length)) {
      throw new RequestError(400, 'INVALID_ASSET_IDS', 'expectedAssetIds 必须是无重复的项目媒体 ID 列表');
    }
    const key = deletionKey(token, projectId, input.requestId);
    const digest = createHash('sha256').update(JSON.stringify({ expectedRevision: input.expectedRevision, confirmName: input.confirmName,
      ...(input.expectedAssetIds === undefined ? {} : { expectedAssetIds: [...input.expectedAssetIds].sort() }) })).digest('hex');
    const replay = deletionReplay(key, digest);
    if (replay) return replay;
    const session = bearerSession(request, projectId);
    const authorize=()=>{
      const active=sessionFor(session.token,projectId,session.clientId);
      if(accessMode(getRoom(projectId).record)==='wps')throw new RequestError(403,'SERVER_ADMIN_REQUIRED','WPS 工程只能由服务器管理员删除。');
      requirePolicyManager(active);
      if(!active.creator)throw new RequestError(403,'CREATOR_REQUIRED','只有工程创建者或服务器管理员可以删除工程。');
    };
    authorize();
    rate(`delete:${session.clientId}`, 20);
    return archiveProject(request,projectId,input,{session,authorize,key,digest});
  }

  async function archiveProject(request,projectId,input,{session,authorize,key,digest}={}){
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw new RequestError(400, 'INVALID_REVISION', '请提供当前项目版本');
    if (typeof input.confirmName !== 'string' || input.confirmName.length > LIMITS.name) throw new RequestError(400, 'INVALID_INPUT', '请输入完整项目名称以确认删除');
    const room = getRoom(projectId);
    // Seal uploads at the deletion boundary. Previously admitted streams finish
    // after preceding saves, while later mutations remain behind the deletion.
    const pending = [...(room.uploads || [])];
    const drain = room.uploadDrain || { queue:room.queue, queued:0 };
    const work = enqueue(room, async () => {
      await Promise.allSettled(pending);
      const repeated = key&&deletionReplay(key, digest);
      if (repeated) return repeated;
      if(rooms.get(projectId)!==room)throw new RequestError(409,'PROJECT_CHANGED','项目已改变，请刷新。');
      authorize?.();
      if (room.storageError) throw new RequestError(503, 'STORAGE_ERROR', '项目存储尚未确认安全，请检查磁盘并重启服务后再删除');
      if (room.record.project.revision !== input.expectedRevision) {
        const error = new RequestError(409, 'STALE_REVISION', '项目已有新修改，请刷新后重新确认删除');
        error.revision = room.record.project.revision; throw error;
      }
      if (room.record.project.name !== input.confirmName) throw new RequestError(409, 'NAME_CONFIRMATION_MISMATCH', '项目名称不匹配，请输入当前完整名称');
      if (input.expectedAssetIds !== undefined) {
        const actualIds = (await media.list(projectId)).map(asset => asset.id).sort();
        if (JSON.stringify(actualIds) !== JSON.stringify([...input.expectedAssetIds].sort())) {
          throw new RequestError(409, 'STALE_MEDIA', '项目媒体已更新，源工程已保留；请重新备份后再迁移');
        }
      }
      if (media.projectMediaInUse(projectId)) throw new RequestError(409,'PROJECT_BUSY','项目附件正在读取或换版，请稍后再删除');
      let archived;
      try {
        const saving=storage.trashProject(room.record);
        activity?.track(saving,'删除项目',room.record.project,request,session??{nickname:'服务器管理员'});
        archived=await saving;
      }
      catch (error) {
        if (error.rollbackFailed) room.storageError = true;
        if (error.code === 'PROJECT_CHANGED_ON_DISK') throw new RequestError(409, error.code, error.message);
        throw new RequestError(503, 'STORAGE_ERROR', error.rollbackFailed
          ? '删除未完成，恢复文件已保留；请管理员检查数据目录和回收目录后重启服务'
          : '删除未完成，项目和媒体已保留；请检查磁盘空间与权限后重试');
      }
      const result = { ok: true, deleted: true, ...archived };
      if(key)deletionReceipts.set(key, { digest, result, expiresAt: session.expiresAt });
      while (deletionReceipts.size > 10000) deletionReceipts.delete(deletionReceipts.keys().next().value);
      rooms.delete(projectId);
      for (const [sessionToken, value] of sessions) if (value.projectId === projectId) sessions.delete(sessionToken);
      for (const [ticket, value] of exportTickets) if (value.projectId === projectId) {
        exportTickets.delete(ticket); await value.backup.cleanup().catch(() => {});
      }
      for (const socket of room.clients.values()) {
        send(socket, { type: 'deleted', projectId, message: '项目已被删除，当前未保存内容已保留供导出。' });
        socket.close(4004, 'Project deleted');
      }
      room.clients.clear();
      return result;
    }, () => new RequestError(429, 'RATE_LIMITED', '项目有较多待保存操作，请稍后重试'));
    room.uploadDrain = drain;
    room.deletion = work;
    try { return await work; }
    finally {
      if (room.deletion === work) { room.uploadDrain = null; room.deletion = null; }
    }
  }

  async function checkAutomatedWrite(before,after,session){
    if(!before.aiRules)return;
    const assets=auditsFiles(before.aiRules)
      ?await media.list(after.id,{ids:new Set([...projectMediaIds(before),...projectMediaIds(after)])}):[];
    const visible=session?scopedProject(session,before):before;
    try{enforceAiWrite(before,after,assets,visible);}
    catch(error){
      if(error.code!=='AI_RULE_VIOLATION')throw error;
      // Background job messages can be read by users with a partial page grant.
      const message=session&&visible===before?error.message:'不符合项目 AI 写入规则，请联系项目管理者核对。';
      throw new RequestError(400,error.code,message);
    }
  }

  /** Both transports compile, validate, persist and broadcast inside this one project queue. */
  async function mutate(session, input, { socket, request, automation = false, legacy = false, resume = false, compile, beforeCommit, delegated, compact = false } = {}) {
    const authenticate = delegated?.authorize ?? (() => sessionFor(session.token, session.projectId, session.clientId));
    authenticate();
    requireEditor(session);
    const room = getRoom(session.projectId);
    if (!OP_ID.test(input.requestId || '')) throw new RequestError(400, 'INVALID_OPERATION', '操作 ID 不合法');
    // A continuous typing session checkpoints several times per second.
    // Only small interactive edits use this short window. Bulk writes and
    // automation retain the original per-minute budget and room queue cap.
    const live=socket&&Array.isArray(input.ops)&&input.ops.length===1&&
      ['block:update','page:update','node:update','edge:update','nodes:move','resource:board-edit'].includes(input.ops[0]?.kind)
      &&Buffer.byteLength(JSON.stringify(input.ops))<=64*1024;
    if(live)rate('live:'+session.clientId,18,1000);
    else rate('op:'+session.clientId,240);
    const rateLimited = () => new RequestError(429, 'RATE_LIMITED', '待保存的修改较多，请稍后再试');
    if (room.queued >= 64) throw rateLimited();
    let prepared, preparationError;
    if (compile && delegated && !delegated.planId && input.expectedRevision === room.record.project.revision &&
        !room.record.aiReceipts?.some(receipt=>receipt.grantId === delegated.grant.id && receipt.requestId === input.requestId)) {
      try { prepared = await compile(scopedProject(session,room.record.project)); }
      catch (error) { preparationError = error; }
      authenticate();
      if (getRoom(session.projectId) !== room) throw new RequestError(404,'PROJECT_NOT_FOUND','工程已不存在');
      if (room.queued >= 64) throw new RequestError(429,'RATE_LIMITED','待保存的修改较多，请稍后再试');
    }
    const work = enqueue(room, async () => {
      authenticate();
      if (socket && room.clients.get(session.clientId) !== socket) throw new RequestError(401, 'AUTH_REPLACED', '此客户端会话已在另一个连接中打开');
      const previous = room.record;
      if (delegated && room.uncertainAiReceipts?.some(item => item.grantId === delegated.grant.id && item.requestId === input.requestId)) {
        throw new RequestError(503,'STORAGE_OUTCOME_UNKNOWN','保存结果待核对，请重启服务后查询原请求');
      }
      const aiReceipt = delegated && aiMutationReceipt(previous, input, delegated, RequestError);
      if (aiReceipt?.response) return aiReceipt.response;
      const receipts = room.receipts ??= new Map();
      const key = `${session.clientId}:${input.requestId}`;
      const digest = mutationDigest(input), receipt = receipts.get(key);
      const historyMatch = previous.appliedOperations.some(op => op.clientId === session.clientId && op.opId === input.requestId);
      if (!delegated && !input.dryRun && (receipt || historyMatch)) {
        if (!legacy && !receipt) throw new RequestError(409, 'HISTORY_EXPIRED', '此请求的去重凭据已过期，请读取最新项目后使用新的 requestId');
        if (!legacy && receipt.digest !== digest) throw new RequestError(409, 'IDEMPOTENCY_CONFLICT', '同一个 requestId 已用于不同的请求内容');
        if (socket) update(socket, room, input.requestId, session.clientId);
        if (socket) return;
        return mutationResponse(session,room, input, { deduplicated: true, result: receipt?.result ?? {} },compact);
      }
      if (room.storageError) throw new RequestError(503, 'STORAGE_ERROR', '项目存储出现错误，已暂停写入。请检查磁盘并重启服务');
      const expectedRevision = resume ? previous.project.revision : input.expectedRevision;
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new RequestError(400, 'INVALID_REVISION', '项目版本无效，请重新连接');
      if (!legacy && expectedRevision !== previous.project.revision) {
        const error = new RequestError(409, 'STALE_REVISION', '项目版本已更新，请读取最新快照后重新应用修改');
        error.revision = previous.project.revision; throw error;
      }
      if (expectedRevision > previous.project.revision) throw new RequestError(400, 'INVALID_REVISION', '项目版本无效，请重新连接');
      if (expectedRevision < previous.dedupeFloorRevision) throw new RequestError(409, 'HISTORY_EXPIRED', '此修改对应的历史过旧，请保留本地备份后重新同步');
      let contactIntents = [];
      if (socket && input.contactReminders !== undefined) {
        if (session.authProvider !== 'wps' || !session.wpsIdentity) throw new RequestError(403, 'WPS_NOTIFICATIONS_REQUIRED', '联系人提醒仅对已验证的 WPS 项目编辑者开放');
        try { contactIntents = normalizeContactReminderIntents(input.contactReminders); }
        catch (error) { throw new RequestError(400, error.code, error.message); }
      }
      let ops, result, project;
      try {
        if (preparationError) throw preparationError;
        ({ ops, result = {} } = prepared ?? (compile ? await compile(scopedProject(session,previous.project))
          : input.action !== undefined ? compileAction(scopedProject(session,previous.project), input.action, input.args, {
              actor:session.nickname,layoutGeneratedGraphs:!!mcpActor(session,request),
              ...(session.wpsIdentity?{actorContact:{id:smartAutomationContactId(session.wpsIdentity),name:session.wpsIdentity.name||session.nickname}}:{}),
            }) : mcpActor(session,request) ? planGeneratedGraphOperations(scopedProject(session,previous.project),input.ops,{actor:session.nickname})
              : { ops: input.ops }));
        if (!Array.isArray(ops) || (!ops.length && input.action === undefined) || ops.length > LIMITS.operations) throw new RequestError(400, 'INVALID_OPERATION', '操作批次为空或过大');
        const replacesContent = ops.some(op => op?.kind === 'graph:replace' || (op?.kind === 'doc:update' && op.patch && (Object.hasOwn(op.patch, 'source') || Object.hasOwn(op.patch, 'mode'))));
        if (legacy && replacesContent && input.expectedRevision !== previous.project.revision) throw new RequestError(409, 'STALE_REVISION', '其他协作者已修改此项目，请检查最新内容后重新应用源码或整图替换');
        project = ops.length ? applyOperations(previous.project, ops, { actor:session.nickname,compact:true }) : previous.project;
      } catch (error) {
        if (!legacy && !error.status) throw new RequestError(error.code === 'CONFLICT' ? 409 : 400, error.code || 'INVALID_OPERATION', error.message);
        throw error;
      }
      if (delegated) authenticate();
      if ((session.mcpGrantId || delegated) && ops.some(op => ['page:purge','trash:empty','resource:remove','doc:remove','history:apply'].includes(op.kind)))
        throw new RequestError(403,'MCP_CONTENT_ONLY','永久删除和历史回退需要在工作空间中人工确认。');
      checkPageChanges(session.wpsScope,previous.project,project,RequestError,ops);
      const automated=automation||delegated||mcpActor(session,request,delegated);
      if(ops.some(op=>op.kind==='project:ai-rules')){
        if(automated||!socket)throw new RequestError(403,'AI_RULES_FORBIDDEN','只能在工作空间中管理项目 AI 写入规则。');
        requireRuleManager(session);
      }
      if(automated&&previous.project.aiRules)await checkAutomatedWrite(previous.project,project,session);
      const assertExtensionAvailability = await verifyExtensionChanges(previous.project, project);
      await verifyNoteMedia(previous.project, project);
      if (ops.some(op => op.kind === 'resource:board-edit' || op.resource?.board || op.patch?.board)) {
        await verifyBoardMedia(previous.project, project);
      }
      if (delegated) {
        const previousAssets = projectMediaIds(previous.project);
        const introduced = [...projectMediaIds(project)].filter(id=>!previousAssets.has(id));
        if (introduced.length) {
          const assets = new Set((await media.list(project.id)).map(item=>item.id));
          if (introduced.some(id=>!assets.has(id))) throw new RequestError(400,'ASSET_NOT_FOUND','内容引用了本工程没有的附件');
        }
      }
      // OAuth plans freeze the actual operations. REST compares the caller's
      // original input, because compilation may allocate new entity IDs.
      // The browser checks UI automation locally before emitting interactive ops.
      const needsReview=previous.project.aiRules?.instructions&&
        (delegated||mcpActor(session,request)||(!socket&&automation));
      const previewKey=(mcpActor(session,request)?'mcp:':'api:')+digest;
      if(input.dryRun){
        const before=scopedProject(session,previous.project);
        if(delegated)return aiMutationResponse(scopedProject(session,project),input,{
          revision:previous.project.revision,applied:false,result,before});
        const response=mutationResponse(session,room,input,{project,result},compact||Boolean(socket));
        response.editingGuide=editingGuide(scopedProject(session,project),before);
        if(needsReview){
          const previews=session.writePreviews??=createBoundedCache({maxEntries:32,maxWeight:32});
          previews.set(previewKey,Date.now()+5*60_000);
        }
        return response;
      }
      if(needsReview&&(delegated?!delegated.planId:
          input.expectedRevision!==previous.project.revision||!(session.writePreviews?.get(previewKey)>Date.now()))){
        throw new RequestError(409,'AI_PREVIEW_REQUIRED',delegated
          ?'请先读取 project_context 中的项目规范，调用 preview_changes 逐条复核，再用返回的 planId 提交。'
          :'请先读取最新项目规范，以相同会话、修订和内容预演（dryRun=true），核对 editingGuide 后在 5 分钟内提交。');
      }
      const remember = contactReminder => {
        receipts.set(key, { digest, result, ...(contactReminder ? {contactReminder} : {}) });
        while (receipts.size > DEDUPE_LIMIT) receipts.delete(receipts.keys().next().value);
      };
      // An action may be a valid no-op, such as ungrouping nodes that have no groups.
      if (!ops.length) {
        if (aiReceipt) {
          const { aiReceipts, response } = aiReceipt.finish(previous.project, false, result);
          await savePrivateRecord(room, previous, { ...previous, aiReceipts }, authenticate);
          authenticate();
          return response;
        }
        remember();
        if (socket) return;
        return mutationResponse(session,room, input, { result },compact);
      }
      const now = notificationTime();
      let savedAiReceipt;
      const next = commits.prepare(room,project,{now:Date.now(),effectTime:now,clientId:session.clientId,requestId:input.requestId,
        actor:mcpActor(session,request,delegated)??(delegated && {kind:'ai',clientId:delegated.grant.clientId,name:delegated.grant.actor,
          ...(delegated.grant.subjectId && {subjectId:delegated.grant.subjectId})}),
        recordChanges:saved=>{
          savedAiReceipt = aiReceipt && aiReceipt.finish(saved,true,result);
          if (savedAiReceipt) return {aiReceipts:savedAiReceipt.aiReceipts};
        },
      });
      if(ops.some(op=>op.kind==='project:ai-rules'))delete next.aiRulesReport;
      if(previous.wpsAccess)savePageVersions(previous,next,session.nickname,{separate:ops.some(op=>op.kind==='history:apply')});
      const httpResult = !socket && !delegated && mutationResponse(session,room,input,{project,applied:true,result},compact);
      let contactReminder;
      if (contactIntents.length) {
        let staged;
        const deliveryRevision = wpsNotificationDelivery.contactRevision(next, session.wpsIdentity);
        try { staged = stageContactReminders(previous, next, contactIntents, smartAutomationContactId(session.wpsIdentity), now, deliveryRevision); }
        catch (error) {
          if (error.code !== 'CONTACT_REMINDER_LIMIT') throw error;
          throw new RequestError(429, error.code, error.message);
        }
        if (staged) { next.smartNotifications = staged.state; contactReminder = staged.ack; }
      }
      const staged=await storage.recycle.prepare(previous,next);
      const saving=commits.save(room,previous,next,{pauseOnFailure:true,
        beforeCommit:() => { authenticate(); beforeCommit?.(); assertExtensionAvailability(); }}).then(()=>{
        staged?.publish();
      },async error=>{
        if(staged&&error.code!=='STORAGE_OUTCOME_UNKNOWN')await staged.abort().catch(()=>{});
        throw error;
      });
      activity?.track(saving,'修改项目',next.project,request,session,
        socket?'web':delegated?(delegated.grant.resource.endsWith('/mcp')?'mcp':'ai'):undefined,next.project.revision);
      await saving;
      if (!delegated) remember(contactReminder);
      const smartNotificationRecipientCount = socket && session.authProvider === 'wps'
        ? countNewSmartNotificationRecipients(previous.smartNotifications, next.smartNotifications) : 0;
      publishCommitted(room, previous, input.requestId, session.clientId, socket, {
        ...(smartNotificationRecipientCount ? {smartNotificationRecipientCount} : {}),
        ...(contactReminder ? {contactReminder} : {}),
      });
      if (contactReminder) scheduleContactReminderTick();
      authenticate();
      if (savedAiReceipt) return savedAiReceipt.response;
      if (enrollSavedWpsSourceWatches(room, wps.get(session.wpsSessionId), previous.project)) tickWpsSourceWatches();
      return httpResult;
    }, rateLimited);
    return work;
  }

  const submitLive=createLiveEdits({activity,
    commits,RequestError,historyLimit:DEDUPE_LIMIT,notificationTime,reply:update,
    authenticate(room,socket,committing=false){
      const session=socket.session;
      sessionFor(session.token,session.projectId,session.clientId);
      requireEditor(session);
      if(!committing&&room.clients.get(session.clientId)!==socket)throw new RequestError(401,'AUTH_REPLACED','此客户端连接已被替代');
    },
    publish(room,previous,accepted,changes){
      const last=accepted.at(-1);
      publishMutation(room,last.message.opId,last.socket.session.clientId,null,null,previous.project,
        new Map(accepted.map(({socket,message,skippedBoardRemovals})=>[socket,{opId:message.opId,skippedBoardRemovals}])),changes);
      publishChangedNotificationInboxes(room,previous.smartNotifications,room.record.smartNotifications);
    },
    fail(socket,error,opId,room){
      try{sessionFor(socket.session.token,socket.session.projectId,socket.session.clientId);}
      catch(auth){errorMessage(socket,auth,opId);return;}
      errorMessage(socket,error,opId,room);
    },
  });

  async function handleOperation(socket, message) {
    try {
      const room=getRoom(socket.session.projectId);
      if(socket.liveBatch&&message.liveEdit===true&&(message.textEdit!==undefined||message.boardMove!==undefined)){
        if(message.ops!==undefined||message.boardMove!==undefined&&(!socket.liveDelta||message.textEdit!==undefined))
          throw new RequestError(400,'INVALID_OPERATION','每次只能提交一项增量');
        requireEditor(socket.session);
        const base=room.record.project.revision===message.baseRevision?room.record.project:
          room.liveThrough===room.record.project.revision&&room.liveBase?.revision===message.baseRevision?room.liveBase:null;
        if(!base){
          if(room.record.appliedOperations.some(item=>item.clientId===socket.session.clientId&&item.opId===message.opId)){
            rate('live:'+socket.session.clientId,18,1000);
            return update(socket,room,message.opId,socket.session.clientId);
          }
          throw new RequestError(409,'CONFLICT','修改基准已过期，请同步后重试');
        }
        message.ops=[message.boardMove!==undefined?expandBoardMove(base,message.boardMove):expandTextEdit(base,message.textEdit)];
      }
      const size=!socket.session.mcpGrantId&&!message.enforceAiRules&&socket.liveBatch&&message.liveEdit===true&&typeof message.opId==='string'&&OP_ID.test(message.opId)
        &&liveEditSize(room.record.project,message);
      if(size){
        requireEditor(socket.session);
        rate('live:'+socket.session.clientId,18,1000);
        const digest=()=>mutationDigest({expectedRevision:message.baseRevision,ops:message.ops});
        return await submitLive(room,{socket,message,computeDigest:digest},size);
      }
      await mutate(socket.session, { requestId: message.opId, expectedRevision: message.baseRevision, ops: message.ops,
        contactReminders:message.contactReminders }, { socket, legacy: true, automation:message.enforceAiRules===true });
    } catch (error) { errorMessage(socket, error, message.opId, rooms.get(socket.session.projectId)); }
  }

  // Live selections and gesture previews stay out of the saved project.
  const peerIndexes=new WeakMap();
  function selectionFor(project,doc,peer,selection) {
    if(!selection.length)return selection;
    let sources=[doc.graph.nodes,doc.graph.edges,doc.graph.groups];
    if(peer.surface==='home')sources=[project.home?.modules];
    if(peer.surface==='article')sources=[project.pages?.find(p=>p.id===peer.pageId)?.blocks];
    if(peer.surface==='board')sources=[project.resources?.find(r=>r.id===peer.resourceId)?.board?.elements];
    // All clients in a revision share the same immutable element arrays.
    // Avoid walking every item of a large board for every pointer event.
    const indexes=sources.filter(Boolean).map(items=>{
      let ids=peerIndexes.get(items);
      if(!ids){ids=new Set(items.map(item=>item.id));peerIndexes.set(items,ids);}
      return ids;
    });
    return [...new Set(selection)].filter(id=>indexes.some(index=>index.has(id)));
  }
  function livePresence(message,project,page,role) {
    const resource=resourcePresence(message,project,role);
    if(!resource&&!['article','board','graph','home','workspace'].includes(message.surface))return {};
    const extra=resource||{surface:message.surface};
    if(message.surface==='home'&&project.home?.modules.some(m=>m.id===message.anchorId))extra.anchorId=message.anchorId;
    if(message.surface==='board'){
      const resource=project.resources?.find(r=>r.id===message.resourceId);
      if(!resource?.board||page&&page.resourceId!==resource.id)return {};
      extra.resourceId=resource.id;
    }
    if(message.surface==='article'&&message.header===true)extra.header=true;
    if(message.surface==='article'&&page?.blocks.some(b=>b.id===message.anchorId))extra.anchorId=message.anchorId;
    const {range,motion}=message;
    if(range&&['content','title','summary','caption','description','alt','label','text','notes','preview'].includes(range.field)
      &&[range.start,range.end].every(i=>Number.isSafeInteger(i)&&i>=0&&i<=2000000)&&range.start<=range.end){
      extra.range={field:range.field,start:range.start,end:range.end};
    }
    if(!resource&&message.surface!=='workspace'){
      extra.editing=role==='editor'&&!!(message.editing||message.motion||extra.range&&extra.range.field!=='preview');
    }
    if(resource||role==='reader')return extra;
    const coord=n=>Number.isFinite(n)&&Math.abs(n)<=LIMITS.coordinate;
    if(motion?.kind==='move'&&coord(motion.dx)&&coord(motion.dy)){
      extra.motion={kind:'move',dx:motion.dx,dy:motion.dy};
      if(message.surface==='board'&&typeof motion.anchor==='string'&&message.selection?.includes(motion.anchor)
          &&coord(motion.x)&&coord(motion.y)){
        Object.assign(extra.motion,{anchor:motion.anchor,x:motion.x,y:motion.y});
      }
    }
    if(message.surface==='board'&&motion?.kind==='erase')extra.motion={kind:'erase'};
    if(['resize','drop'].includes(motion?.kind)&&[motion.x,motion.y,motion.w,motion.h].every(coord))extra.motion={kind:motion.kind,x:motion.x,y:motion.y,w:motion.w,h:motion.h};
    if(motion?.kind==='stroke'&&Array.isArray(motion.points)&&motion.points.length<=64&&motion.points.every(p=>Array.isArray(p)&&p.length===2&&p.every(coord)))
      extra.motion={kind:'stroke',points:motion.points};
    return extra;
  }
  function handlePresence(socket, message) {
    const session = socket.session;
    if (!rates.allow(`presence:${session.clientId}`, 75, 1000)) return;
    const room = getRoom(session.projectId);
    const docId = message.docId === undefined ? socket.peer.docId : message.docId;
    const doc = room.record.project.documents.find(doc => doc.id === docId);
    if (!ID.test(docId || '') || !doc) throw new RequestError(400, 'INVALID_PRESENCE', '协作光标的画布不存在');
    const pageId = message.pageId === undefined ? (message.docId === undefined ? socket.peer.pageId : null) : message.pageId;
    const blockId = message.blockId === undefined ? null : message.blockId;
    const page = room.record.project.pages?.find(page => page.id === pageId && !page.archived);
    if (pageId !== null && (!ID.test(pageId || '') || !page)) throw new RequestError(400, 'INVALID_PRESENCE', '协作页面不存在');
    if (blockId !== null && (!ID.test(blockId || '') || !page?.blocks.some(block => block.id === blockId))) throw new RequestError(400, 'INVALID_PRESENCE', '协作内容块不存在');
    const cursor = message.cursor ?? null;
    if (cursor !== null && (!Number.isFinite(cursor.x) || !Number.isFinite(cursor.y) || Math.abs(cursor.x) > LIMITS.coordinate || Math.abs(cursor.y) > LIMITS.coordinate)) throw new RequestError(400, 'INVALID_PRESENCE', '协作光标坐标不合法');
    const selection = message.selection ?? [];
    if (!Array.isArray(selection) || selection.length > 100 || selection.some(id => typeof id !== 'string' || !ID.test(id))) throw new RequestError(400, 'INVALID_PRESENCE', '协作选择不合法');
    const {role}=socket.peer;
    const extra=livePresence(message,room.record.project,page,role);
    socket.peer = { ...peerProfile(socket.peer),docId,pageId,blockId,...extra,cursor:cursor?{x:cursor.x,y:cursor.y}:null,
      selection:extra.surface?selectionFor(room.record.project,doc,{...extra,pageId},selection):[...new Set(selection)] };
    publishPeers(room,session.clientId);
  }

  const automationAPI = createAutomationAPI({ releaseStatus,getRoom, bearerSession, requireDownload, scopedProject, bodyJSON, json, mutate, RequestError, version: VERSION, getRenderer, legacyProject });

  const aiChecks=createAiChecks({rooms,getRoom,media,enqueue,savePrivateRecord,now:notificationTime,closing:()=>closing,RequestError});
  function requireRuleManager(session){
    requireEditor(session);
    if(session.mcpGrantId||session.authProvider==='wps'&&(projectPermission(session)!=='manager'||
      scopedProject(session,getRoom(session.projectId).record.project,'manager')!==getRoom(session.projectId).record.project)){
      throw new RequestError(403,'AI_RULES_FORBIDDEN','请使用具有整个项目管理权限的工作空间账号。');
    }
  }
  async function aiCheckRoute(request,response,id){
    const authorize=()=>requireRuleManager(bearerSession(request,id));
    authorize();
    if(request.method==='GET')return json(response,200,{report:aiChecks.current(getRoom(id).record)});
    if(request.method!=='POST')throw new RequestError(405,'METHOD_NOT_ALLOWED','请使用 GET 或 POST');
    rate('ai-check:'+id,20);
    await bodyJSON(request);
    const report=await aiChecks.run(id,authorize);
    return json(response,200,{report});
  }

  async function savePrivateRecord(room, previous, next, authorize) {
    const saving=commits.save(room,previous,next,{beforeCommit:authorize && (()=>authorize(previous))});
    if(next.project!==previous.project)activity?.track(saving,'执行自动化规则',next.project,null,null,'system',next.project.revision);
    await saving;
  }

  function savePrivateState(projectId, prepare, authorize) {
    const room = getRoom(projectId);
    const work = enqueue(room, async () => {
      getRoom(projectId);
      if (room.storageError) throw new RequestError(503, 'STORAGE_ERROR', '项目存储出现错误，请检查磁盘并重启服务');
      const previous = room.record;
      await savePrivateRecord(room, previous, prepare(previous), authorize);
    }, () => new RequestError(429, 'RATE_LIMITED', '待保存的修改较多，请稍后再试'));
    return work;
  }

  async function verifyAiConsent(request, record, role, input) {
    const projectId = record.project.id;
    if (accessMode(record) === 'wps') {
      wps.assertPolicy(record.wpsAccess);
      await accessDirectory.prepare(record.wpsAccess,wps.current(request).identity,{fresh:true});
      const member = verifiedWpsProjectMember(record, request);
      if (role === 'editor' && member.role !== 'editor') throw new RequestError(403, 'READ_ONLY', '此 WPS 账号只有阅读权限');
      return { actor:`${(member.principal.identity.name.trim() || 'WPS 用户').slice(0, 44)}（AI）`,
        subjectId:smartAutomationContactId(member.principal.identity),
        wpsSessionId:member.principal.id, principalExpiresAt:member.principal.expiresAt };
    }
    const nickname = inputString(input.nickname ?? '访客', '授权人', 44);
    await verifyProjectPassword(record, role, input.password);
    if ((getRoom(projectId).record.accessRevision ?? 0) !== (record.accessRevision ?? 0)) {
      throw new RequestError(409, 'ACCESS_CHANGED', '项目权限已更改，请使用最新访问方式重新确认');
    }
    return { actor:`${nickname}（AI）` };
  }

  function verifyAiWpsGrant(record, role, sessionId) {
    if (!wps.available || wps.appId !== record.wpsAccess?.appId) return false;
    const principal = wps.get(sessionId);
    if(!principal)return false;
    const scope=accessDirectory.scope(record.wpsAccess,principal.identity);
    if(!scope.role || (role==='editor' && scope.role!=='editor'))return false;
    return {wpsScope:scope,wpsIdentity:principal.identity};
  }

  let aiAPI;
  const initAiAPI = () => createAiAPI({ releaseStatus,activity,clients:aiClientRegistry, pluginCatalog, origin:publicOrigin, nativeTls:!!serverTls, trustedProxy:aiProxyAllowed, version:VERSION,
    bodyJSON, json, mutate, prepareAction:actionPreparation.prepare, getRoom, saveState:savePrivateState, verifyConsent:verifyAiConsent, verifyWpsGrant:verifyAiWpsGrant,
    bearerSession, requirePolicyManager, requireCurrentSession:session => sessionFor(session.token, session.projectId, session.clientId),
    serveAsset:(id, assetId, request, response, authorize) => media.serve(id, assetId, request, response, authorize, { download:true }),
    replaceAsset:(...args) => replaceProjectAsset(...args), rate, RequestError });
  const smartForms = createSmartFormRoutes({ activity,getRoom, bearerSession, sessionFor, requirePolicyManager, bodyJSON, json, rate, media, accessDirectory,
    commits, wps, readWpsSource:wpsCloudDbsheet && (args => wpsCloudDbsheet.read(args)), wpsSourceSignal:stopWpsCloudFiles.signal,
    clock:notificationTime, publishMutation:publishCommitted });

  // Check new bindings only. An old missing file must not block correcting text
  // on the same board, and dragging a card should not open all project media.
  async function verifyNoteMedia(previous, project) {
    const key = file => file.type+' '+file.url;
    const files = [...projectNoteFiles(project)].filter(file => !/^https?:/i.test(file.url));
    if (!files.length) return;
    const known = new Set(Array.from(projectNoteFiles(previous),key));
    const added = files.filter(file => !known.has(key(file)));
    if (!added.length) return;
    const ids = new Set(added.map(file => projectOwnedMediaId(file.url,project.id)));
    const assets = new Map((await media.list(project.id,{ids})).map(asset => [asset.url,asset.mime]));
    for (const file of added) {
      const mime = assets.get(file.url);
      if (!mime) throw new RequestError(400,'ASSET_NOT_FOUND','模型批注引用的项目附件不存在。');
      if (!mime.startsWith(file.type+'/') && !(mime==='application/ogg' && file.type==='video'))
        throw new RequestError(400,'INVALID_NOTE_MEDIA','模型批注引用的附件类型不符。');
    }
  }

  async function verifyBoardMedia(previous, project) {
    const old = new Map(previous.resources?.filter(item => item.type === 'visualBoard').map(item => [item.id,item.board]));
    const changed = {resources:[]};
    for (const resource of project.resources ?? []) {
      if (resource.type !== 'visualBoard') continue;
      const originals = new Map(old.get(resource.id)?.elements.map(item => [item.id,item]));
      const elements = resource.board.elements.filter(item => {
        if (item.kind !== 'media') return false;
        const prior = originals.get(item.id);
        return !prior || prior.assetId !== item.assetId || prior.mime !== item.mime || prior.previewId !== item.previewId;
      });
      if (elements.length) changed.resources.push({type:'visualBoard',board:{elements}});
    }
    if (!changed.resources.length) return;
    const ids = new Set(boardAssetIds(changed));
    const assets = new Map((await media.list(project.id,{ids})).map(item => [item.id,item]));
    const message = boardAssetError(changed,id => assets.get(id));
    if (message) throw new RequestError(400, assets.size < ids.size ? 'ASSET_NOT_FOUND' : 'INVALID_BOARD_MEDIA', message);
  }

  async function verifyExtensionChanges(previous, project) {
    const prior = new Map(previous.resources?.filter(item=>item.type === 'extension').map(item=>[item.id,item.extension]));
    const changed = (project.resources ?? []).filter(item =>
      item.type === 'extension' && JSON.stringify(item.extension) !== JSON.stringify(prior.get(item.id)));
    function check() {
      for (const {extension} of changed) {
        const type = pluginCatalog.resolveType(extension);
        if (!type) throw new RequestError(409,'PLUGIN_UNAVAILABLE','扩展资料需要安装并启用支持其数据版本的插件');
        try { assertExtensionContent(extension.data,type.content); }
        catch (error) { throw new RequestError(400,'PLUGIN_CONTENT_INVALID',error.message); }
      }
    }
    check();
    if (changed.some(item=>item.extension.assetIds.length)) {
      const assets = new Set((await media.list(project.id)).map(item=>item.id));
      if (changed.some(item=>item.extension.assetIds.some(id=>!assets.has(id)))) {
        throw new RequestError(400,'ASSET_NOT_FOUND','扩展资料包含本工程没有的附件');
      }
    }
    return check;
  }

  function resolvePluginRule(id, ruleId) {
    const manifest = pluginCatalog.activeManifest(id);
    const template = manifest?.rules?.find(rule=>rule.id === ruleId);
    return template && {version:manifest.version,template};
  }

  function pluginRuleRoute(request,response,id) {
    const session = bearerSession(request,id);
    if (request.method === 'GET') return json(response,200,getRoom(id).record.pluginRules ?? {rules:[],jobs:[]});
    if (request.method !== 'POST') throw new RequestError(405,'METHOD_NOT_ALLOWED','此请求方法不受支持');
    requirePolicyManager(session);
    return bodyJSON(request).then(async input => {
      const {pluginId,ruleId,enabled} = input ?? {};
      if (typeof pluginId !== 'string' || typeof ruleId !== 'string' || typeof enabled !== 'boolean') {
        throw new RequestError(400,'INVALID_RULE','请提供插件、规则和启用状态');
      }
      function authorize() { requirePolicyManager(sessionFor(session.token,id,session.clientId)); }
      await savePrivateState(id, previous => {
        const stored = previous.pluginRules?.rules.find(rule=>rule.pluginId === pluginId && rule.ruleId === ruleId);
        const defined = resolvePluginRule(pluginId,ruleId) ?? (!enabled && stored && {version:stored.version,template:{trigger:{kind:'project.changed'},actions:[]}});
        if (!defined) throw new RequestError(404,'PLUGIN_RULE_UNAVAILABLE','该插件规则当前不可用');
        for (const action of defined.template.actions) if (enabled && action.kind === 'webhook' && !ruleConnections.has(action.connection)) {
          throw new RequestError(409,'PLUGIN_CONNECTION_UNAVAILABLE','请先配置规则所需的外部连接');
        }
        const pluginRules = configureRule(previous,{pluginId,ruleId,enabled,...defined,actor:session.nickname,now:notificationTime()});
        return {...previous,pluginRules};
      },authorize);
      return json(response,200,getRoom(id).record.pluginRules);
    });
  }

  let pluginRuleTick;
  function tickPluginRules() {
    if (pluginRuleTick) return pluginRuleTick;
    pluginRuleTick = (async () => {
      async function runProject(id,room) {
        if (closing || room.storageError || !room.record.pluginRules || room.queued >= 64) return;
        room.queued++;
        const work = room.queue.then(async () => {
          if (closing || rooms.get(id) !== room || room.storageError) return null;
          let previous = room.record;
          const now = notificationTime(), resolve = resolvePluginRule;
          const timers = stageRuleTimers(previous,{now,resolve});
          if (timers) {
            await savePrivateRecord(room,previous,{...previous,pluginRules:timers});
            previous = room.record;
          }
          const job = previous.pluginRules.jobs.find(item=>item.phase === 'pending' || item.phase === 'sending');
          if (!job) return null;
          const finish = (phase,error) => savePrivateRecord(room,previous,{...previous,pluginRules:setRuleJob(previous,job.id,phase,error ? {error}: {})});
          if (job.phase === 'sending') { await finish('unknown','进程中断，外部调用结果未知'); return null; }
          const active = ruleForJob(previous,job,resolve);
          if (!active) { await finish('cancelled'); return null; }
          const {template} = active, condition = template.condition;
          if (condition && !previous.project.pages.find(page=>page.id === condition.pageId && !page.archived)?.title.includes(condition.text)) {
            await finish('skipped');
            return null;
          }
          const actions = template.actions.filter(item=>item.kind === 'content').map(({action,args})=>({action,args}));
          const hook = template.actions.find(item=>item.kind === 'webhook');
          const connection = hook && ruleConnections.get(hook.connection);
          if (hook && !connection) { await finish('failed','外部连接已停用'); return null; }
          const actor = `自动化 ${job.pluginId}`.slice(0,48);
          let project, assertExtensionAvailability;
          try {
            const {ops} = actions.length ? compileAction(previous.project,'project.batch',{steps:actions},{actor}) : {ops:[]};
            project = ops.length ? applyOperations(previous.project,ops,{actor,compact:true}) : previous.project;
            if(ops.length)await checkAutomatedWrite(previous.project,project);
            assertExtensionAvailability = await verifyExtensionChanges(previous.project,project);
          } catch (error) { await finish('failed',String(error.message).slice(0,240)); return null; }
          if (project !== previous.project && JSON.stringify(compactProject(project)) === JSON.stringify(compactProject(previous.project))) {
            project = previous.project;
          }
          const changes = saved=>({pluginRules:setRuleJob(previous,job.id,connection ? 'sending' : 'done',{revision:saved.revision})});
          let next;
          try {
            next = project === previous.project ? {...previous,...changes(project)} :
              commits.prepare(room,project,{now,origin:`plugin:${job.pluginId}`,clientId:'plugin_rule',requestId:job.id,recordChanges:changes});
            await savePrivateRecord(room,previous,next,()=>{
              if (!ruleForJob(room.record,job,resolve)) throw new RequestError(409,'PLUGIN_RULE_UNAVAILABLE','规则已停用');
              assertExtensionAvailability();
            });
          } catch (error) {
            if (error.code === 'PLUGIN_RULE_UNAVAILABLE' || error.code === 'PLUGIN_UNAVAILABLE') { await finish('cancelled'); return null; }
            if (error.code === 'REVISION_LIMIT') { await finish('failed',error.message); return null; }
            throw error;
          }
          if (project !== previous.project) publishCommitted(room,previous,job.id,'plugin_rule');
          return connection && {connection,job,revision:project.revision};
        });
        room.queue=work.catch(()=>{}).finally(()=>{room.queued--;});
        const outbound = await work;
        if (!outbound) return;
        const {connection,job,revision} = outbound;
        let phase='done';
        let reason;
        if (!ruleForJob(room.record,job,resolvePluginRule)) phase='cancelled';
        else try {
          const response = await fetch(connection,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
            headers:{'Content-Type':'application/json','Idempotency-Key':job.id},
            body:JSON.stringify({jobId:job.id,projectId:id,pluginId:job.pluginId,ruleId:job.ruleId,revision})});
          await response.body?.cancel();
          if (!response.ok) { phase='failed'; reason=`外部连接返回 HTTP ${response.status}`; }
        } catch { phase='unknown'; reason='无法确认外部调用结果'; }
        if (rooms.get(id) === room) await savePrivateState(id,previous=>({...previous,pluginRules:setRuleJob(previous,job.id,phase,reason ? {error:reason}: {})}));
      }
      const projects = [...rooms].filter(([,room])=>room.record.pluginRules).values();
      async function drain() {
        for (const [id,room] of projects) {
          try { await runProject(id,room); }
          catch (error) { console.warn('插件规则执行失败：',error.message); }
        }
      }
      await Promise.all(Array.from({length:4},drain));
    })().finally(()=>{pluginRuleTick=null;});
    return pluginRuleTick;
  }

  function readDelayedButtonProject(session) {
    requireEditor(sessionFor(session.token, session.projectId, session.clientId));
    return scopedProject(session,getRoom(session.projectId).record.project,'editor');
  }

  function checkButtonFlowWpsMessages(session, digest) {
    if (session.authProvider !== 'wps' || !session.wpsIdentity?.companyId || session.wpsIdentity.companyId === '0') {
      throw new RequestError(403, 'WPS_ENTERPRISE_REQUIRED', 'WPS 协作消息需要当前项目的 WPS 企业编辑身份');
    }
    if (digest && getRoom(session.projectId).record.wpsMessageRuns?.some(run => run.digest === digest && run.expiresAt > Date.now())) {
      throw wpsMessageRunUnknown();
    }
    smartButtonMessages.assertAvailable(session.wpsIdentity);
  }

  async function sendButtonFlowWpsMessage(session, input, step, digest) {
    const { projectId, wpsIdentity, token, clientId } = session;
    const getLiveRoom = () => {
      requireEditor(sessionFor(token, projectId, clientId));
      return getRoom(projectId);
    };
    const room = getLiveRoom();
    if (digest) {
      if (room.queued >= 64) throw new RequestError(429, 'RATE_LIMITED', '待保存的修改较多，请稍后再试');
      room.queued++;
      const claim = room.queue.then(async () => {
        if (getLiveRoom() !== room || room.record.project.revision !== step.revision) {
          throw new RequestError(409, 'WPS_MESSAGE_CHANGED', '按钮配置或记录已更新，请确认最新内容后再操作');
        }
        step.signal.throwIfAborted();
        step.assertAccess?.();
        checkButtonFlowWpsMessages(session, digest);
        const now = Date.now();
        const wpsMessageRuns = (room.record.wpsMessageRuns ?? []).filter(run => run.expiresAt > now);
        if (wpsMessageRuns.length >= SMART_BUTTON_MESSAGE_RUN_LIMIT) {
          throw new RequestError(429, 'RATE_LIMITED', '消息请求较多，请稍后再试');
        }
        wpsMessageRuns.push({ digest, expiresAt:now + SMART_BUTTON_MESSAGE_RUN_TTL });
        await saveWpsCardRecord(room, { ...room.record, wpsMessageRuns }, 'WPS 消息流程回执未确认保存');
      }).finally(() => { room.queued--; });
      room.queue = claim.catch(() => {});
      await claim;
    } else {
      await room.queue;
    }
    return smartButtonMessages.executeStep(projectId, wpsIdentity, input, getLiveRoom, step);
  }

  async function readDelayedButtonWpsSources(session, sources, signal) {
    if (!wps.cloudRelationsAvailable) throw new RequestError(503, 'BUTTON_WPS_SOURCE_UNAVAILABLE', '服务器暂时无法读取 WPS 关联来源');
    const authorizeRequired = () => new RequestError(401, 'BUTTON_WPS_SOURCE_AUTHORIZE', '请用触发按钮的 WPS 账号授权读取关联来源');
    const identity = session.wpsSessionId;
    const grant = identity && wps.cloudRelationGrant(identity);
    function assertAccess() {
      if (signal.aborted) throw new RequestError(409, 'BUTTON_WPS_READ_CANCELLED', 'WPS 关联来源读取已取消');
      requireEditor(sessionFor(session.token, session.projectId, session.clientId));
      if (!grant || wps.cloudRelationGrant(identity) !== grant) throw authorizeRequired();
    }
    const files = new Map();
    for (const [sourceId, { reference, tables }] of sources) {
      assertAccess();
      rate(`button-wps-source:${session.clientId}`, 120);
      let document;
      try { ({ document } = await wpsCloudDbsheet.read({ ...reference, accessToken:grant.accessToken, signal })); }
      catch (error) {
        assertAccess();
        if (error.code === 'WPS_CLOUD_REAUTHORIZE') {
          wps.clearCloudRelationGrant(identity, grant);
          throw authorizeRequired();
        }
        if ([403, 404].includes(error.status)) throw new RequestError(403, 'BUTTON_WPS_SOURCE_FORBIDDEN', '当前 WPS 账号无权读取此关联来源');
        throw new RequestError(503, 'BUTTON_WPS_SOURCE_UNAVAILABLE', '暂时无法读取 WPS 关联来源');
      }
      assertAccess();
      for (const [id, { fields, views }] of tables) {
        const table = document?.tables?.find(table => table.id === id);
        if (!table || [...fields].some(id => !table.fields.some(field => field.id === id))
          || [...views].some(id => !supportsSmartAutomaticLinkView(table.views.find(view => view.id === id)))) {
          throw new RequestError(409, 'BUTTON_WPS_SOURCE_CHANGED', 'WPS 关联来源或字段已改变，请检查按钮设置');
        }
      }
      files.set(sourceId, document);
    }
    return { files, assertAccess };
  }

  async function smartButtonDelayRoute(request, response, projectId, requestId) {
    if (request.method !== (requestId ? 'GET' : 'POST')) throw new RequestError(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
    const session = bearerSession(request, projectId);
    requireEditor(session);
    if (requestId) {
      rate(`smart-button-delay-status:${session.clientId}`, 240);
      return json(response, 200, smartButtonDelays.status(session, requestId));
    }
    rate(`smart-button-delay-start:${session.clientId}`, 30);
    const input = await bodyJSON(request, 4096);
    sessionFor(session.token, projectId, session.clientId);
    return json(response, 202, await smartButtonDelays.start(session, input));
  }

  function attachCommittedNotifications(room, previous, next, now = notificationTime(), origin) {
    const notifications = commitSmartNotifications(previous, next, now, room.automationSince ?? automationStartedAt);
    if (notifications) next.smartNotifications = wpsNotificationDelivery.stage(previous, next, notifications);
    else delete next.smartNotifications;
    if (next.pluginRules) next.pluginRules = stageRuleEvents(previous,next,{now,origin,resolve:resolvePluginRule});
  }

  async function saveWpsCardRecord(room, next, errorMessage = 'WPS 互动卡片操作未确认保存') {
    if (room.storageError) throw new RequestError(503, 'STORAGE_ERROR', '项目存储尚未确认安全，请检查磁盘并重启服务');
    const previous = room.record;
    try { await storage.save(next, previous, { backup:false }); }
    catch (error) {
      if (error.committed) { room.record = next; room.storageError = true; }
      throw new RequestError(503, 'STORAGE_ERROR', errorMessage);
    }
    room.record = next;
  }

  async function commitWpsCardAction(room, project, wpsCardReceipts, id, index, assertTime) {
    const previous = room.record;
    const clientId = 'wps_card', opId = `wps_card_${id}_${index}`;
    const next = commits.prepare(room,project,{now:Date.now(),effectTime:notificationTime(),clientId,requestId:opId,
      recordChanges:()=>({wpsCardReceipts})});
    const saving=commits.save(room,previous,next,{beforeCommit:assertTime});
    activity?.track(saving,'WPS 互动卡片',next.project,null,null,'system',next.project.revision);
    await saving;
    publishCommitted(room, previous, opId, clientId);
  }

  async function saveNotificationState(room, smartNotifications, request) {
    const previous = room.record, next = { ...previous, smartNotifications };
    try {
      const saving=storage.save(next, previous, { backup:false });
      activity?.track(saving,'更新通知',next.project,request);
      await saving;
    }
    catch (error) {
      if (error.committed) { room.record = next; room.storageError = true; }
      throw new RequestError(503, 'STORAGE_ERROR', '智能表格通知未确认保存，请稍后重试');
    }
    room.record = next;
    publishChangedNotificationInboxes(room, previous.smartNotifications, next.smartNotifications);
  }

  function wpsSourceInputDigest(inputs) {
    return createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
  }

  function updateSavedWpsSourceWatches(project) {
    let savedKeys, reschedule = false;
    for (const [key, watch] of wpsSourceWatches) {
      if (watch.projectId !== project.id) continue;
      const inputs = smartAutomationWpsSourceInputs(project, watch.sources.map(source => source.id));
      const observed = wpsSourceObservations.get(key);
      if (observed) {
        const inputDigest = wpsSourceInputDigest(inputs);
        // Reject reads already in flight, including when a task is changed and restored between polls.
        if (observed.inputDigest !== inputDigest) {
          wpsSourceObservations.set(key, { readOrder:++wpsSourceReadOrder, grant:observed.grant, inputDigest });
        }
      }
      const paused = !inputs.length;
      if (paused) {
        savedKeys ??= new Set(smartAutomationWpsSourceGroups(project, undefined, { includePaused:true })
          .map(group => wpsSourceWatchKey(project.id, group)));
        if (!savedKeys.has(key)) {
          forgetWpsSourceWatch(key, watch);
          reschedule = true;
          continue;
        }
      }
      if (watch.paused !== paused) {
        // Keep the previous deadline so an overdue source is eligible as soon as the task resumes.
        watch.paused = paused;
        reschedule = true;
      }
    }
    if (reschedule) scheduleWpsSourceWatchTick();
  }

  async function observeWpsRelationSources(room, { key, grant, readOrder, sources, startRevision, recheck }) {
    const work = enqueue(room, async () => {
      recheck();
      const previous = wpsSourceObservations.get(key);
      if (previous?.readOrder >= readOrder) return false;
      const record = room.record;
      const revision = record.project.revision, accessRevision = record.accessRevision ?? 0;
      if (!previous?.snapshot && revision !== startRevision) return false;
      const inputDigest = previous?.revision === revision ? previous.inputDigest
        : wpsSourceInputDigest(smartAutomationWpsSourceInputs(record.project, sources.map(source => source.id)));
      const sameScope = previous?.grant.deref() === grant && previous.inputDigest === inputDigest && previous.accessRevision === accessRevision;
      const { state, snapshot, weight } = observeSmartWpsSources(record, sources, sameScope ? previous.snapshot : undefined, notificationTime(),
        room.automationSince ?? automationStartedAt, readOrder);
      if (state) {
        if (room.storageError) throw new RequestError(503, 'STORAGE_ERROR', '项目存储尚未确认安全，请检查磁盘并重启服务');
        const notifications = wpsNotificationDelivery.stage(record, record, state);
        await saveNotificationState(room, notifications);
        if (notifications.wpsDeliveries?.length) scheduleWpsDeliveryTick();
      }
      // Advance only after the inbox write succeeds so retries can compare against the same observation.
      if (!(wpsSourceObservations.get(key)?.readOrder >= readOrder)) {
        wpsSourceObservations.set(key, { readOrder, grant:new WeakRef(grant), revision, accessRevision, inputDigest, snapshot },
          weight + inputDigest.length);
        return true;
      }
      return false;
    }, () => new RequestError(429, 'RATE_LIMITED', '项目有较多待保存操作，请稍后重试'));
    return work;
  }

  function forgetWpsSourceWatch(key, watch) {
    if (wpsSourceWatches.get(key) !== watch) return;
    wpsSourceWatches.delete(key);
    watch.controller.abort();
    if (!wpsSourceWatches.size) clearTimeout(wpsSourceWatchTimer);
  }

  function enrollWpsSourceWatch(key, { projectId, identitySessionId, sources, grant, readOrder, baselineReady = sources.length === 1 }) {
    if (wpsSourceObservations.get(key)?.readOrder > readOrder) return;
    const old = wpsSourceWatches.get(key);
    const sameGrant = old?.grant.deref() === grant;
    if (old && !sameGrant) forgetWpsSourceWatch(key, old);
    const watch = sameGrant ? old : {
      projectId, identitySessionId, sources, paused:false,
      grant:new WeakRef(grant), controller:new AbortController(), readOrder:0,
    };
    // A new group needs a complete baseline. Later foreground refreshes share its polling interval.
    if (baselineReady) watch.nextAt = notificationTime() + wpsSourceWatchInterval;
    else if (!sameGrant) watch.nextAt = notificationTime();
    watch.readOrder = Math.max(watch.readOrder, readOrder);
    wpsSourceWatches.delete(key);
    wpsSourceWatches.set(key, watch);
    if (wpsSourceWatches.size > wpsSourceWatchLimit) {
      const [firstKey, firstWatch] = wpsSourceWatches.entries().next().value;
      forgetWpsSourceWatch(firstKey, firstWatch);
    }
    scheduleWpsSourceWatchTick();
  }

  function enrollSavedWpsSourceWatches(room, principal, previousProject) {
    const { project, wpsAccess, accessMode } = room.record;
    if (closing || !automationTickMs || room.storageError || accessMode !== 'wps'
        || !principal || !wpsOwner(wpsAccess, principal.identity)) return false;
    const grant = wps.cloudRelationGrant(principal.id);
    if (!grant) return false;
    const groups = smartAutomationWpsSourceGroups(project);
    if (!groups.length) return false;
    const before = previousProject && new Set(smartAutomationWpsSourceGroups(previousProject)
      .map(sources => wpsSourceWatchKey(project.id, sources)));
    let scheduled = false;
    for (const sources of groups) {
      const key = wpsSourceWatchKey(project.id, sources);
      if (before?.has(key) || wpsSourceWatches.get(key)?.grant.deref() === grant) continue;
      // The first background read rechecks source access and establishes a fresh baseline.
      enrollWpsSourceWatch(key, { projectId:project.id, identitySessionId:principal.id, sources, grant,
        readOrder:++wpsSourceReadOrder, baselineReady:false });
      scheduled = true;
    }
    return scheduled;
  }

  function restoreWpsSourceWatches(principal) {
    const seen = new Set();
    let scheduled = false;
    for (const session of sessions.values()) {
      if (session.wpsSessionId !== principal.id || session.expiresAt <= Date.now() || seen.has(session.projectId)) continue;
      const room = rooms.get(session.projectId);
      if (!room || (room.record.accessRevision ?? 0) !== session.accessRevision) continue;
      seen.add(session.projectId);
      if (enrollSavedWpsSourceWatches(room, principal)) scheduled = true;
    }
    if (scheduled) tickWpsSourceWatches();
  }

  function resetWpsSourceObservation(key, grant, readOrder) {
    const previous = wpsSourceObservations.get(key);
    if (previous?.readOrder >= readOrder) return;
    if (!previous || previous.grant.deref() === grant) {
      wpsSourceObservations.set(key, { readOrder, grant:new WeakRef(grant) });
    }
    const watch = wpsSourceWatches.get(key);
    if (watch?.grant.deref() === grant && watch.readOrder <= readOrder) forgetWpsSourceWatch(key, watch);
  }

  function readWatchedWpsSource(key, watch, now) {
    const room = rooms.get(watch.projectId);
    const identity = wps.get(watch.identitySessionId)?.identity;
    const grant = watch.grant.deref();
    const start = room?.record;
    const sourceId = watch.sources[0].id;
    const matchesGroup = group => wpsSourceWatchKey(watch.projectId, group) === key;
    let checkedProject, configured;
    const groupIsConfigured = project => {
      if (checkedProject !== project) {
        checkedProject = project;
        configured = smartAutomationWpsSourceGroups(project, sourceId).some(matchesGroup);
      }
      return configured;
    };
    const authorized = () => !closing && rooms.get(watch.projectId) === room && wpsSourceWatches.get(key) === watch
      && room?.record.accessMode === 'wps' && !room.storageError && wpsOwner(room.record.wpsAccess, identity)
      && grant && wps.cloudRelationGrant(watch.identitySessionId) === grant;
    const eligible = () => authorized() && groupIsConfigured(room.record.project);
    function suspendOrForget() {
      if (!authorized() || !smartAutomationWpsSourceGroups(room.record.project, sourceId, { includePaused:true }).some(matchesGroup)) {
        forgetWpsSourceWatch(key, watch);
      } else watch.paused = true;
    }
    if (!eligible()) {
      suspendOrForget();
      return;
    }
    watch.nextAt = now + wpsSourceWatchInterval;
    return readSourceBatch();

    async function readSourceBatch() {
      const readOrder = ++wpsSourceReadOrder;
      watch.readOrder = readOrder;
      const signal = AbortSignal.any([stopWpsCloudFiles.signal, watch.controller.signal]);
      const recheck = () => {
        signal.throwIfAborted();
        if (!eligible()) throw new Error('WPS 关联来源的后台读取授权已改变');
        if (room.record.accessRevision !== start.accessRevision
          || watch.sources.length > 1 && room.record.project.revision !== start.project.revision) throw new Error('WPS 关联来源读取期间工程已更新');
      };
      try {
        const sources = [];
        for (const source of watch.sources) {
          recheck();
          const { document } = await wpsCloudDbsheet.read({ ...source.wpsSource, accessToken:grant.accessToken, signal });
          sources.push({ id:source.id, document });
        }
        recheck();
        await observeWpsRelationSources(room, { key, grant, readOrder, sources, startRevision:start.project.revision, recheck });
      } catch (error) {
        if ([401, 403, 404].includes(error.status)) resetWpsSourceObservation(key, grant, readOrder);
        if (error.code === 'WPS_CLOUD_REAUTHORIZE') wps.clearCloudRelationGrant(watch.identitySessionId, grant);
        if (!eligible()) suspendOrForget();
      }
    }
  }

  function tickWpsSourceWatches() {
    if (closing || runningWpsSourceReads.size >= wpsSourceReadConcurrency || !wpsSourceWatches.size) return;
    const now = notificationTime();
    for (const [key, watch] of [...wpsSourceWatches]) {
      if (watch.paused || watch.nextAt > now || runningWpsSourceReads.has(key)) continue;
      // Move a scheduled source to the end so every active source gets a turn.
      wpsSourceWatches.delete(key);
      wpsSourceWatches.set(key, watch);
      const read = readWatchedWpsSource(key, watch, now);
      if (!read) continue;
      const work = read.catch(() => {}).then(() => runningWpsSourceReads.delete(key));
      runningWpsSourceReads.set(key, work);
      void work.then(tickWpsSourceWatches).catch(() => {});
      if (runningWpsSourceReads.size >= wpsSourceReadConcurrency) break;
    }
    scheduleWpsSourceWatchTick();
  }

  function scheduleWpsSourceWatchTick() {
    clearTimeout(wpsSourceWatchTimer);
    if (closing || !automationTickMs || runningWpsSourceReads.size >= wpsSourceReadConcurrency) return;
    let next = Infinity;
    for (const [key, watch] of wpsSourceWatches) {
      if (!watch.paused && !runningWpsSourceReads.has(key)) next = Math.min(next, watch.nextAt);
    }
    if (!Number.isFinite(next)) return;
    // An independently registered source can become due between periodic inbox ticks.
    const wait = Math.max(1, Math.min(2 ** 31 - 1, next - notificationTime()));
    wpsSourceWatchTimer = setTimeout(tickWpsSourceWatches, wait);
    wpsSourceWatchTimer.unref();
  }

  function scheduleContactReminderTick() {
    clearTimeout(contactReminderTimer);
    if (closing || !automationTickMs) return;
    let next = Infinity;
    for (const room of rooms.values()) {
      if (room.storageError) continue;
      for (const batch of room.record.smartNotifications?.pendingContacts ?? []) next = Math.min(next, batch.cancelUntil);
    }
    if (!Number.isFinite(next)) return;
    const wait = Math.max(250, Math.min(2 ** 31 - 1, next - notificationTime()));
    contactReminderTimer = setTimeout(() => { void tickSmartNotifications().catch(() => {}); }, wait);
    contactReminderTimer.unref();
  }

  function scheduleWpsDeliveryTick() {
    if (closing || !automationTickMs || pendingWpsDeliveryTick) return;
    // A source observation can finish after the periodic notification pass inspected its project.
    pendingWpsDeliveryTick = Promise.resolve(runningNotificationTick).catch(() => {}).then(() => {
      pendingWpsDeliveryTick = undefined;
      return tickSmartNotifications();
    }).catch(() => {});
  }

  function tickSmartNotifications() {
    if (closing) return Promise.resolve();
    if (runningNotificationTick) return runningNotificationTick;
    const tick = async () => {
      const now = notificationTime();
      for (const [id, room] of [...rooms]) {
        if (closing) break;
        if (room.storageError || room.queued >= 64
            || !needsSmartNotificationTick(room.record) && !room.record.smartNotifications?.wpsDeliveries?.length) continue;
        room.queued++;
        const work = room.queue.then(async () => {
          if (closing || rooms.get(id) !== room || room.storageError) return;
          const previous = room.record;
          const due = dueSmartNotifications(previous, now, room.automationSince ?? automationStartedAt);
          const queued = due ? wpsNotificationDelivery.stage(previous, previous, due) : previous.smartNotifications;
          const claimed = wpsNotificationDelivery.claim(queued);
          if (claimed) await saveNotificationState(room, claimed.state);
          else if (due) await saveNotificationState(room, queued);
          return claimed?.attempts;
        });
        room.queue = work.catch(() => {}).finally(() => { room.queued--; });
        const attempts = await work.catch(() => undefined);
        if (!attempts?.length || closing) continue;
        const latest = () => rooms.get(id) === room && !room.storageError ? room.record : undefined;
        await Promise.allSettled(attempts.map(attempt => wpsNotificationDelivery.deliver(attempt, latest)));
      }
    };
    runningNotificationTick = tick().finally(() => {
      runningNotificationTick = undefined;
      scheduleContactReminderTick();
    });
    return runningNotificationTick;
  }

  function notificationRecipient(session) {
    return session.authProvider === 'wps' ? smartAutomationContactId(session.wpsIdentity) : SMART_AUTOMATION_PROJECT_INBOX;
  }

  function requireWpsNotificationIdentity(session) {
    if (session.authProvider !== 'wps' || !session.wpsIdentity) {
      throw new RequestError(403, 'WPS_NOTIFICATIONS_REQUIRED', '智能表格通知仅对已验证的 WPS 项目账号开放');
    }
  }

  function notificationContacts(record, participantProjectId) {
    const recipients = smartNotificationRecipients(record);
    const accountKey = ({ companyId, userId }) => JSON.stringify([companyId, userId]);
    const byAccount = new Map(recipients.map(({ id, identity }) => [accountKey(identity), id]));
    const profiles = new Map();
    const now = Date.now();
    for (const session of sessions.values()) {
      const identity = session.wpsIdentity;
      if (session.authProvider !== 'wps' || identity?.appId !== record.wpsAccess.appId || session.expiresAt <= now) continue;
      if (participantProjectId && (session.projectId !== participantProjectId || session.accessRevision !== (record.accessRevision ?? 0))) continue;
      const id = byAccount.get(accountKey(identity));
      if (id && wps.get(session.wpsSessionId)) {
        profiles.set(id, {
          ...(identity.name && identity.name !== identity.userId ? { name:identity.name.slice(0, 128) } : {}),
          ...(identity.avatarUrl ? { avatarUrl:identity.avatarUrl } : {}),
        });
      }
    }
    const participantNames = participantProjectId ? record.wpsParticipantNames ?? {} : undefined;
    const visible = participantProjectId ? recipients.filter(({ id }) => profiles.has(id) || Object.hasOwn(participantNames, id)) : recipients;
    return visible.map(({ id, identity }) => ({
      id, name:identity.userId.length > 4 ? `WPS 账号尾号 ${identity.userId.slice(-4)}` : `WPS 成员标识尾号 ${id.slice(-4)}`,
      ...(participantNames?.[id] ? {name:participantNames[id]} : {}),
      ...profiles.get(id),
    }));
  }

  async function smartNotificationRoute(request, response, projectId, action, participantsOnly) {
    const session = bearerSession(request, projectId), recipientId = notificationRecipient(session), room = getRoom(projectId);
    function visibleInbox(){
      const state=room.record.smartNotifications;
      const view=scopedProject(session,room.record.project);
      if(!state||view===room.record.project)return smartNotificationInbox(state,recipientId);
      return smartNotificationInbox({...state,notices:state.notices.filter(item=>resolveSmartAutomationDocument(view,item.sourceId))},recipientId);
    }
    if (action === 'recipients' && request.method === 'GET') {
      requireWpsNotificationIdentity(session);
      requireEditor(session);
      return json(response, 200, { contacts:notificationContacts(room.record, participantsOnly ? projectId : undefined) });
    }
    if (!action && request.method === 'GET') return json(response, 200, visibleInbox());
    if (action === 'cancel-contact' && request.method === 'POST') {
      requireWpsNotificationIdentity(session);
      requireEditor(session);
      const body = await bodyJSON(request);
      if (Object.keys(body).length !== 1 || typeof body.batchId !== 'string' || !CONTACT_REMINDER_ID.test(body.batchId)) {
        throw new RequestError(400, 'INVALID_INPUT', '联系人提醒批次无效');
      }
      rate(`notification-cancel-contact:${session.clientId}`, 60);
      const work = enqueue(room, async () => {
        sessionFor(session.token, projectId, session.clientId);
        const next = cancelContactReminder(room.record.smartNotifications, body.batchId, recipientId, notificationTime());
        if (!next) throw new RequestError(404, 'CONTACT_REMINDER_UNAVAILABLE', '此联系人提醒已发送或无法撤销');
        if (room.storageError) throw new RequestError(503, 'STORAGE_ERROR', '项目存储尚未确认安全，请检查磁盘并重启服务');
        await saveNotificationState(room, next, request);
        sessionFor(session.token, projectId, session.clientId);
        scheduleContactReminderTick();
        return { canceled:true };
      }, () => new RequestError(429, 'RATE_LIMITED', '项目有较多待保存操作，请稍后重试'));
      return json(response, 200, await work);
    }
    if (action !== 'read' || request.method !== 'POST') throw new RequestError(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
    const body = await bodyJSON(request);
    if (Object.keys(body).some(key => key !== 'ids') || !Array.isArray(body.ids) || body.ids.length > SMART_NOTIFICATION_INBOX_LIMIT
      || body.ids.some(id => typeof id !== 'string' || !SMART_NOTIFICATION_ID.test(id))) {
      throw new RequestError(400, 'INVALID_INPUT', '通知标识无效或数量过多');
    }
    const ids = new Set(body.ids);
    rate(`notification-read:${session.clientId}`, 60);
    const work = enqueue(room, async () => {
      sessionFor(session.token, projectId, session.clientId);
      const prior = room.record.smartNotifications;
      const next = markSmartNotificationsRead(prior, recipientId, ids, notificationTime());
      if (next !== prior) {
        if (room.storageError) throw new RequestError(503, 'STORAGE_ERROR', '项目存储尚未确认安全，请检查磁盘并重启服务');
        await saveNotificationState(room, next, request);
      }
      sessionFor(session.token, projectId, session.clientId);
      return visibleInbox();
    }, () => new RequestError(429, 'RATE_LIMITED', '项目有较多待保存操作，请稍后重试'));
    return json(response, 200, await work);
  }

  async function smartButtonMessageRoute(request, response, projectId, query) {
    if (!['GET', 'POST'].includes(request.method)) throw new RequestError(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
    const session = bearerSession(request, projectId);
    const getLiveRoom = () => {
      requireEditor(sessionFor(session.token, projectId, session.clientId));
      return getRoom(projectId);
    };
    getLiveRoom();
    if (query.size) throw new RequestError(400, 'INVALID_INPUT', 'WPS 消息接口不接受网址参数');
    if (request.method === 'GET') {
      const record = getRoom(projectId).record;
      const actor = session.authProvider === 'wps' ? session.wpsIdentity : null;
      const status = smartButtonMessages.capabilities(projectId, actor);
      const allowed = new Set(status.available ? smartNotificationRecipients(record)
        .filter(({ identity }) => identity.appId === actor.appId && identity.companyId === actor.companyId)
        .map(({ id }) => id) : []);
      const members = allowed.size ? notificationContacts(record)
        .filter(({ id }) => allowed.has(id)).map(({ id, name }) => ({ id, name })) : [];
      const editors = status.interactive && new Set(smartNotificationRecipients(record, { editorsOnly:true }).map(({ id }) => id));
      return json(response, 200, { ...status, members, ...(editors ? { interactiveMembers:members.filter(({ id }) => editors.has(id)) } : {}) });
    }
    if (session.authProvider !== 'wps' || !session.wpsIdentity?.companyId || session.wpsIdentity.companyId === '0') {
      throw new RequestError(403, 'WPS_ENTERPRISE_REQUIRED', 'WPS 协作消息需要当前项目的 WPS 企业编辑身份');
    }
    const input = await bodyJSON(request, 32 * 1024);
    getLiveRoom();
    const project=getLiveRoom().record.project;
    const editable=scopedProject(session,project,'editor');
    if(editable!==project&&!resolveSmartAutomationDocument(editable,input.sourceId))
      throw new RequestError(403,'READ_ONLY','此表格没有编辑权限。');
    const result = await smartButtonMessages.execute(projectId, session.wpsIdentity, input, getLiveRoom);
    getLiveRoom();
    return json(response, 200, result);
  }

  async function smartButtonAirScriptRoute(request, response, projectId, query) {
    if (!['GET','POST'].includes(request.method)) throw new RequestError(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
    if (query.size) throw new RequestError(400, 'INVALID_INPUT', '脚本按钮接口不接受网址参数');
    const session = bearerSession(request, projectId);
    const getLiveProject = () => {
      const live = sessionFor(session.token, projectId, session.clientId);
      requireEditor(live);
      const room = getRoom(projectId);
      const companyId = live.wpsIdentity?.companyId;
      if (live.authProvider !== 'wps' || !companyId || companyId === '0' || companyId !== room.record.wpsAccess?.owner.companyId) {
        throw new RequestError(403, 'WPS_ENTERPRISE_REQUIRED', '执行 AirScript 需要工程所属企业的 WPS 编辑身份');
      }
      if (room.storageError) throw new RequestError(503, 'STORAGE_ERROR', '请在工程恢复保存后运行脚本');
      return scopedProject(live,room.record.project,'editor');
    };
    getLiveProject();
    const companyId = session.wpsIdentity.companyId;
    if (request.method === 'GET') return json(response, 200, { scripts:smartButtonAirScripts.list(projectId, companyId) });
    const input = await bodyJSON(request, 256 * 1024);
    const result = await smartButtonAirScripts.execute(projectId, companyId, smartAutomationContactId(session.wpsIdentity), input, getLiveProject);
    getLiveProject();
    return json(response, 200, result);
  }

  async function enterpriseFieldTemplateRoute(request, response, projectId, unshare) {
    const listing = request.method === 'GET' && !unshare;
    if (!listing && request.method !== 'POST') throw new RequestError(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
    const session = bearerSession(request, projectId);
    const authorize = () => requireEditor(sessionFor(session.token, projectId, session.clientId));
    authorize();
    const identity = session.wpsIdentity;
    if (session.authProvider !== 'wps' || !identity?.companyId || identity.companyId === '0') {
      throw new RequestError(403, 'WPS_ENTERPRISE_REQUIRED', '企业字段模板需要当前项目的 WPS 企业编辑身份');
    }
    rate(`enterprise-field-template:${session.clientId}`, 60);
    if (listing) {
      const templates = await enterpriseFieldTemplates.list(identity);
      authorize();
      return json(response, 200, { templates });
    }
    const body = await bodyJSON(request, 64 * 1024);
    const invalid = () => new RequestError(400, 'INVALID_FIELD_TEMPLATE', '模板格式无效或含有当前表格、工程的引用');
    if (Object.keys(body).length !== 1) throw invalid();
    if (unshare) {
      if (typeof body.id !== 'string' || !ENTERPRISE_FIELD_TEMPLATE_ID.test(body.id)) throw invalid();
      await enterpriseFieldTemplates.unshare(identity, body.id, authorize);
      authorize();
      return json(response, 200, { removed:true });
    }
    let field;
    try { field = normalizeEnterpriseFieldTemplate(body.field); }
    catch { throw invalid(); }
    const template = await enterpriseFieldTemplates.share(identity, field, authorize);
    authorize();
    return json(response, 200, { template });
  }

  function requireMemberManager(session,pageId){
    const current=sessionFor(session.token,session.projectId,session.clientId);
    if(pageId&&current.wpsScope&&!current.mcpGrantId){
      const level=permissionFor(current.wpsScope,pageId);
      if(level==='deny'||!getRoom(current.projectId).record.project.pages.some(page=>page.id===pageId))
        throw new RequestError(404,'PAGE_NOT_FOUND','页面不存在或不可见。');
      return level;
    }
    if(current.mcpGrantId||current.authProvider!=='wps'||projectPermission(current)!=='manager')
      throw new RequestError(403,'MANAGER_REQUIRED','只有项目所有者和可管理成员能调整此项目的权限。');
  }
  async function pageVersions(request,response,session,pageId){
    const room=getRoom(session.projectId);
    const check=()=>{
      if(room.record.project.pages.find(page=>page.id===pageId)?.vault)throw new RequestError(409,'PAGE_ARCHIVED','请先取消文档归档');
      if(requireMemberManager(session,pageId)!=='manager')throw new RequestError(403,'MANAGER_REQUIRED','仅页面管理者可查看和回退版本。');
    };
    check();
    const history=(room.record.wpsPageHistory??[]).filter(item=>item.page.id===pageId);
    const revision=room.record.project.revision;
    if(request.method==='GET')return json(response,200,{revision,versions:history.map(({at,actor,revision,page})=>({at,actor,revision,title:page.title}))});
    if(request.method!=='POST')throw new RequestError(405,'METHOD_NOT_ALLOWED','操作不支持。');
    const body=await bodyJSON(request,4096);
    check();
    const item=history.find(entry=>entry.revision===body.version);
    if(!item||body.expectedRevision!==revision)throw new RequestError(409,'STALE_REVISION','版本已变化，请刷新后重新选择。');
    const current=room.record.project.pages.find(page=>page.id===pageId);
    const ops=[{kind:'history:apply',expectedRevision:revision,changes:restoreChanges(item,current)}];
    const result=await mutate(session,{requestId:randomBytes(16).toString('hex'),ops,expectedRevision:revision},{request,compact:true,beforeCommit:check});
    return json(response,200,{revision:result.revision});
  }
  const manageWpsAccess=createWpsAdminAccess({rooms,getRoom,wps,accessDirectory,signal:stopDepartmentReads.signal,
    RequestError,bodyJSON,json,rate,saveAccess,requireMemberManager});

  async function wpsEnterpriseContactsRoute(request, response, projectId, query) {
    if (request.method !== 'GET') throw new RequestError(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
    const session = bearerSession(request, projectId);
    requireEditor(session);
    if (session.authProvider !== 'wps') throw new RequestError(403, 'WPS_LOGIN_REQUIRED', '企业通讯录需要 WPS 项目身份');
    const cursors = query.getAll('cursor'), [cursor] = cursors;
    const cursorInvalid = () => new RequestError(400, 'INVALID_DIRECTORY_CURSOR', '翻页已失效，请重新打开企业通讯录');
    const names = query.getAll('q'), name = names[0] ?? '';
    if (names.length > 1 || name.length > 256 || /[\u0000-\u001f\u007f-\u009f]/u.test(name))
      throw new RequestError(400, 'INVALID_INPUT', '请填写有效的联系人姓名。');
    const search = contactSearchKey(name);
    if (query.size !== cursors.length + names.length || cursors.length > 1 || cursor !== undefined && !/^d_[a-f0-9]{32}$/u.test(cursor)) throw cursorInvalid();
    const paging = cursor && enterpriseContactCursors.get(cursor);
    if (cursor && (!paging || paging.token !== session.token || paging.projectId !== projectId
      || paging.search !== search || paging.expiresAt <= Date.now())) throw cursorInvalid();
    if (!wpsEnterpriseContacts || typeof wpsDepartmentDirectory?.listContacts !== 'function') return json(response, 200, { available:false, contacts:[] });
    rate(`enterprise-contact-read:${session.clientId}`, 60);
    const disconnected = new AbortController();
    const cancel = () => disconnected.abort();
    response.once('close', cancel);
    if (response.destroyed) cancel();
    const signal = AbortSignal.any([stopDepartmentReads.signal, disconnected.signal]);
    let upstream = paging?.upstream;
    const contactsById = new Map(), seen = new Set(), batch = {};
    // Search in bounded batches. Empty batches with a continuation are not
    // final results. Never send unfiltered directory pages to a search client.
    const deadline = Date.now() + 3500;
    try {
      do {
        signal.throwIfAborted();
        seen.add(upstream);
        const result = await wpsDepartmentDirectory.listContacts({ identity:session.wpsIdentity, cursor:upstream, signal }, batch);
        signal.throwIfAborted();
        requireEditor(sessionFor(session.token, projectId, session.clientId));
        upstream = result?.nextCursor;
        if (!Array.isArray(result?.contacts) || result.contacts.length > 50
          || upstream !== undefined && (typeof upstream !== 'string' || !/^[\x21-\x7e]{1,256}$/u.test(upstream) || seen.has(upstream)))
          throw new RequestError(503, 'WPS_DIRECTORY_UNAVAILABLE', '企业通讯录返回的数据无效，请重试');
        for (const contact of result.contacts) {
          if (!/^wps:[a-f0-9]{64}$/u.test(contact?.id ?? '') || typeof contact.name !== 'string' || !contact.name.trim()
            || contact.name.length > 128 || /[\u0000-\u001f\u007f-\u009f]/u.test(contact.name)) continue;
          if (contactsById.has(contact.id) || search && !contactSearchKey(contact.name).includes(search)) continue;
          const avatarUrl = normalizeWpsAvatarUrl(contact.avatarUrl);
          contactsById.set(contact.id, { id:contact.id, name:contact.name, ...(avatarUrl ? { avatarUrl } : {}) });
        }
      } while (search && !contactsById.size && upstream && seen.size < 16 && Date.now() < deadline);
    } catch (error) {
      if (error instanceof RequestError) throw error;
      if (error.code === 'WPS_DIRECTORY_FORBIDDEN') throw new RequestError(403, error.code, '当前账号不在已授权企业的通讯录范围内');
      if (error.code === 'WPS_DIRECTORY_CURSOR_INVALID') throw cursorInvalid();
      throw new RequestError(503, 'WPS_DIRECTORY_UNAVAILABLE', '无法读取企业通讯录，请检查企业应用授权');
    } finally {
      response.off('close', cancel);
    }
    const contacts = [...contactsById.values()];
    if (upstream === undefined) return json(response, 200, { available:true, contacts });
    const nextCursor = `d_${randomBytes(16).toString('hex')}`;
    enterpriseContactCursors.set(nextCursor, { token:session.token, projectId, search, upstream, expiresAt:Date.now() + 10 * 60 * 1000 });
    return json(response, 200, { available:true, contacts, nextCursor });
  }

  async function wpsPartnerContactsRoute(request, response, projectId, query) {
    if (request.method !== 'GET') throw new RequestError(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
    const session = bearerSession(request, projectId);
    requireEditor(session);
    if (session.authProvider !== 'wps') throw new RequestError(403, 'WPS_LOGIN_REQUIRED', '关联组织通讯录需要 WPS 项目身份');
    const invalid = () => new RequestError(400, 'INVALID_DIRECTORY_CURSOR', '通讯录位置已失效，请重新打开关联组织通讯录');
    const kind = query.get('kind'), parentId = query.get('parent'), cursor = query.get('cursor');
    const methods = { partners:'listPartners', departments:'listPartnerDepartments', contacts:'listPartnerContacts' };
    if (!Object.hasOwn(methods, kind) || [...query.keys()].some(key => !['kind', 'parent', 'cursor'].includes(key) || query.getAll(key).length !== 1)
      || (kind === 'partners' ? parentId !== null : !/^p_[a-f0-9]{32}$/u.test(parentId ?? ''))
      || cursor !== null && !/^d_[a-f0-9]{32}$/u.test(cursor)) throw invalid();
    function readHandle(id) {
      const handle = partnerDirectoryHandles.get(id);
      if (handle?.token !== session.token || handle.projectId !== projectId || handle.expiresAt <= Date.now()) throw invalid();
      return handle;
    }
    function saveHandle(prefix, values) {
      const id = `${prefix}_${randomBytes(16).toString('hex')}`;
      partnerDirectoryHandles.set(id, { ...values, token:session.token, projectId, expiresAt:Date.now() + 10 * 60 * 1000 });
      return id;
    }
    const parent = parentId && readHandle(parentId), paging = cursor && readHandle(cursor);
    if (paging && (paging.kind !== kind || paging.parentId !== parentId)) throw invalid();
    if (!wpsPartnerContacts || Object.values(methods).some(method => typeof wpsDepartmentDirectory?.[method] !== 'function')) {
      return json(response, 200, { available:false, items:[] });
    }
    rate(`enterprise-contact-read:${session.clientId}`, 60);
    const disconnected = new AbortController(), cancel = () => disconnected.abort();
    response.once('close', cancel);
    if (response.destroyed) cancel();
    const signal = AbortSignal.any([stopDepartmentReads.signal, disconnected.signal]);
    const unavailable = () => new RequestError(503, 'WPS_DIRECTORY_UNAVAILABLE', '无法读取关联组织通讯录，请检查企业应用授权');
    let result;
    try {
      signal.throwIfAborted();
      result = await wpsDepartmentDirectory[methods[kind]]({
        identity:session.wpsIdentity, cursor:paging?.upstream, signal,
        ...(parent ? { partnerId:parent.partnerId, departmentId:parent.departmentId } : {}),
      });
      signal.throwIfAborted();
    } catch (error) {
      if (error.code === 'WPS_DIRECTORY_FORBIDDEN') throw new RequestError(403, error.code, '当前账号无权读取此关联组织通讯录');
      if (error.code === 'WPS_DIRECTORY_CURSOR_INVALID') throw invalid();
      throw unavailable();
    } finally {
      response.off('close', cancel);
    }
    requireEditor(sessionFor(session.token, projectId, session.clientId));
    const rows = result?.[kind], upstream = result?.nextCursor;
    if (!Array.isArray(rows) || rows.length > 50
      || upstream !== undefined && (typeof upstream !== 'string' || !/^[\x21-\x7e]{1,256}$/u.test(upstream) || upstream === paging?.upstream)) throw unavailable();
    const items = [], seen = new Set();
    for (const item of rows) {
      const { id, name } = item ?? {};
      const idPattern = kind === 'contacts' ? /^wps-partner:[a-f0-9]{64}$/u : /^[A-Za-z0-9_-]{1,128}$/u;
      if (typeof id !== 'string' || id === '0' || !idPattern.test(id) || seen.has(id)
        || typeof name !== 'string' || !name.trim() || name.length > 128 || /[\u0000-\u001f\u007f-\u009f]/u.test(name)) continue;
      seen.add(id);
      const itemId = kind === 'contacts' ? id : saveHandle('p', kind === 'partners'
        ? { partnerId:id, departmentId:'0' } : { partnerId:parent.partnerId, departmentId:id });
      items.push({ id:itemId, name });
    }
    const nextCursor = upstream === undefined ? undefined : saveHandle('d', { kind, parentId, upstream });
    return json(response, 200, { available:true, items, nextCursor });
  }

  async function smartDepartmentRoute(request, response, projectId, query) {
    if (request.method !== 'GET') throw new RequestError(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
    const session = bearerSession(request, projectId);
    requireEditor(session);
    if (session.authProvider !== 'wps') throw new RequestError(403, 'WPS_LOGIN_REQUIRED', '部门目录需要 WPS 项目身份');
    const ids = query.getAll('contactId');
    if (ids.length > 1 || ids.some(id => !/^wps:[a-f0-9]{64}$/.test(id)) || [...query.keys()].some(name => name !== 'contactId')) {
      throw new RequestError(400, 'INVALID_INPUT', '联系人标识无效');
    }
    const record = getRoom(projectId).record;
    const [contactId] = ids;
    const contactIdentity = contactId && smartNotificationRecipients(record).find(entry => entry.id === contactId)?.identity;
    if (contactId && (!contactIdentity || contactIdentity.companyId !== session.wpsIdentity.companyId)) {
      throw new RequestError(403, 'WPS_DIRECTORY_FORBIDDEN', '此联系人没有可用的 WPS 部门授权');
    }
    if (!wpsDepartmentDirectory) return json(response, 200, { available: false, departments: [] });
    rate(`department-read:${session.clientId}`, 90);
    const disconnected = new AbortController();
    const cancel = () => disconnected.abort();
    response.once('close', cancel);
    if (response.destroyed) cancel();
    const signal = AbortSignal.any([stopDepartmentReads.signal, disconnected.signal]);
    let result;
    try {
      signal.throwIfAborted();
      result = await wpsDepartmentDirectory.listDepartments({ identity: session.wpsIdentity, contactIdentity, signal });
      signal.throwIfAborted();
      result = { available: result.available === true,
        departments: normalizeSmartDepartments(result.departments, { multiple: true, limit: 1000 }) ?? [] };
    } catch (error) {
      if (error.code === 'WPS_DIRECTORY_FORBIDDEN') throw new RequestError(403, 'WPS_DIRECTORY_FORBIDDEN', '此账号没有可用的 WPS 部门授权');
      throw new RequestError(503, 'WPS_DIRECTORY_UNAVAILABLE', 'WPS 部门目录未连接，请检查企业应用授权');
    } finally {
      response.off('close', cancel);
    }
    requireEditor(sessionFor(session.token, projectId, session.clientId));
    return json(response, 200, result);
  }

  async function smartPersonInfoRoute(request, response, projectId, query) {
    if (request.method !== 'POST') throw new RequestError(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
    const session = bearerSession(request, projectId);
    if (session.authProvider !== 'wps') throw new RequestError(403, 'WPS_LOGIN_REQUIRED', '人员信息需要 WPS 项目身份');
    if (query.size) throw new RequestError(400, 'INVALID_INPUT', '人员信息查询只接受 JSON 请求参数');
    const requests = personInfoRequests(await bodyJSON(request, PERSON_INFO_BODY_LIMIT));
    rate(`person-info:${session.clientId}`, 60);
    const authorize = () => {
      const current = sessionFor(session.token, projectId, session.clientId);
      const record = getRoom(projectId).record;
      const members = new Map(smartNotificationRecipients(record).filter(({ identity }) =>
        identity.companyId === current.wpsIdentity.companyId && identity.appId === current.wpsIdentity.appId)
        .map(({ id, identity }) => [id, identity]));
      assertPersonInfoConfigured(record.project, requests);
      return requests.filter(({ contactId }) => members.has(contactId))
        .map(({ contactId, parts }) => ({ id: contactId, contactIdentity: members.get(contactId), parts }));
    };
    const identities = authorize();
    if (!identities.length) return json(response, 200, { people: [] });
    const unavailable = () => new RequestError(503, 'WPS_DIRECTORY_UNAVAILABLE', 'WPS 人员目录未连接，请检查企业应用授权');
    if (typeof wpsDepartmentDirectory?.readPersonInfo !== 'function') throw unavailable();
    const disconnected = new AbortController();
    const cancel = () => disconnected.abort();
    response.once('close', cancel);
    if (response.destroyed) cancel();
    const signal = AbortSignal.any([stopDepartmentReads.signal, disconnected.signal]);
    let result;
    try {
      signal.throwIfAborted();
      result = await wpsDepartmentDirectory.readPersonInfo({ identity: session.wpsIdentity, requests: identities, signal });
      signal.throwIfAborted();
      if (!Array.isArray(result?.people) || result.people.length > identities.length) throw unavailable();
    } catch (error) {
      if (error.code === 'WPS_DIRECTORY_FORBIDDEN') throw new RequestError(403, 'WPS_DIRECTORY_FORBIDDEN', '此账号没有可用的 WPS 人员信息授权');
      throw unavailable();
    } finally {
      response.off('close', cancel);
    }
    const queried = new Set(identities.map(({ id }) => id));
    const allowed = new Map(authorize().filter(({ id }) => queried.has(id)).map(({ id, parts }) => [id, parts]));
    const people = [];
    for (const person of result.people) {
      const parts = allowed.get(person?.id);
      if (!parts) continue;
      allowed.delete(person.id);
      const values = {};
      for (const part of parts) {
        const value = person.values?.[part];
        if (typeof value === 'string' && value.trim() && value.length <= PERSON_INFO_LENGTHS[part] && !/[\u0000-\u001f\u007f-\u009f]/.test(value)) values[part] = value;
      }
      people.push({ id: person.id, values });
    }
    return json(response, 200, { people });
  }

  async function wpsCloudFileRoute(request, response, projectId, action, query, relation = false) {
    const wiki = relation && action?.startsWith('wiki');
    const wikiSelection = action === 'wiki/select';
    const isStatus = action === 'status' || action === 'wiki/status';
    const selection = action === 'select' || action === 'read' || wikiSelection, download = action === 'download';
    if (request.method !== (selection || download ? 'POST' : 'GET')) {
      throw new RequestError(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
    }
    const authorize = () => {
      const session = bearerSession(request, projectId);
      if(download&&session.wpsScope&&!atLeast(session.wpsScope.base,'downloader')&&!Object.values(session.wpsScope.pages).some(level=>atLeast(level,'downloader')))requireDownload(session);
      if (!isStatus && !download && !(relation && action === 'read')) requireEditor(session);
      if (session.authProvider !== 'wps' || wps.current(request, false)?.id !== session.wpsSessionId) {
        throw new RequestError(401, 'WPS_LOGIN_REQUIRED', '请使用进入此项目的 WPS 账号授权云文件。');
      }
      return session;
    };
    const session = authorize();
    const available = wiki ? !!wps.cloudWikiAvailable : relation ? wps.cloudRelationsAvailable : wps.cloudFilesAvailable;
    const readGrant = wiki ? wps.cloudWikiGrant : relation ? wps.cloudRelationGrant : wps.cloudFileGrant;
    const clearGrant = wiki ? wps.clearCloudWikiGrant : relation ? wps.clearCloudRelationGrant : wps.clearCloudFileGrant;
    const grant = available ? readGrant(session.wpsSessionId) : null;
    if (isStatus) {
      if (query.size) throw new RequestError(400, 'INVALID_INPUT', '授权状态不接受查询参数');
      return json(response, 200, { available, authorized: !!grant });
    }
    if (!available) throw new RequestError(503, 'WPS_CLOUD_UNAVAILABLE', relation ? '服务器尚未配置 WPS 关联来源。' : '服务器尚未配置 WPS 云文件。');
    const wikiReauthorize = () => new RequestError(401, 'WPS_WIKI_REAUTHORIZE', '请先授权 WPS 知识库，或在授权过期后重新授权。');
    const reauthorize = () => new RequestError(401, 'WPS_CLOUD_REAUTHORIZE', '请先授权 WPS 云文件，或在授权过期后重新授权。');
    if (!grant) throw wiki ? wikiReauthorize() : reauthorize();
    const fileGrant = wikiSelection ? wps.cloudRelationGrant(session.wpsSessionId) : null;
    if (wikiSelection && !fileGrant) throw reauthorize();

    const invalid = () => new RequestError(400, 'INVALID_INPUT', '云文件选择或查询参数无效');
    const wikiId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,1024}$/u.test(value) && value !== '0';
    let providerOptions, manualRefresh = false;
    if (wikiSelection) {
      if (query.size) throw invalid();
      const body = await bodyJSON(request, 16 * 1024), { spaceId, nodeId } = body;
      if (Object.keys(body).length !== 2 || !wikiId(spaceId) || !wikiId(nodeId)) throw invalid();
      providerOptions = { spaceId, nodeId };
    } else if (wiki) {
      const fields = new Set(['spaceId', 'nodeId', 'cursor', 'query']);
      if ([...query.keys()].some(key => !fields.has(key) || query.getAll(key).length !== 1)) throw invalid();
      const spaceId = query.get('spaceId') ?? undefined, nodeId = query.get('nodeId') ?? undefined;
      const keyword = query.get('query') ?? '', cursor = query.get('cursor') ?? undefined;
      if (spaceId !== undefined && !wikiId(spaceId) || nodeId !== undefined && (!spaceId || !wikiId(nodeId))
        || keyword.length > 160 || /[\u0000-\u001f\u007f-\u009f]/u.test(keyword) || cursor !== undefined && !/^[\x21-\x7e]{1,1024}$/u.test(cursor)) throw invalid();
      providerOptions = { spaceId, nodeId, query: keyword, cursor };
    } else if (download) {
      if (query.size) throw invalid();
      const body = await bodyJSON(request, 16 * 1024);
      if (Object.keys(body).length !== 2 || !Object.hasOwn(body, 'url') || !Object.hasOwn(body, 'wpsSource')) throw invalid();
      try { providerOptions = normalizeSmartWpsAttachmentReference(body.url, body.wpsSource); }
      catch { throw invalid(); }
    } else if (selection) {
      if (query.size) throw invalid();
      const body = await bodyJSON(request, 16 * 1024), { entries } = body;
      const hasRefresh = Object.hasOwn(body, 'refresh');
      const validEntry = entry => entry && typeof entry === 'object' && !Array.isArray(entry)
        && Object.keys(entry).length === 2 && [entry.driveId, entry.fileId].every(id => typeof id === 'string' && id !== '0' && WPS_CLOUD_ID.test(id));
      if (hasRefresh && !(relation && action === 'read' && typeof body.refresh === 'boolean')) throw invalid();
      if (Object.keys(body).length !== (hasRefresh ? 2 : 1) || !Array.isArray(entries) || !entries.length || entries.length > (relation ? 1 : WPS_CLOUD_SELECTION_LIMIT)
        || !entries.every(validEntry) || new Set(entries.map(entry => JSON.stringify([entry.driveId, entry.fileId]))).size !== entries.length) throw invalid();
      providerOptions = { entries };
      manualRefresh = body.refresh === true;
    } else {
      const view = query.get('view');
      const fields = new Set(['view', 'query', 'cursor', ...(view === 'folder' ? ['driveId', 'parentId'] : [])]);
      const keyword = query.get('query') ?? '', cursor = query.get('cursor') ?? undefined;
      const viewAllowed = WPS_CLOUD_VIEWS.has(view) || view === 'all' && Boolean(keyword.trim())
        || relation && view === 'sharedByMe';
      if (!viewAllowed || [...query.keys()].some(key => !fields.has(key) || query.getAll(key).length !== 1)) throw invalid();
      if (keyword.length > 160 || /[\u0000-\u001f\u007f-\u009f]/u.test(keyword) || cursor !== undefined && !/^[\x21-\x7e]{1,1024}$/u.test(cursor)) throw invalid();
      providerOptions = { view, query: keyword, cursor };
      if (view === 'folder') {
        const driveId = query.get('driveId'), parentId = query.get('parentId') ?? '0';
        if (!driveId || driveId === '0' || !WPS_CLOUD_ID.test(driveId) || !WPS_CLOUD_ID.test(parentId)) throw invalid();
        Object.assign(providerOptions, { driveId, parentId });
      }
    }
    function assertGrant() {
      const currentSession = authorize();
      if (readGrant(currentSession.wpsSessionId) !== grant) throw wiki ? wikiReauthorize() : reauthorize();
      if (wikiSelection && wps.cloudRelationGrant(currentSession.wpsSessionId) !== fileGrant) throw reauthorize();
      if(download&&session.wpsScope&&!hasWpsAttachment(scopedProject(session,getRoom(projectId).record.project,'downloader'),providerOptions))requireDownload(session);
      if (download && !hasWpsAttachment(scopedProject(session,getRoom(projectId).record.project), providerOptions)) {
        throw new RequestError(403, 'WPS_CLOUD_ATTACHMENT_NOT_LINKED', '已保存的项目中找不到这个 WPS 附件。新添加的附件需要先保存表格。');
      }
      if (action === 'read') {
        const requested = providerOptions.entries[0];
        const record = getRoom(projectId).record;
        const permitted = [...projectSmartDocuments(scopedProject(session,record.project))].some(document => document.tables.some(table =>
          table.fields.some(field => field.recordLinkSettings?.wpsSource?.driveId === requested.driveId
            && field.recordLinkSettings.wpsSource.fileId === requested.fileId)));
        if (!permitted) throw new RequestError(403, 'WPS_CLOUD_SOURCE_NOT_LINKED', '此工程的已保存表格未引用这个 WPS 文件。');
      }
    }
    rate(`wps-cloud-files:${session.clientId}`, 120);
    assertGrant();
    const room = action === 'read' ? getRoom(projectId) : undefined;
    const startRevision = room?.record.project.revision;
    const observedSourceId = room && smartWpsRelationSourceId(providerOptions.entries[0]);
    const observedGroups = room?.record.accessMode === 'wps' && wpsOwner(room.record.wpsAccess, session.wpsIdentity)
      ? smartAutomationWpsSourceGroups(room.record.project, observedSourceId) : [];
    const readOrder = observedGroups.length ? ++wpsSourceReadOrder : undefined;
    const disconnected = new AbortController();
    const cancel = () => disconnected.abort();
    response.once('close', cancel);
    if (response.destroyed) cancel();
    const signal = AbortSignal.any([stopWpsCloudFiles.signal, disconnected.signal]);
    try {
      signal.throwIfAborted();
      const options = { ...providerOptions, accessToken: grant.accessToken, signal };
      let result;
      try {
        if (relation && selection) {
          const wpsSource = wikiSelection
            ? await wpsCloudRelationFiles.resolveWikiFile({ ...options, fileAccessToken: fileGrant.accessToken })
            : providerOptions.entries[0];
          assertGrant();
          let source;
          try { source = await wpsCloudDbsheet.read({ ...wpsSource, accessToken: (fileGrant ?? grant).accessToken, signal }); }
          catch (error) {
            if (!wikiSelection || error.code !== 'WPS_CLOUD_REAUTHORIZE') throw error;
            throw Object.assign(error, { code: 'WPS_CLOUD_FILE_REAUTHORIZE' });
          }
          const { title, document, warnings } = source;
          const url = stableWpsCloudOriginalLink(source.url);
          result = { source: { id: smartWpsRelationSourceId(wpsSource), wpsSource, title, document,
            ...(url ? { url } : {}), ...(warnings?.length ? { warnings } : {}) } };
        } else if (wiki) result = await wpsCloudRelationFiles.listWiki(options);
        else if (relation) result = await wpsCloudRelationFiles.list({ ...options, relation: true });
        else if (download) {
          const signedUrl = safeWpsCloudDownloadUrl((await wpsCloudFiles.download(options))?.url);
          if (!signedUrl) throw new RequestError(503, 'WPS_CLOUD_UNAVAILABLE', 'WPS 未返回受支持的下载地址，请在 WPS 中打开原件后下载。');
          result = { url: signedUrl };
        }
        else result = await (action === 'select' ? wpsCloudFiles.select(options) : wpsCloudFiles.list(options));
      }
      catch (error) {
        if ([401, 403, 404].includes(error.status)) {
          for (const group of observedGroups) resetWpsSourceObservation(wpsSourceWatchKey(projectId, group), grant, readOrder);
        }
        if (error.code === 'WPS_CLOUD_REAUTHORIZE') {
          if (wikiSelection && error instanceof RequestError) throw error;
          clearGrant(session.wpsSessionId, grant);
          throw wiki ? wikiReauthorize() : reauthorize();
        }
        if (wikiSelection && error.code === 'WPS_CLOUD_FILE_REAUTHORIZE') {
          wps.clearCloudRelationGrant(session.wpsSessionId, fileGrant);
          throw reauthorize();
        }
        if (error.code === 'WPS_WIKI_REAUTHORIZE') throw error;
        if (typeof error.code === 'string' && error.code.startsWith('WPS_CLOUD_') && [400, 403, 404, 408, 409, 413, 429, 502, 503, 504].includes(error.status)) throw error;
        throw new RequestError(503, 'WPS_CLOUD_UNAVAILABLE', '无法读取 WPS 云文件，请稍后重试。');
      }
      signal.throwIfAborted();
      assertGrant();
      const singleSourceGroup = observedGroups.find(group => group.length === 1);
      if (singleSourceGroup) {
        const observationKey = wpsSourceWatchKey(projectId, singleSourceGroup);
        const observed = await observeWpsRelationSources(room, {
          key:observationKey, grant, readOrder, sources:[result.source], startRevision,
          recheck() { signal.throwIfAborted(); assertGrant(); },
        });
        signal.throwIfAborted();
        assertGrant();
        const needsFreshBaseline = startRevision !== room.record.project.revision && !wpsSourceWatches.has(observationKey)
          && smartAutomationWpsSourceGroups(room.record.project, observedSourceId).some(group => group.length === 1);
        if (observed || needsFreshBaseline) {
          enrollWpsSourceWatch(observationKey, { projectId, identitySessionId:session.wpsSessionId, sources:singleSourceGroup, grant, readOrder });
        }
      }
      const groupedSources = observedGroups.filter(group => group.length > 1);
      for (const group of groupedSources) {
        enrollWpsSourceWatch(wpsSourceWatchKey(projectId, group), {
          projectId, identitySessionId:session.wpsSessionId, sources:group, grant, readOrder,
        });
      }
      if (groupedSources.length) tickWpsSourceWatches();
      if (relation && selection) {
        // Retain only sync metadata for sources this grant has successfully read.
        const sourceGrant = fileGrant ?? grant;
        let syncTimes = wpsRelationSyncTimes.get(sourceGrant);
        if (!syncTimes) {
          syncTimes = createBoundedCache({ maxEntries: 256, maxWeight: 256 });
          wpsRelationSyncTimes.set(sourceGrant, syncTimes);
        }
        const { source } = result;
        const key = JSON.stringify([projectId, source.id]);
        const digest = createHash('sha256').update(JSON.stringify([source.title, source.document])).digest('hex');
        const previous = syncTimes.get(key);
        const updatedAt = action === 'read' && !manualRefresh && previous?.digest === digest
          ? previous.updatedAt : new Date().toISOString();
        syncTimes.set(key, { digest, updatedAt });
        source.updatedAt = updatedAt;
      }
      return json(response, 200, result);
    } finally {
      response.off('close', cancel);
    }
  }

  const renderingPlugins = await createRenderingPlugins({
    json, sessionFor, bearerSession, prepareExport,
  }, {
    enabled: materialPlugin,
  });
  const pluginCatalogRoutes = createPluginCatalogRoutes(pluginCatalog, { bodyJSON, json,
    onAdminForbidden:request => rate(`plugin-admin-failed:${request.socket.remoteAddress || 'unknown'}`, 20) });

  async function route(request, response, allowLargeBody) {
    if (request.headers['x-wenshu-project-encoding'] === 'compact') response.setHeader('X-WenShu-Project-Encoding','compact');
    headers(response, /^\/(?:index\.html)?(?:\?|$)/.test(request.url));
    if (closing) throw new RequestError(503, 'SERVER_CLOSING', '服务正在停止，请稍后重试');
    if (!sameOrigin(request)) throw new RequestError(403, 'ORIGIN_FORBIDDEN', '不允许跨来源访问此服务');
    const url = new URL(request.url, 'http://localhost');
    if(url.pathname==='/api/access-origin'&&['GET','HEAD'].includes(request.method)){
      const entry=entryStatus();
      return json(response,200,{origin:entry?.ready?publicOrigin:'',entryMode});
    }
    if(entryMode){
      const here=request.socket.encrypted&&URL.parse('https://'+request.headers.host)?.origin;
      const wrong=here!==publicOrigin;
      const page=url.pathname==='/'||url.pathname.endsWith('.html');
      const safeRead=request.method==='GET'||request.method==='HEAD';
      const sensitive=['code','state','token','access_token','id_token','session','password','key'].some(k=>url.searchParams.has(k));
      if(wrong&&safeRead&&page){
        if(!entryStatus().ready)throw new RequestError(503,'ENTRY_UNAVAILABLE',entryStatus().message);
        // Keep document queries and browser fragments. OAuth codes and session
        // parameters always stay on the original origin and are never relayed.
        if(sensitive||!/^\/(?![\\/])/.test(request.url)||/[\\\x00-\x20\x7f]/.test(request.url))
          throw new RequestError(400,'ENTRY_CHANGED','访问地址已切换，请从当前工作空间重新打开。');
        response.writeHead(302,{Location:publicOrigin+url.pathname+url.search,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
        response.end();return;
      }
    }
    if (await aiAPI(request, response, url, allowLargeBody)) return;
    let pathname = url.pathname;
    // Only the anonymous, CORS-bound image copier may request external images.
    if(pathname==='/local-image-worker.js')response.setHeader('Content-Security-Policy',"default-src 'none'; connect-src https: http:; object-src 'none'");
    if(pathname==='/material-parameter-worker.js')response.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'none'; object-src 'none'");
    if(pathname==='/gpu-compiler-worker.js') {
      // The packaged Slang Embind adapter generates JavaScript call wrappers in the worker.
      response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'self'; object-src 'none'");
    }
    if(pathname==='/webgl-runtime.html') {
      response.setHeader('Content-Security-Policy', "sandbox allow-scripts allow-pointer-lock; default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; connect-src 'none'; font-src data:; worker-src blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
      response.setHeader('Cache-Control','no-store');
    }

    const ip = request.socket.remoteAddress || 'unknown';
    if (pathname.startsWith('/api/')) {
      const assetRead = ['GET','HEAD'].includes(request.method) && /^\/api\/(?:v1\/)?projects\/[\w-]+\/assets\/[\w-]+$/.test(pathname);
      if (assetRead) rate('media-read:'+ip,12000);
      else rate('http:'+ip,1200);
      if (url.searchParams.has('token')) throw new RequestError(400, 'URL_TOKEN_FORBIDDEN', '请在 Authorization 标头中传递会话令牌');
      const consent=/^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/assets\/mcp-login$/.exec(pathname);
      if(consent||pathname.startsWith('/api/mcp-login/'))return mcpLogin.route(request,response,url,consent?.[1]);
      if(pathname==='/api/local-admin/wps/check-directory'){
        if(!isLocalMonitorAuthorized(request))throw new RequestError(404,'NOT_FOUND','找不到此接口');
        if(request.method!=='POST')throw new RequestError(405,'METHOD_NOT_ALLOWED','此请求方法不受支持');
        if(url.search)throw new RequestError(400,'INVALID_INPUT','目录检测不接受查询参数。');
        rate('wps-directory-check',12);
        const input=await bodyJSON(request,4096);
        const {appId,companyId='',rootDepartmentId=''}=input;
        if(Object.keys(input).some(k=>!['appId','companyId','rootDepartmentId'].includes(k))||
          !validDirectoryCheckIds(appId,companyId,rootDepartmentId))
          throw new RequestError(400,'INVALID_INPUT','请核对 WPS 应用、企业和部门 ID。');
        const appSecret=wpsEnv.WENSHU_WPS_APP_SECRET;
        if(!appSecret||appId!==wpsEnv.WENSHU_WPS_APP_ID)
          throw new RequestError(409,'WPS_APP_UNAVAILABLE','运行中的服务没有此应用的密钥。请填写密钥后检测，或在保存配置并重启服务后重试。');
        const disconnected=new AbortController();
        const cancel=()=>disconnected.abort();
        response.once('close',cancel);
        try{
          const signal=AbortSignal.any([stopDepartmentReads.signal,disconnected.signal]);
          return json(response,200,await wpsDirectoryCheck({appId,appSecret,companyId,rootDepartmentId,signal}));
        }finally{response.off('close',cancel);}
      }
      if(pathname==='/api/local-admin/server-projects'||pathname==='/api/local-admin/server-projects/delete'){
        if(!isLocalMonitorAuthorized(request))throw new RequestError(404,'NOT_FOUND','找不到此接口');
        if(request.method==='GET'&&pathname.endsWith('/server-projects')){
          const query=(url.searchParams.get('q')||'').trim().toLowerCase();
          const offset=Number(url.searchParams.get('offset'))||0;
          const projects=[];
          for(const [id,room] of rooms){
            const {name,revision,updatedAt}=room.record.project;
            if(id.startsWith('demo_')||![id,name].some(s=>s.toLowerCase().includes(query)))continue;
            projects.push({id,name,revision,updatedAt,mode:accessMode(room.record),listed:room.record.discoverable!==false,online:onlineCount(room)});
          }
          projects.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||a.id.localeCompare(b.id));
          return json(response,200,{total:projects.length,items:projects.slice(offset,offset+100)});
        }
        if(request.method==='POST'&&pathname.endsWith('/delete')){
          const input=await bodyJSON(request,2048);
          if(typeof input?.projectId!=='string'||!ID.test(input.projectId)||input.projectId.startsWith('demo_')||
            Object.keys(input).some(key=>!['projectId','confirmName','expectedRevision'].includes(key)))
            throw new RequestError(400,'INVALID_INPUT','项目删除参数无效。');
          return json(response,200,await archiveProject(request,input.projectId,input));
        }
        throw new RequestError(405,'METHOD_NOT_ALLOWED','此请求方法不受支持');
      }
      if(pathname==='/api/local-admin/recycle'||pathname==='/api/local-admin/recycle/restore'){
        if(!isLocalMonitorAuthorized(request))throw new RequestError(404,'NOT_FOUND','找不到此接口');
        if(request.method==='GET'&&pathname.endsWith('/recycle'))return json(response,200,recycleAdmin.list(url.searchParams));
        if(request.method==='POST'&&pathname.endsWith('/restore')){
          const input=await bodyJSON(request,1024);
          if(typeof input?.trashId!=='string'||!/^([dr])_[a-f0-9]{32}$/.test(input.trashId)||Object.keys(input).length!==1)
            throw new RequestError(400,'INVALID_INPUT','回收记录编号无效。');
          return json(response,200,await recycleAdmin.restore(input.trashId));
        }
        throw new RequestError(405,'METHOD_NOT_ALLOWED','此请求方法不受支持');
      }
      if(pathname==='/api/local-admin/mcp-grants'||pathname==='/api/local-admin/mcp-grants/revoke'){
        if(!isLocalMonitorAuthorized(request))throw new RequestError(404,'NOT_FOUND','找不到此接口');
        if(request.method==='GET'&&pathname.endsWith('/mcp-grants'))return json(response,200,mcpLogin.list());
        if(request.method==='POST'&&pathname.endsWith('/revoke')){
          const {projectId,id}=await bodyJSON(request,1024);
          if(typeof projectId!=='string'||!ID.test(projectId))throw new RequestError(400,'INVALID_INPUT','无效工程编号。');
          return json(response,200,await mcpLogin.revoke(projectId,id));
        }
        throw new RequestError(405,'METHOD_NOT_ALLOWED','此请求方法不受支持');
      }
      const renderingRoute = renderingPlugins.routes.get(pathname);
      if (renderingRoute) return renderingRoute(request, response, url, allowLargeBody);
      if (await pluginCatalogRoutes(request, response, pathname.replace(/^\/api\/v1\//, '/api/'))) return;
      const aiCheck=/^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/ai-check$/.exec(pathname);
      if(aiCheck)return aiCheckRoute(request,response,aiCheck[1]);
      const ruleProject = /^\/api\/(?:v1\/)?projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/plugin-rules$/.exec(pathname);
      if (ruleProject) return pluginRuleRoute(request,response,ruleProject[1]);
      const shaderAsset=shaderToyMediaPath.exec(pathname);
      if(shaderAsset){
        if(request.method!=='GET')throw new RequestError(405,'METHOD_NOT_ALLOWED','此请求方法不受支持');
        try{
          const {type,body}=await shaderToyMedia(shaderAsset[1]);
          response.writeHead(200,{'Content-Type':type,'Content-Length':body.length,'Cache-Control':'public, max-age=86400'});
          response.end(body);return;
        }catch(error){throw new RequestError(502,'GPU_MEDIA_UNAVAILABLE',error.message);}
      }
      if (pathname === WPS_CARD_CALLBACK_PATH) {
        if (!wpsCardCallbacks) throw new RequestError(404, 'NOT_FOUND', '找不到此接口');
        if (request.method !== 'POST') throw new RequestError(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
        try { return json(response, 200, await wpsCardCallbacks.handle(request)); }
        catch (failure) {
          if (!request.complete) response.setHeader('Connection', 'close');
          request.resume();
          const { status, body } = wpsCardCallbackError(failure);
          return json(response, status, body);
        }
      }
      if(await wps.handle(request,response,url,json))return;
      const deletionMatch = /^\/api\/(?:v1\/)?projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})$/.exec(pathname);
      if (deletionMatch && request.method === 'DELETE') return json(response, 200, await deleteProject(request, deletionMatch[1]));
      if (pathname === '/api/v1/mcp/endpoint' && request.method === 'GET' &&
          !request.socket.encrypted && lanHttp?.url && serverTls?.publicCertificate) {
        // Same-subnet browser entry: disclose only the HTTPS port. The client
        // keeps the original IP and never sends a project credential here.
        return json(response,200,{httpsPort:lanPorts?.https?443:server.address().port});
      }
      if (pathname === '/api/v1/mcp/ca.crt' && request.method === 'GET' &&
          request.socket.encrypted && serverTls?.publicCertificate) {
        if(publicCert&&request.socket.servername===access.hostname)throw new RequestError(404,'NOT_FOUND','当前域名使用公开证书。');
        // Only the canonical, public certificate of this running issuer.
        // No filename, project, account or credential is accepted here.
        response.writeHead(200, {
          'Content-Type':'application/x-pem-file', 'Cache-Control':'no-store',
          'Content-Disposition':'attachment; filename="local-ca.crt"', 'X-Content-Type-Options':'nosniff'
        });
        return response.end(serverTls.publicCertificate);
      }
      if (await automationAPI(request, response, url)) return;
      if (pathname.startsWith('/api/v1/')) pathname = `/api/${pathname.slice('/api/v1/'.length)}`;
      const smartFormAdmin = /^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/smart-form-publication$/.exec(pathname);
      if (smartFormAdmin) return smartForms.admin(request, response, smartFormAdmin[1]);
      const publishedForm = /^\/api\/smart-forms\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/(sf_[a-f0-9]{48})(?:\/(submissions|preview))?$/.exec(pathname);
      if (publishedForm) {
        const [, projectId, shareId, action] = publishedForm;
        if (action === 'preview') return smartForms.preview(request, response, projectId, shareId);
        return smartForms.published(request, response, projectId, shareId, action === 'submissions', allowLargeBody);
      }
      const notifications = /^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/smart-notifications(?:\/(read|recipients|cancel-contact))?$/.exec(pathname);
      if (notifications) return smartNotificationRoute(request, response, notifications[1], notifications[2], url.searchParams.get('scope') === 'participants');
      const buttonMessages = /^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/smart-button-messages$/.exec(pathname);
      if (buttonMessages) return smartButtonMessageRoute(request, response, buttonMessages[1], url.searchParams);
      const buttonScripts = /^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/smart-button-scripts$/.exec(pathname);
      if (buttonScripts) return smartButtonAirScriptRoute(request, response, buttonScripts[1], url.searchParams);
      const buttonDelays = /^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/smart-button-delays(?:\/([A-Za-z0-9_-]{1,128}))?$/.exec(pathname);
      if (buttonDelays) return smartButtonDelayRoute(request, response, buttonDelays[1], buttonDelays[2]);
      const enterpriseTemplates = /^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/smart-field-templates\/enterprise(?:\/(unshare))?$/.exec(pathname);
      if (enterpriseTemplates) return enterpriseFieldTemplateRoute(request, response, enterpriseTemplates[1], enterpriseTemplates[2]);
      const localAccess=/^\/api\/local-admin\/wps-projects(?:\/([A-Za-z_][A-Za-z0-9_-]{0,63})(\/directory)?)?$/.exec(pathname);
      if(localAccess){
        if(!isLocalMonitorAuthorized(request))throw new RequestError(404,'NOT_FOUND','找不到此接口');
        return manageWpsAccess(request,response,localAccess[1],localAccess[2],url.searchParams);
      }
      const enterpriseContactsMatch = /^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/wps-enterprise-contacts$/.exec(pathname);
      if (enterpriseContactsMatch) return wpsEnterpriseContactsRoute(request, response, enterpriseContactsMatch[1], url.searchParams);
      const partnerContactsMatch = /^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/wps-partner-contacts$/.exec(pathname);
      if (partnerContactsMatch) return wpsPartnerContactsRoute(request, response, partnerContactsMatch[1], url.searchParams);
      const departmentMatch = /^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/smart-departments$/.exec(pathname);
      if (departmentMatch) return smartDepartmentRoute(request, response, departmentMatch[1], url.searchParams);
      const personInfoMatch = /^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/smart-person-info$/.exec(pathname);
      if (personInfoMatch) return smartPersonInfoRoute(request, response, personInfoMatch[1], url.searchParams);
      const cloudFileMatch = /^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/wps-cloud-files(?:\/(status|select|download))?$/.exec(pathname);
      if (cloudFileMatch) return wpsCloudFileRoute(request, response, cloudFileMatch[1], cloudFileMatch[2], url.searchParams);
      const cloudRelationMatch = /^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/wps-cloud-relations(?:\/(status|select|read|wiki(?:\/(?:status|select))?))?$/.exec(pathname);
      if (cloudRelationMatch) return wpsCloudFileRoute(request, response, cloudRelationMatch[1], cloudRelationMatch[2], url.searchParams, true);
      if (pathname === '/api/local-runtime' && request.method === 'GET') return localRuntime(request,response);
      if (pathname === '/api/device-profile/offer' || pathname === '/api/device-profile/claim') {
        return deviceProfile(request,response,pathname.split('/').at(-1));
      }
      if (pathname === '/api/local-profile' && request.method === 'POST') {
        response.setHeader('Cache-Control','no-store');
        if (!desktopNickname || !isLocalProfileRequest(request)) return json(response,200,{nickname:''});
        desktopName ??= Promise.resolve().then(desktopNickname).catch(()=>'');
        return json(response,200,{nickname:await desktopName});
      }
      if (pathname === '/api/workspace' && request.method === 'GET') {
        const entries=await storage.listProjects(),identity=wps.available&&wps.current(request,false)?.identity;
        const restricted=entries.filter(item=>item.access.mode==='wps');
        if(identity){
          // Membership reads are deduplicated per authenticated account and directory source.
          await Promise.allSettled(restricted.filter(item=>item.access.discoverable!==true).map(item=>accessDirectory.prepare(getRoom(item.id).record.wpsAccess,identity)));
        }
        const projects=entries.filter(item=>{
          const record=rooms.get(item.id)?.record;
          if(!record||record.discoverable===false)return false;
          if(accessMode(record)!=='wps'){
            if(isCreator(record,request))item.access.canDeleteProject=true;
            return true;
          }
          // Opting into public discovery publishes only the directory entry.
          // Old WPS records without a visibility setting remain member-only.
          if(record.discoverable===true)return true;
          return identity&&wps.current(request,false)?.identity===identity&&accessDirectory.scope(record.wpsAccess,identity).role;
        });
        const {secureOrigin,problem}=wps.loginEntry(request);
        const signIn=!identity&&restricted.length&&wps.available;
        const publicUrl=entryMode?publicOrigin:workspaceHttpsOrigin(workspaceOrigin(request),'https://'+request.headers.host);
        return json(response,200,{workspaceId:storage.workspaceId,projects,demoOnServer:true,
          ...(signIn&&{wpsSignIn:true,...(problem&&!secureOrigin&&{wpsSignInError:problem})}),
          ...(secureOrigin&&{secureOrigin}),
          ...(publicUrl&&(entryMode||!serverTls||request.socket.encrypted)&&{publicUrl,...(entryMode&&{entryMode})})});
      }
      if (pathname === '/api/workspace/demo' && request.method === 'POST') {
        rate(`auth:${ip}`,30);
        const {key,nickname:givenName} = await bodyJSON(request);
        if (typeof key!=='string'||!(/^[a-f0-9]{64}$/).test(key)) throw new RequestError(400,'INVALID_DEMO_KEY','示例工程访问凭据无效。');
        const nickname = inputString(givenName??'本机用户','昵称',48);
        const id = 'demo_'+createHash('sha256').update('luojian:demo\0'+key).digest('hex').slice(0,32);
        if(storage.isDeleted(id))throw new RequestError(410,'DEMO_DELETED','示例工程已删除，可在工作空间恢复。');
        if (!rooms.has(id)) {
          let creation = demoCreations.get(id);
          if (!creation) {
            rate(`demo-create:${ip}`,6);
            creation = (async()=>{
              demoTemplate ??= readExampleProject(storage.directory).finally(()=>{demoTemplate=undefined;});
              const seed = await demoTemplate;
              const now = new Date().toISOString();
              const project = validateProject({...seed,id,revision:0,createdAt:now,updatedAt:now},{compact:true});
              const policy = await credentials({password:key,accessMode:'protected'},null,request);
              const record = {version:1,project,...policy,accessRevision:0,appliedOperations:[],dedupeFloorRevision:0};
              await storage.save(record);
              rooms.set(id,{record,clients:new Map(),queue:Promise.resolve(),queued:0,storageError:false});
            })().finally(()=>demoCreations.delete(id));
            demoCreations.set(id,creation);
          }
          await creation;
        }
        const {record} = getRoom(id);
        await verifyProjectPassword(record,'editor',key);
        return json(response,200,{project:compatibleProject(record.project,request),...issueSession(id,nickname,'editor',request,response,true)});
      }
      if (pathname === '/api/health' && request.method === 'GET') return json(response, 200, { ok: true, version: VERSION });
      if (pathname === '/api/project-imports' && request.method === 'POST') {
        rate(`import-upload:${ip}`, 6);
        return json(response, 201, await imports.upload(request, response, allowLargeBody));
      }
      const importMatch = pathname.match(/^\/api\/project-imports\/(i_[a-f0-9]{32})(\/commit)?$/);
      if (importMatch) {
        const [, importId, action] = importMatch;
        const authorization = request.headers.authorization;
        if (!action && request.method === 'GET') {
          const status = imports.status(importId, authorization);
          if (status.result) {requireImportIdentity(request,status.result);sessionFor(status.result.token, status.result.project.id); mediaCookie(status.result.project.id, status.result.token, request, response); }
          return json(response, 200, status);
        }
        if (!action && request.method === 'DELETE') {
          await imports.discard(importId, authorization);
          return json(response, 200, { ok: true });
        }
        if (action && request.method === 'POST') {
          imports.status(importId, authorization);
          const body = await bodyJSON(request);
          const result = await imports.commit(importId, authorization, async backup => {
            rate(`create:${ip}`, 6); rate(`auth:${ip}`, 30);
            const name = inputString(body.name, '项目名称', LIMITS.name);
            if(body.accessMode!=='wps')inputString(body.nickname ?? '访客', '昵称', 48);
            if (sessions.size >= 10000) throw new RequestError(503, 'SERVER_BUSY', '当前会话已满，请稍后再试');
            const policy = await credentials(body,null,request);
            try {
              const saving=restoreValidatedBackup({ backup, storage, media, ...policy, ...(policy.accessMode!=='wps'&&{creatorHash:browserSessions.creatorProof(request,response)}), name, projectExists: id => rooms.has(id) });
              activity?.track(saving,'导入项目',{name},request,body.accessMode==='wps'?{wpsIdentity:wps.current(request,false)?.identity}:{nickname:body.nickname??'访客'});
              const record=await saving;
              console.info('项目已导入', JSON.stringify({ projectId: record.project.id, name: record.project.name }));
              return record;
            } catch (error) {
              if (error.restoredRecord) {
                rooms.set(error.restoredRecord.project.id, { record: error.restoredRecord, clients: new Map(), queue: Promise.resolve(), queued: 0, storageError: true });
                console.info('导入项目已写入，目录同步失败，需检查存储', JSON.stringify({ projectId: error.restoredRecord.project.id, name: error.restoredRecord.project.name }));
              }
              if (error.status) throw error;
              const failure = new RequestError(503, 'STORAGE_ERROR', error.restoredRecord
                ? `项目已写入，但目录同步失败，尚未确认安全保存。新项目编号：${error.restoredRecord.project.id}。请管理员检查磁盘空间和数据目录，重启服务后使用该新项目编号和导入时设置的新密码重新加入；重试不会另建项目。`
                : '无法确认导入项目已安全保存，请检查磁盘空间和数据目录；重试不会另建项目');
              if (error.restoredRecord) failure.restoredRecord = error.restoredRecord;
              throw failure;
            }
          }, record => {
            if (!rooms.has(record.project.id)) rooms.set(record.project.id, { record, clients: new Map(), queue: Promise.resolve(), queued: 0, storageError: false,
              automationSince:notificationTime() });
            if(accessMode(record)==='wps'&&!wpsOwner(record.wpsAccess,wps.current(request).identity))throw new RequestError(403,'WPS_OWNER_REQUIRED','只有原导入账号可以完成此 WPS 工程的创建。');
            return { project: compatibleProject(record.project,request), ...issueSession(record.project.id,accessMode(record)==='wps'?'':inputString(body.nickname ?? '访客', '昵称', 48), 'editor', request, response,true) };
          });
          requireImportIdentity(request,result);sessionFor(result.token, result.project.id);
          mediaCookie(result.project.id, result.token, request, response);
          return json(response, 201, result);
        }
        throw new RequestError(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
      }
      if (pathname === '/api/projects' && request.method === 'POST') {
        rate(`create:${ip}`, 6);
        rate(`auth:${ip}`, 30);
        const body = await bodyJSON(request);
        const name = inputString(body.name, '项目名称', LIMITS.name);
        const nickname = body.accessMode==='wps'?'':inputString(body.nickname ?? '访客', '昵称', 48);
        const now = new Date().toISOString();
        let id;
        do { id = `P${randomBytes(6).toString('hex').toUpperCase()}`; } while (rooms.has(id));
        let project;
        try { project = projectFromSeed({ id, name, documents: body.documents ?? [emptyDocument()], pages: body.pages ?? [], home: body.home, resources: body.resources, revision: 0, createdAt: now, updatedAt: now }); }
        catch (error) { throw new RequestError(400, 'INVALID_PROJECT', error.message); }
        const responseProject = compatibleProject(project,request);
        const policy = await credentials(body,null,request);
        const record = { version: 1, project, ...policy, ...(policy.accessMode!=='wps'&&{creatorHash:browserSessions.creatorProof(request,response)}), accessRevision: 0, appliedOperations: [], dedupeFloorRevision: 0 };
        const notifications = initialSmartNotifications(record, notificationTime());
        if (notifications) record.smartNotifications = notifications;
        try {
          const saving=storage.save(record);
          activity?.track(saving,'创建项目',project,request,nickname?{nickname}:{wpsIdentity:wps.current(request,false)?.identity});
          await saving;
        }
        catch { throw new RequestError(503, 'STORAGE_ERROR', '无法保存新项目，请检查数据目录和磁盘空间'); }
        rooms.set(id, { record, clients: new Map(), queue: Promise.resolve(), queued: 0, storageError: false });
        return json(response, 201, { project:responseProject, ...issueSession(id, nickname, 'editor', request, response,true) });
      }
      const permissionMatch=/^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/wps-permissions(?:\/pages\/([A-Za-z_][A-Za-z0-9_-]{0,63}))?(\/directory|\/versions)?$/.exec(pathname);
      if(permissionMatch){
        const [,id,pageId,directory]=permissionMatch;
        const session=bearerSession(request,id);
        requireMemberManager(session,pageId);
        if(pageId&&directory==='/versions')return pageVersions(request,response,session,pageId);
        if(request.method==='PUT')rate('member-access:'+session.clientId,20);
        return manageWpsAccess(request,response,id,directory,url.searchParams,session,pageId);
      }
      const accessMatch = pathname.match(/^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/access$/);
      if (accessMatch) {
        const id = accessMatch[1];
        if (request.method === 'GET') {const member=request.headers.authorization?bearerSession(request,id):null;return json(response,200,{projectId:id,access:member?sessionAccess(getRoom(id).record,member):projectAccess(getRoom(id).record)});}
        if (request.method === 'PUT') {
          const session = bearerSession(request, id);
          requireEditor(session);
          return json(response, 200, await updateAccess(session, await bodyJSON(request), request, response));
        }
        throw new RequestError(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
      }
      const exportMatch = pathname.match(/^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/(export|export-ticket)$/);
      if (exportMatch) {
        const [, id, action] = exportMatch;
        if (action === 'export' && request.method === 'GET' && url.searchParams.has('ticket')) {
          await pruneExportTickets();
          const ticket = url.searchParams.get('ticket');
          const value = exportTickets.get(ticket);
          if (!value) throw new RequestError(401, 'EXPORT_TICKET_INVALID', '下载链接已失效或已使用，请重新点击完整下载');
          if (value.projectId !== id) throw new RequestError(403, 'AUTH_FORBIDDEN', '下载链接不能用于其他项目');
          sessionFor(value.sessionToken, id);
          exportTickets.delete(ticket);
          return sendProjectBackup(value.backup, response, () => sessionFor(value.sessionToken, id));
        }
        const session = bearerSession(request, id);
        getRoom(id);
        if (action === 'export-ticket' && request.method === 'POST') {
          request.resume();
          const backup = await prepareExport(id, session);
          if (response.destroyed) { await backup.cleanup(); return; }
          try { sessionFor(session.token, id); }
          catch (error) { await backup.cleanup(); throw error; }
          const ticket = randomBytes(32).toString('base64url');
          const expiresAt = Math.min(Date.now() + 120000, session.expiresAt);
          exportTickets.set(ticket, { projectId: id, sessionToken: session.token, expiresAt, backup });
          return json(response, 201, { url: `/api/projects/${id}/export?ticket=${ticket}`, filename: backup.filename, revision: backup.revision, expiresAt: new Date(expiresAt).toISOString() });
        }
        if (action === 'export' && request.method === 'GET') {
          const backup = await prepareExport(id, session);
          try { sessionFor(session.token, id); } catch (error) { await backup.cleanup(); throw error; }
          return sendProjectBackup(backup, response, () => sessionFor(session.token, id));
        }
        throw new RequestError(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
      }
      const profileMatch = pathname.match(/^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/nickname$/);
      if (profileMatch && request.method === 'PUT') {
        const id = profileMatch[1], session = bearerSession(request,id);
        if (session.mcpGrantId)throw new RequestError(403,'MANAGED_IDENTITY','MCP 署名来自授权账号。');
        if (session.authProvider === 'wps') throw new RequestError(403,'MANAGED_IDENTITY','当前昵称由 WPS 账号提供。');
        const nickname = inputString((await bodyJSON(request))?.nickname, '昵称', 48);
        if (/[\x00-\x1f\x7f]/.test(nickname)) throw new RequestError(400,'INVALID_INPUT','昵称含有不可用字符。');
        sessionFor(session.token,id,session.clientId);
        session.nickname = nickname;
        const room = getRoom(id), socket = room.clients.get(session.clientId);
        if (socket?.session === session) {
          socket.peer.nickname = nickname;
          publishPeers(room);
        }
        return json(response,200,{clientId:session.clientId,nickname,
          ...(request.headers['x-wenshu-resume']==='1'?browserSessions.issue(room.record,session):{})});
      }
      const assetMatch = pathname.match(/^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/assets(?:\/([A-Za-z_][A-Za-z0-9_-]{0,63}))?$/);
      if (assetMatch) {
        const [, id, assetId] = assetMatch;
        const session = bearerSession(request, id, Boolean(assetId) && ['GET', 'HEAD'].includes(request.method));
        getRoom(id);
        if(assetId==='cleanup'&&request.method==='POST'&&!url.pathname.startsWith('/api/v1/')){
          requireEditor(session);rate(`media-cleanup:${session.clientId}`,30);
          const body=await bodyJSON(request),ids=body?.ids;
          if(!Array.isArray(ids)||!ids.length||ids.length>4096||ids.some(item=>typeof item!=='string'||!/^a_[a-f0-9]{32}$/.test(item)))throw new RequestError(400,'INVALID_MEDIA_IDS','请选择有效的工程图片或视频。');
          const room=getRoom(id);
          const work=enqueue(room,()=>media.removeUnreferenced(id,[...new Set(ids)],()=>{
            requireEditor(sessionFor(session.token,id,session.clientId));
            if(room.storageError)throw new RequestError(503,'STORAGE_ERROR','项目存储出现错误，请检查后重试');
            return projectMediaIds(getRoom(id).record.project);
          }),()=>new RequestError(429,'RATE_LIMITED','项目有较多待保存操作，请稍后重试'));
          activity?.track(work,'清理附件',room.record.project,request,session);
          return json(response,200,await work);
        }
        if (assetId && ['GET', 'HEAD'].includes(request.method)) {
          const project=getRoom(id).record.project;
          if(!assetAllowed(project,session.wpsScope,assetId))throw new RequestError(404,'ASSET_NOT_FOUND','附件不存在或不可见。');
          const downloadAllowed=assetAllowed(project,session.wpsScope,assetId,'downloader');
          if(url.searchParams.get('download')==='1'&&!downloadAllowed)requireDownload(session);
          return media.serve(id, assetId, request, response, () => sessionFor(session.token, id), {
            allowDownload:downloadAllowed,
            download: url.searchParams.get('download') === '1',
            preview: url.searchParams.get('preview') === '1',
          });
        }
        if (assetId && request.method === 'PUT') {
          if(session.wpsScope&&(!canDownload(session)||session.wpsScope.base!=='manager'))throw new RequestError(403,'MANAGER_REQUIRED','替换项目原件需要管理权限。');
          const authenticate = () => requireEditor(sessionFor(session.token,id,session.clientId));
          return json(response,200,await replaceProjectAsset(id,assetId,request,allowLargeBody,
            {id:session.clientId,nickname:session.nickname,audit:mcpActor(session,request)},authenticate));
        }
        if (!assetId && request.method === 'GET') { const assets = await media.list(id); sessionFor(session.token, id); return json(response, 200, { assets:assets.filter(item=>assetAllowed(getRoom(id).record.project,session.wpsScope,item.id)) }); }
        if (!assetId && request.method === 'POST') {
          requireEditor(session);
          rate(`upload:${session.clientId}`, 60);
          const requestId = request.headers['idempotency-key'];
          if (requestId !== undefined && (typeof requestId !== 'string' || !OP_ID.test(requestId))) {
            throw new RequestError(400, 'INVALID_UPLOAD_KEY', '上传标识必须是 1–128 位字母、数字、下划线或连字符');
          }
          const uploadId = requestId === undefined ? undefined : 'a_' + createHash('sha256')
            .update(JSON.stringify(['asset-upload', id, session.mcpGrantId??session.token, requestId])).digest('hex').slice(0, 32);
          let name = url.searchParams.get('name');
          if (url.pathname.startsWith('/api/v1/')) {
            if (name === null && request.headers['x-file-name'] !== undefined) {
              try { name = decodeURIComponent(request.headers['x-file-name']); }
              catch { throw new RequestError(400, 'INVALID_FILENAME', 'X-File-Name 必须使用有效的 URL 编码'); }
            }
            if (/^application\/octet-stream(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
              const mime = projectAssetMime(name, 'application/octet-stream');
              if (!mime) throw new RequestError(415, 'UNSUPPORTED_MEDIA_TYPE', '二进制上传需要受支持的附件扩展名');
              // The existing streaming upload still verifies file signature and quotas.
              request.headers['content-type'] = mime;
            }
          }
          const mime = projectAssetMime(name, request.headers['content-type']);
          if (mime) allowLargeBody(projectAssetFileLimit(mime).bytes);
          let materialUpload;
          const contentDigest=request.headers['x-asset-sha256'];
          if(contentDigest!==undefined){
            const size=Number(request.headers['x-asset-size']);
            if(typeof contentDigest!=='string'||!/^[a-f0-9]{64}$/.test(contentDigest)||!Number.isSafeInteger(size)||size<1||!mime||
                !name.startsWith(contentDigest.slice(0,24)+'.')||requestId!==undefined) throw new RequestError(400,'INVALID_CONTENT_DIGEST','材质附件的哈希、名称或大小无效');
            materialUpload={size,sha256:contentDigest,mime};
          }
          const room = getRoom(id);
          const contentId=materialUpload?'a_'+createHash('sha256').update(JSON.stringify(['material',id,mime,materialUpload.sha256])).digest('hex').slice(0,32):uploadId;
          if (room.uploadDrain) throw new RequestError(409,'PROJECT_BUSY','项目正在删除，请稍后核对。');
          const checkName=()=>{
            if((url.pathname.startsWith('/api/v1/')||mcpActor(session,request))&&!allowedAiFilename(room.record.project.aiRules,name,mime))
              throw new RequestError(400,'AI_RULE_VIOLATION','附件名称不符合项目 AI 写入规则，请核对文件名前缀。');
          };
          checkName();
          const commit = publish => enqueue(room.uploadDrain || room, () => {
            checkName();
            requireEditor(sessionFor(session.token, id, session.clientId));
            if (getRoom(id)!==room || room.storageError) throw new RequestError(503, 'STORAGE_ERROR', '项目存储出现错误，请检查后重试');
            return publish();
          }, () => new RequestError(429, 'RATE_LIMITED', '项目有较多待保存操作，请稍后重试上传'));
          const upload = media.upload(id, name, request, materialUpload, contentId, commit);
          activity?.track(upload,'上传附件',room.record.project,request,session);
          (room.uploads ??= new Set()).add(upload);
          try {
            const asset = await upload;
            sessionFor(session.token,id,session.clientId);
            return json(response, 201, { asset });
          } finally { room.uploads.delete(upload); }
        }
        throw new RequestError(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
      }
      const resumeMatch = pathname.match(/^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/resume$/);
      if (resumeMatch && request.method==='POST') {
        rate('resume:'+ip,Math.max(maxRoomClients*3,180));
        return resumeBrowserSession(resumeMatch[1],request,response);
      }
      const match = pathname.match(/^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})(\/join)?$/);
      if (match) {
        const id = match[1];
        if (match[2] && request.method === 'POST') {
          const body = await bodyJSON(request);
          const open = accessMode(getRoom(id).record)==='open';
          rate((open?'open:':'auth:')+ip, open?Math.max(maxRoomClients,120):30);
          const room = await openRoom(id);
          const record = room.record;
          if (accessMode(record) === 'wps') return json(response, 200, await joinWpsProject(id, room, request, response));
          const nickname=inputString(body.nickname??'访客','昵称',48);
          const epoch = record.accessRevision ?? 0;
          const role = body.role ?? (accessMode(record) === 'public-read' ? 'reader' : 'editor');
          if (!['editor', 'reader'].includes(role)) throw new RequestError(400, 'INVALID_ROLE', '请选择编辑者或阅读者身份');
          await verifyProjectPassword(record, role, body.password);
          if ((getRoom(id).record.accessRevision ?? 0) !== epoch) throw new RequestError(409, 'ACCESS_CHANGED', '项目访问设置已更改，请重新加入');
          return json(response, 200, { project:compatibleProject(room.record.project,request), ...issueSession(id, nickname, role, request, response) });
        }
        if (!match[2] && request.method === 'GET') {
          const session=bearerSession(request,id), record=(await openRoom(id)).record;
          sessionFor(session.token,id,session.clientId);
          return json(response,200,{project:compatibleProject(session.mcpGrantId?archiveDirectory(scopedProject(session,record.project)):scopedProject(session,record.project),request),access:sessionAccess(record,session)});
        }
        throw new RequestError(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
      }
      throw new RequestError(404, 'NOT_FOUND', '找不到此接口');
    }
    if (!['GET', 'HEAD'].includes(request.method)) throw new RequestError(405, 'METHOD_NOT_ALLOWED', '此请求方法不受支持');
    let decoded;
    try { decoded = decodeURIComponent(request.url.split('?')[0]); }
    catch { throw new RequestError(400, 'INVALID_PATH', '无效文件路径'); }
    if (decoded.includes('\0') || decoded.includes('\\') || decoded.split('/').some(part => part.startsWith('.'))) throw new RequestError(403, 'INVALID_PATH', '无法访问此文件路径');
    const target = path.resolve(publicRoot, `.${decoded === '/' ? '/index.html' : decoded}`);
    if (!target.startsWith(`${publicRoot}${path.sep}`)) throw new RequestError(403, 'INVALID_PATH', '无法访问此文件路径');
    try {
      const actualRoot = await realpath(publicRoot);
      const actualFile = await realpath(target);
      if (!actualFile.startsWith(`${actualRoot}${path.sep}`)) throw new RequestError(403, 'INVALID_PATH', '无法访问此文件路径');
      const info = await stat(actualFile);
      if (!info.isFile()) throw new RequestError(404, 'NOT_FOUND', '找不到此文件');
      // A file replacement can preserve inode and timestamps on an installation
      // restored from an archive. Never validate a prior release's JS as current.
      const etag = 'W/"'+[VERSION,info.ino,info.size,info.mtimeMs,info.ctimeMs].join('-')+'"';
      response.setHeader('ETag',etag);
      const validator = /^\/core\/(?:operations|smart-document|app-version|project-capabilities)\.js$/.test(decoded);
      response.setHeader('Cache-Control', validator ? 'no-store' : 'no-cache');
      if(path.basename(actualFile).toLowerCase()==='mcp-login.html'){
        response.setHeader('Cache-Control','no-store');
        response.setHeader('X-Frame-Options','DENY');
        response.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'");
      }
      if (decoded === '/dwg-attachment-worker.js') {
        response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; object-src 'none'");
      }
      if (!validator && request.headers['if-none-match']?.split(/\s*,\s*/).some(tag=>tag==='*'||tag===etag)) {
        response.writeHead(304); response.end(); return;
      }
      response.writeHead(200, { 'Content-Type': MIME[path.extname(actualFile).toLowerCase()] || 'application/octet-stream', 'Content-Length': info.size });
      if (request.method === 'HEAD') { response.end(); return; }
      await pipeline(createReadStream(actualFile,{highWaterMark:256*1024}),response);
    } catch (error) {
      if (error instanceof RequestError) throw error;
      if (['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw new RequestError(404, 'NOT_FOUND', '找不到此文件');
      throw error;
    }
  }

  function receiveRequest(request,response) {
    if(!aiAPI){response.writeHead(503,{'Connection':'close'});response.end();return;}
    const extend = watchRequestBody(request, bodyTimeouts, () => {
      if (response.headersSent || response.destroyed) { request.destroy(); return; }
      response.setHeader('Connection', 'close');
      response.once('finish', () => request.destroy());
      const message = '接收请求内容超时，请检查连接后重试。';
      activity?.error(request,{status:408,code:'REQUEST_BODY_TIMEOUT'});
      json(response, 408, { code:'REQUEST_BODY_TIMEOUT', error:message, message });
    });
    const allowLargeBody = maximumBytes => {
      const windowMs = extend(maximumBytes);
      if (windowMs && !request.complete && !request.destroyed) receivingLargeBodies.add(request);
      return windowMs;
    };
    const task = route(request, response, allowLargeBody).catch(error => {
      activity?.error(request,error);
      request.resume();
      const status = error.status || 500;
      const message = error.status ? error.message : '服务器无法处理此请求，请检查本地服务';
      json(response, status, { error: message, message, code: error.code || 'INTERNAL_ERROR', ...(error.revision === undefined ? {} : { revision: error.revision }) });
    }).finally(() => { requests.delete(task); receivingLargeBodies.delete(request); });
    requests.add(task);
  }
  function attachHttps(endpoint){
    if(domainTls)isolateDomainTls(endpoint,domainTls);
    attachEndpoint(endpoint);
  }
  function attachEndpoint(endpoint,allowed){
    endpoint.on(serverTls&&!allowed?'secureConnection':'connection',countConnection);
    const redirect=allowed&&redirectToLan(lanPorts?.https?publicOrigin:null,403);
    endpoint.on('request',allowed?(req,res)=>{
      if(allowed(req))return receiveRequest(req,res);
      if(req.socket.localPort===80)return redirect(req,res);
      res.writeHead(403,{Connection:'close','Content-Length':0});res.end();
    }:receiveRequest);
    endpoint.on('upgrade',allowed?(req,socket,head)=>{
      if(allowed(req))return upgrade(req,socket,head);
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    }:upgrade);
    endpoint.requestTimeout=bodyTimeouts.largeMs;
    endpoint.headersTimeout=10000;
    endpoint.keepAliveTimeout=5000;
  }
  const wss = new WebSocketServer({ noServer: true, maxPayload: WS_LIMIT, perMessageDeflate: false });

  function upgrade(request, socket, head) {
    const reject = status => { socket.end(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); };
    if (closing||!aiAPI) return reject(503);
    if (!sameOrigin(request)) return reject(403);
    if (request.url !== '/ws') return reject(request.url.startsWith('/ws?') ? 400 : 404);
    if (wss.clients.size >= maxClients || !rates.allow(`upgrade:${request.socket.remoteAddress}`, Math.max(120,maxRoomClients*2), 60000)) return reject(429);
    wss.handleUpgrade(request, socket, head, upgraded => { wss.emit('connection', upgraded, request); });
  }

  wss.on('connection', socket => {
    socket.alive = true;
    let authenticating=false;
    socket.on('pong', () => { socket.alive = true; });
    socket.on('error', () => {});
    const authTimer = setTimeout(() => {
      if (!socket.session) { errorMessage(socket, new RequestError(401, 'AUTH_TIMEOUT', '连接认证超时')); socket.close(4001, 'Authentication timeout'); }
    }, 5000);
    authTimer.unref();
    socket.on('message', async (buffer, binary) => {
      if(socket.activity)socket.activity.lastSeen=Date.now();
      let message;
      try {
        if (closing) throw new RequestError(503, 'SERVER_CLOSING', '服务正在停止');
        if (binary) throw new RequestError(400, 'INVALID_MESSAGE', '仅支持 JSON 文本消息');
        if (!rates.allow(`ws:${socket.session?.clientId || socket._socket.remoteAddress}`, socket.session ? 120 : Math.max(120,maxRoomClients), 1000)) throw new RequestError(429, 'RATE_LIMITED', '消息发送过于频繁');
        try { message = JSON.parse(buffer.toString('utf8')); }
        catch { throw new RequestError(400, 'INVALID_JSON', '消息中包含无效 JSON'); }
        if (!message || typeof message !== 'object' || Array.isArray(message)) throw new RequestError(400, 'INVALID_MESSAGE', '无效协作消息');
        if (!socket.session) {
          if(authenticating)throw new RequestError(429,'AUTH_PENDING','正在验证当前工程会话');
          if (message.type !== 'hello') throw new RequestError(401, 'AUTH_REQUIRED', '请先进行项目认证');
          socket.compactProject = message.projectEncoding === 'compact';
          socket.peerChanges = message.peerChanges === true;
          socket.liveBatch = message.liveBatch === true;
          socket.liveDelta = socket.liveBatch&&message.liveDelta===true&&socket.compactProject;
          socket.liveRemoval = socket.liveDelta&&message.liveRemoval===true;
          socket.peerPatches = message.peerPatches === true;
          socket.projectPatches = socket.compactProject && message.projectPatches === true;
          if (typeof message.projectId !== 'string' || !ID.test(message.projectId) || typeof message.clientId !== 'string' || !ID.test(message.clientId)) {
            throw new RequestError(401, 'AUTH_REQUIRED', '请提供完整的项目会话和客户端 ID');
          }
          const session = sessionFor(message.token, message.projectId, message.clientId);
          if(session.mcpGrantId)throw new RequestError(403,'MCP_CONTENT_ONLY','本机 MCP 会话仅限工程接口使用。');
          authenticating=true;
          let room;
          try { room=await openRoom(session.projectId); }
          finally { authenticating=false; }
          if(socket.readyState!==WebSocket.OPEN)return;
          sessionFor(message.token,message.projectId,message.clientId);
          if (room.clients.size >= maxRoomClients && !room.clients.has(session.clientId)) throw new RequestError(429, 'ROOM_FULL', '此项目在线人数已达上限');
          const old = room.clients.get(session.clientId);
          socket.session = session;
          const occupied=new Set([...room.clients.values()].map(client=>client.peer.color));
          if(occupied.has(session.color))session.color=PEER_COLORS.find(c=>!occupied.has(c))||session.color;
          socket.peer = { ...(session.wpsIdentity?.avatarUrl ? {avatarUrl:session.wpsIdentity.avatarUrl} : {}), clientId: session.clientId, nickname: session.nickname, role: session.role, color: session.color, ...onlineMember(room,session), docId: room.record.project.documents[0].id, pageId: null, blockId: null, cursor: null, selection: [] };
          socket.activity=activity?.visit(session,null,'web');
          activity?.log('连接项目','web',session);
          room.clients.set(session.clientId, socket);
          if (old && old !== socket) {
            errorMessage(old, new RequestError(401, 'AUTH_REPLACED', '此会话已在另一个连接中打开'));
            old.close(4003, 'Client reconnected');
          }
          clearTimeout(authTimer);
          const acknowledgedOps = recentOpIds(room, session.clientId);
          const contactReminderReceipts = recentContactReminderReceipts(room, session, acknowledgedOps);
          send(socket, { type: 'snapshot', ...(message.requestProjectCapabilities === true ? { projectCapabilities } : {}),
            ...(socket.liveBatch?{liveBatch:true}:{}),...(socket.liveDelta?{liveDelta:true}:{}),project: room.record.project, access:sessionAccess(room.record,session), clientId: session.clientId, role: session.role, nickname:session.nickname,
            ...(message.requestResumeTicket===true?browserSessions.issue(room.record,session):{}),
            ...(session.authProvider==='wps'?{authProvider:'wps',wpsIdentity:{...session.wpsIdentity}}:{}), peers: peers(room), recentOpIds:acknowledgedOps,
            ...(contactReminderReceipts.length ? {contactReminderReceipts} : {}),
          });
          publishPeers(room);
          return;
        }
        sessionFor(socket.session.token, socket.session.projectId, socket.session.clientId);
        if (getRoom(socket.session.projectId).clients.get(socket.session.clientId) !== socket) throw new RequestError(401, 'AUTH_REPLACED', '此客户端连接已被替代');
        if (message.type === 'op') await handleOperation(socket, message);
        else if (message.type === 'presence') handlePresence(socket, message);
        else throw new RequestError(400, 'INVALID_MESSAGE', '不支持的协作消息类型');
      } catch (error) {
        errorMessage(socket, error, OP_ID.test(message?.opId || '') ? message.opId : undefined, socket.session && error.status !== 401 && error.status !== 403 ? rooms.get(socket.session.projectId) : undefined);
        if (error.status === 401 || (error.status === 403 && error.code !== 'READ_ONLY')) socket.close(error.status === 403 ? 4003 : 4001, 'Authentication failed');
      }
    });
    socket.on('close', () => {
      clearTimeout(authTimer);
      if (socket.session) {
        const room = rooms.get(socket.session.projectId);
        activity?.log('断开连接','web',socket.session);
        clearTimeout(socket.peerCatchup);
        if (room?.clients.get(socket.session.clientId) === socket) { room.clients.delete(socket.session.clientId); publishPeers(room); }
      }
    });
  });

  async function refreshWpsGroupSession(session){
    const room=rooms.get(session.projectId),policy=room?.record.wpsAccess;
    if(!policy?.groups?.length&&!policy?.pages?.length||wpsRole(policy,session.wpsIdentity))return;
    const principal=session.mcpGrantId?{identity:session.wpsIdentity}:wps.get(session.wpsSessionId);
    if(principal){
      try{await accessDirectory.prepare(policy,principal.identity,{renew:true});}
      catch{} // Failed checks invalidate the cached membership. Recheck the role below.
    }
    if(sessions.get(session.token)!==session)return;
    try{sessionFor(session.token,session.projectId,session.clientId);return;}catch{}
    sessions.delete(session.token);
    const socket=room.clients.get(session.clientId);
    if(socket?.session===session){
      errorMessage(socket,new RequestError(401,'AUTH_REQUIRED','WPS 部门或用户组权限已改变或无法确认，请重新加入。'));
      socket.close(4001,'Group authorization changed');
    }
    for(const [ticket,entry] of exportTickets)if(entry.sessionToken===session.token){
      exportTickets.delete(ticket);
      await entry.backup.cleanup().catch(()=>{});
    }
  }

  const heartbeat = setInterval(() => {
    wps.prune().catch(()=>{});
    rates.prune();
    mcpLogin.prune();
    pruneExportTickets().catch(() => {});
    imports.prune().catch(() => {});
    for (const [token, session] of sessions) {
      if (session.expiresAt <= Date.now()) sessions.delete(token);
      else if(session.authProvider==='wps')void refreshWpsGroupSession(session).catch(()=>{});
    }
    for (const [key, receipt] of deletionReceipts) if (receipt.expiresAt <= Date.now()) deletionReceipts.delete(key);
    for (const socket of wss.clients) {
      if (socket.session && socket.session.expiresAt <= Date.now()) {
        errorMessage(socket, new RequestError(401, 'SESSION_EXPIRED', '项目会话已过期，请重新加入'));
        socket.close(4001, 'Session expired');
      } else if (!socket.alive) socket.terminate();
      else { socket.alive = false; socket.ping(); }
    }
  }, 30000);
  heartbeat.unref();
  const notificationTimer = automationTickMs ? setInterval(() => {
    tickSmartNotifications().catch(() => {});
    aiChecks.tick().catch(error=>console.warn('项目规则调度失败',error.code));
    tickPluginRules().catch(error=>console.warn('插件规则执行失败：',error.message));
    Promise.resolve().then(tickWpsSourceWatches).catch(() => {});
  }, automationTickMs) : null;
  notificationTimer?.unref();

  try {
    await publicCert?.prepare();
    if(serverTls)attachHttps(server);else attachEndpoint(server);
    await listenOn(server,host,Number(port));
    if(standardPorts && serverTls){
      const aliases=await startLanAliases({server,host,origin:publicOrigin,tlsOptions:serverTls.options,attach:attachHttps,
        ipEntry:!!httpAddress});
      endpoints.push(...aliases.servers);
      publicOrigin=aliases.publicUrl;lanPorts=aliases.report;
    }
    if(access){
      const entryPort=lanPorts?.https?443:server.address().port;
      publicOrigin=new URL('https://'+access.hostname+':'+entryPort).origin;
      if(!publicCert)publicHttpsOrigin(publicOrigin,serverTls.options.cert);
    }
    if(httpAddress&&serverTls){
      const entry=await startLanHttp({host,address:httpAddress,port:httpPort,attach:attachEndpoint});
      lanHttp=entry.report;
      if(entry.endpoint)endpoints.push(entry.endpoint);
      if(!entryMode&&publicOrigin&&lanPorts?.https){
        lanPorts.redirect=entry.endpoint?.address().port===80;
        if(!lanPorts.redirect)lanPorts.redirectError=lanHttp.standardError||lanHttp.error||'HTTP_UNAVAILABLE';
      }
    }
    aiAPI=initAiAPI();
    await publicCert?.start();
  } catch (error) {
    for(const endpoint of endpoints)if(endpoint.listening){endpoint.close();endpoint.closeAllConnections();}
    clearInterval(heartbeat); clearInterval(notificationTimer); wss.close(); await imports.close(); await storage.close(); throw error;
  }
  if (notificationTimer) {
    void tickSmartNotifications().catch(() => {});
    void aiChecks.tick().catch(error=>console.warn('项目规则调度失败',error.code));
  }

  await recycleAdmin.sweep();
  const recycleTimer=setInterval(()=>void recycleAdmin.sweep(),3600000);
  recycleTimer.unref();
  return {
    server, port: server.address().port, protocol, lanPorts,lanHttp, dataDir:storage.directory, caPath: serverTls?.caPath, caFingerprint:serverTls?.caFingerprint,
    tlsCertificate:serverTls?.options.cert,tlsPin:serverTls?.pin,publicUrl:publicOrigin,tickSmartNotifications,tickPluginRules,
    renderingPluginStartup: renderingPlugins.startup,
    close() {
      if (closePromise) return closePromise;
      closing = true;
      const stoppedTls=publicCert?.close();
      clearInterval(recycleTimer);
      stopDepartmentReads.abort();
      stopWpsCloudFiles.abort();
      stopWpsMessages.abort();
      stopButtonDelays.abort();
      clearInterval(heartbeat);
      for(const room of rooms.values()) clearTimeout(room.peerTimer);
      clearInterval(notificationTimer);
      clearTimeout(wpsSourceWatchTimer);
      clearTimeout(contactReminderTimer);
      closePromise = (async () => {
        const stopped = Promise.all(endpoints.map(endpoint=>new Promise((resolve,reject)=>endpoint.close(error=>error?reject(error):resolve()))));
        // Bound slow network readers without interrupting storage commits.
        const closeConnections=()=>{for(const endpoint of endpoints)endpoint.closeAllConnections();};
        const drain = setTimeout(closeConnections, 12000);
        drain.unref();
        for(const endpoint of endpoints)endpoint.closeIdleConnections();
        for (const request of receivingLargeBodies) if (!request.complete) request.destroy();
        if (renderer) await renderer.close();
        await Promise.allSettled([stoppedTls,imports.close(), actionPreparation.close(), runningNotificationTick, pendingWpsDeliveryTick, pluginRuleTick,
          ...runningWpsSourceReads.values(), ...requests, ...[...rooms.values()].map(room => room.queue)]);
        for (const socket of wss.clients) socket.terminate();
        await new Promise(resolve => wss.close(resolve));
        closeConnections();
        await stopped;
        clearTimeout(drain);
        sessions.clear();wps.close();smartForms.close();
        deletionReceipts.clear();
        await Promise.allSettled([...exportTickets.values()].map(value => value.backup.cleanup()));
        exportTickets.clear();
        await recycleAdmin.drain();
        await storage.close();
      })();
      return closePromise;
    },
  };
}
