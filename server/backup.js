import {withArchivedBodies,repackArchives} from '../public/core/document-archive.js';
import {AI_RULES_FILE, aiRulesFileText} from '../public/core/ai-rules.js';
import {modelNoteMedia} from '../public/core/model-notes.js';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { validateProject, LIMITS } from '../public/core/operations.js';
import { compactProject } from '../public/core/resources.js';
import { extensionAssetIds, rewriteExtensionAssetIds } from '../public/core/extension-resource.js';
import { serializeMermaid } from '../public/core/graph.js';
import { pageToMarkdown } from '../public/core/wiki-markdown.js';
import { safeUrl } from '../public/core/wiki-url.js';
import { MEDIA_LIMITS } from './media.js';
import { BackupError, safeRoot, openRelativeFile, fileChunks, verifyProjectAssetFile } from './backup-files.js';
import { PROJECT_ASSET_MIME_EXTENSIONS, PROJECT_BACKUP_ARCHIVE_BYTES, PROJECT_MEDIA_LIMIT_LABEL, isProjectAssetSize, projectAssetMime } from '../public/core/project-asset-types.js';
import { createZipWriter } from './zip.js';
import { markdownDestinations, rewriteMarkdownDestinations } from './markdown-links.js';
import { smartTableMediaReferences, portableMediaReference, rewriteSmartTableMedia } from '../public/core/smart-document-media.js';
import { archivedRenderingAssetIds, rewriteArchivedRenderingIds } from '../public/core/render-archive.js';
import { materialResourceAssetIds, rewriteMaterialResourceIds } from '../public/core/material-resource.js';
import { boardAssetError, boardAssetIds, rewriteBoardAssetIds } from '../public/core/visual-board.js';

export const BACKUP_FORMAT = 'linkweave-project-backup';
export const BACKUP_VERSION = 1;
export const BACKUP_LIMITS = Object.freeze({ files: 60000, textBytes: 64 * 1024 * 1024, manifestBytes: 32 * 1024 * 1024, projectBytes: LIMITS.projectBytes + 1 });
export const MIME_EXTENSION = PROJECT_ASSET_MIME_EXTENSIONS;
const OWN_ASSET = /^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/assets\/([A-Za-z_][A-Za-z0-9_-]{0,63})$/;

function tooLarge(message = '备份内容超过大小或文件数量限制') { return new BackupError(413, 'BACKUP_TOO_LARGE', message); }

/** Every authored block that can reference media, including optional legacy homes. */
export function* projectContentBlocks(project) {
  for (const page of project.pages ?? []) yield* page.blocks ?? [];
  for (const module of project.home?.modules ?? []) if (module.type === 'content' && module.block) yield module.block;
}

/** Collect active Markdown media/link destinations and structured media, never fetch remote URLs. */
export function collectMediaReferences(project) {
  project=withArchivedBodies(project);
  const richReferences = new Set(smartTableMediaReferences(project));
  const urls = new Set(richReferences);
  for (const id of archivedRenderingAssetIds(project)) urls.add(`/api/projects/${project.id}/assets/${id}`);
  for (const id of materialResourceAssetIds(project)) urls.add(`/api/projects/${project.id}/assets/${id}`);
  for (const id of boardAssetIds(project)) urls.add(`/api/projects/${project.id}/assets/${id}`);
  for (const id of extensionAssetIds(project)) urls.add(`/api/projects/${project.id}/assets/${id}`);
  for (const block of projectContentBlocks(project)) {
    if (block.url) urls.add(block.url);
    for (const file of modelNoteMedia(block)) urls.add(file.url);
    if (['markdown', 'callout'].includes(block.type)) for (const url of markdownDestinations(block.content)) urls.add(url);
  }
  const local = []; const external = [];
  for (const original of urls) {
    const rich = richReferences.has(original);
    const url = rich ? original : safeUrl(original, { image: true });
    if (!url) continue;
    if (/^https?:\/\//i.test(url)) { external.push({ url, reason: 'external-http' }); continue; }
    const target = portableMediaReference(original,{rich});
    if (target) local.push({original,url,...target});
  }
  return { local, external };
}

export function rewriteProjectMedia(project, mapping, assetIds = new Map()) {
  const result = structuredClone(withArchivedBodies(project));
  rewriteExtensionAssetIds(result, assetIds);
  rewriteSmartTableMedia(result, mapping);
  rewriteArchivedRenderingIds(result, assetIds);
  rewriteMaterialResourceIds(result, assetIds);
  rewriteBoardAssetIds(result, assetIds);
  for (const block of projectContentBlocks(result)) {
    if (mapping.has(block.url)) block.url = mapping.get(block.url);
    for (const file of modelNoteMedia(block)) if (mapping.has(file.url)) file.url = mapping.get(file.url);
    if (['markdown', 'callout'].includes(block.type)) block.content = rewriteMarkdownDestinations(block.content, mapping);
    if (assetIds.has(block.assetId)) block.assetId = assetIds.get(block.assetId);
    const url = OWN_ASSET.exec((block.url || '').split(/[?#]/, 1)[0]);
    if (['image', 'video', 'pdf', 'model'].includes(block.type) && url) block.assetId = url[2];
  }
  return repackArchives(project,result);
}

async function checkedMedia(file, mime, size) {
  try {
    if (file.info.size !== size || !isProjectAssetSize(mime, size)) throw tooLarge('媒体大小无效或超过该格式的文件上限');
    if (!await verifyProjectAssetFile(file.handle, size, mime)) throw new BackupError(409, 'BACKUP_MEDIA_INVALID', '媒体内容与文件格式不匹配，备份未生成');
    return file;
  } catch (error) { await file.handle.close(); throw error; }
}

function readme(project, externalCount) {
  return `# LinkWeave project backup\n\n项目：${project.name}\n\n项目 ID：${project.id}；已保存修订：${project.revision}\n\n` +
    '## 文件说明\n\n- project.json：完整、原始的项目数据，保留首页模块、页面与最后修改人、归档状态、布局、图表与连接点；媒体地址保留服务器原路径，供恢复工具重建引用。\n' +
    (project.aiRules ? '- AI_RULES.json 是项目 AI 写入规则的可读副本。请在工程内导入和修改规则。\n' : '') +
    '- pages/：方便阅读和编辑的 Markdown，媒体与图表使用相对路径。图表块链接到 diagrams/，避免反复嵌入同一图表。页面链接指向其他 Markdown；原有双括号 Wiki 链接保留。\n' +
    '- diagrams/：每张图的 Mermaid 源码，图形模式带布局和连接点元数据。\n' +
    '- media/：本项目已上传媒体（包括尚未引用的文件）以及首页和页面引用的内置媒体；原文件名见 manifest.json。\n' +
    '- manifest.json：格式版本、项目修订、各文件大小与 SHA-256、媒体映射和外部地址。manifest 本身不列入其校验清单。\n\n' +
    `外部 HTTP(S) 地址：${externalCount} 条。服务器不会抓取这些文件；它们仍依赖原地址，详见 externalReferences。此 ZIP 不含其他项目、密码摘要、登录令牌或操作历史。\n\n` +
    '## 在浏览器导入\n\n在络简的侧栏选择“导入项目 ZIP”，上传此压缩包、核对内容并选择访问方式（密码保护、免密预览或完全免密），即可恢复为新项目；无需先解压或停服。首页、页面、作者、图表和已打包媒体一并恢复。\n\n## 离线恢复到服务器\n\n1. 将 ZIP 解压到一个空目录，保留目录结构。\n2. 停止使用目标 data 目录的络简服务。\n3. 在络简 v1.6 或兼容版本目录执行：\n\n```sh\nnode scripts/restore-backup.mjs --source /path/to/extracted-backup --data-dir /path/to/data\n```\n\n工具会隐藏输入新的编辑密码，检查每个文件的大小与 SHA-256，并创建新项目码；不会覆盖原项目。首页模块、页面、图表和块 ID 及最后修改人保留，媒体 ID 和服务器路径会自动重建。恢复后需用新项目码和新密码加入。旧阅读密码不再有效，可用新编辑密码选择阅读身份。\n\n自动化可使用 --password-stdin 从标准输入传入一行新密码；不要把密码写在命令参数或备份文件中。\n\n清单校验用于发现损坏，不是数字签名。仅恢复可信来源。此包是可恢复的数据和 Markdown，不含完整离线网站或服务器程序。\n';
}

/** Build privately before setting HTTP headers: a missing file never becomes a successful partial backup. */
export async function prepareProjectBackup({ snapshot, media, publicDir, appVersion }) {
  const project = validateProject(snapshot.project,{compact:true});
  const references = collectMediaReferences(project);
  const pinnedAssets = new Map(snapshot.assets.map(asset => [asset.id,asset]));
  const assets = snapshot.assets.map(asset => ({ id: asset.id, kind: 'project', name: asset.name, mime: asset.mime, size: asset.size, sourceUrl: asset.url, path: `media/${asset.id}.${MIME_EXTENSION[asset.mime]}` }));
  const byUrl = new Map(assets.map(asset => [asset.sourceUrl, asset]));
  const portableMapping = new Map(assets.map(asset => [asset.sourceUrl, `../${asset.path}`]));
  const bundled = new Map();
  let mediaBytes = assets.reduce((sum, asset) => sum + asset.size, 0);
  const publicRoot = references.local.some(ref => ref.pathname.startsWith('/assets/')) ? await safeRoot(publicDir) : null;
  for (const ref of references.local) {
    if (ref.localAssetId) throw new BackupError(409, 'BACKUP_MEDIA_MISSING', '智能表格引用了浏览器本地媒体，服务器无法将该文件加入备份');
    const owned = OWN_ASSET.exec(ref.pathname);
    if (owned && owned[1] !== project.id) throw new BackupError(409, 'BACKUP_FOREIGN_MEDIA', '页面引用了其他项目的受保护媒体。请先将这些媒体上传到当前项目再完整下载');
    let asset = byUrl.get(ref.pathname);
    if (!asset && owned) throw new BackupError(409, 'BACKUP_MEDIA_MISSING', `页面引用的媒体 ${owned[2]} 不存在，备份未生成`);
    if (!asset && ref.pathname.startsWith('/assets/')) {
      const mime = projectAssetMime(ref.pathname);
      if (!mime) throw new BackupError(409, 'BACKUP_MEDIA_INVALID', '页面引用的内置媒体格式不受支持');
      let file;
      try { file = await openRelativeFile(publicRoot, ref.pathname.slice(1), MEDIA_LIMITS.fileBytes); }
      catch (error) { if (error.code === 'ENOENT') throw new BackupError(409, 'BACKUP_MEDIA_MISSING', `页面引用的内置媒体 ${ref.pathname} 不存在`); throw error; }
      const size = file.info.size;
      await file.handle.close();
      const id = `bundle_${createHash('sha256').update(ref.pathname).digest('hex').slice(0, 32)}`;
      asset = { id, kind: 'bundled', name: path.posix.basename(ref.pathname), mime, size, sourceUrl: ref.pathname, path: `media/${id}.${MIME_EXTENSION[mime]}` };
      assets.push(asset); bundled.set(id, ref.pathname.slice(1)); byUrl.set(ref.pathname, asset); mediaBytes += size;
    }
    portableMapping.set(ref.original, `../${asset.path}${ref.suffix}`); portableMapping.set(ref.url, `../${asset.path}${ref.suffix}`); portableMapping.set(ref.pathname, `../${asset.path}`);
  }
  for (const block of projectContentBlocks(project)) {
    if (['image', 'video', 'pdf', 'model'].includes(block.type) && block.assetId && !block.url && !assets.some(asset => asset.id === block.assetId)) throw new BackupError(409, 'BACKUP_MEDIA_MISSING', `内容块引用的媒体 ${block.assetId} 不存在`);
  }
  const boardError = boardAssetError(project, id => pinnedAssets.get(id));
  if (boardError) throw new BackupError(409, 'BACKUP_MEDIA_INVALID', boardError);
  if (mediaBytes > MEDIA_LIMITS.projectBytes || assets.length + project.pages.length + project.documents.length + (project.aiRules ? 4 : 3) > BACKUP_LIMITS.files) throw tooLarge(`媒体总量超过 ${PROJECT_MEDIA_LIMIT_LABEL} 或备份文件数量超过限制`);
  const directory = await mkdtemp(path.join(tmpdir(), 'linkweave-export-'));
  const filePath = path.join(directory, 'project.zip');
  let handle;
  const cleanup = () => rm(directory, { recursive: true, force: true });
  try {
    handle = await open(filePath, 'wx', 0o600);
    const zip = createZipWriter(handle, { maxBytes: PROJECT_BACKUP_ARCHIVE_BYTES, maxFiles: BACKUP_LIMITS.files });
    const files = []; let textBytes = 0;
    async function addText(name, text) {
      textBytes += Buffer.byteLength(text);
      if (textBytes > BACKUP_LIMITS.textBytes) throw tooLarge('导出的文本总量超过 64 MiB');
      files.push(await zip.add(name, text));
    }
    await addText('project.json', `${JSON.stringify(compactProject(project))}\n`);
    if (project.aiRules) await addText(AI_RULES_FILE, aiRulesFileText(project.aiRules));
    for (const page of project.pages) portableMapping.set(`#/page/${page.id}`, `${page.id}.md`);
    for (const page of project.pages) {
      const markdown = pageToMarkdown(page,project,{
        archive:true,rewriteLinks:body=>rewriteMarkdownDestinations(body,portableMapping)
      });
      await addText(`pages/${page.id}.md`, markdown);
    }
    for (const doc of project.documents) await addText(`diagrams/${doc.id}.mmd`, doc.mode === 'text' ? doc.source : `${serializeMermaid(doc.graph)}\n`);
    await addText('README.md', readme(project, references.external.length));
    for (const asset of assets) {
      const file = await checkedMedia(asset.kind === 'project' ? await media.openAsset(project.id, pinnedAssets.get(asset.id)) : await openRelativeFile(publicRoot, bundled.get(asset.id), MEDIA_LIMITS.fileBytes), asset.mime, asset.size);
      let entry;
      try { entry = await zip.add(asset.path, fileChunks(file), asset.size); }
      finally { await file.handle.close(); } // Also close if a ZIP header write fails before iteration starts.
      files.push(entry);
    }
    const manifest = { format: BACKUP_FORMAT, version: BACKUP_VERSION, appVersion, exportedAt: new Date().toISOString(), projectId: project.id, revision: project.revision, files, assets, externalReferences: references.external };
    const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
    if (Buffer.byteLength(manifestText) > BACKUP_LIMITS.manifestBytes) throw tooLarge('备份清单超过 32 MiB');
    await zip.add('manifest.json', manifestText);
    const size = await zip.finish(); await handle.close(); handle = null;
    return { filePath, size, filename: `linkweave-${project.id}-r${project.revision}.zip`, revision: project.revision, cleanup };
  } catch (error) { await handle?.close(); await cleanup(); throw error; }
}

export async function sendProjectBackup(backup, response, authorize = () => {}) {
  let handle;
  try {
    if (response.destroyed) return;
    handle = await open(backup.filePath, 'r');
    authorize();
    response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': backup.size, 'Content-Disposition': `attachment; filename="${backup.filename}"`, 'Cache-Control': 'private, no-store' });
    await pipeline(handle.createReadStream({ autoClose: false }), response);
  } finally { await handle?.close(); await backup.cleanup(); }
}
