#!/usr/bin/env node
/** Create a clean source or portable runtime archive. */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyDwgVendor } from './vendor-dwg.mjs';
import { bundleAcme } from './bundle-acme.mjs';
import { bundledAdminAssets } from './admin-assets.mjs';
import { APP_VERSION } from '../public/core/app-version.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const outputFlag = args.indexOf('--output');
const profileFlag = args.indexOf('--profile');
const profile = profileFlag < 0 ? 'release' : args[profileFlag + 1];
const prefix = profile === 'source' ? 'LuojianSource' : 'LuojianWorkspace';
const suffix = profile === 'source' ? 'source' : profile === 'runtime' ? 'runtime' : 'LAN';
const output = resolve(outputFlag >= 0 ? args[outputFlag + 1] || '' : join(root, '..', `LuojianWorkspace_v${APP_VERSION}_${suffix}.zip`));
const asPosix = value => value.split(sep).join('/');
const skippedDirectories = new Set(['.git', '.svn', '.hg', '.cache', '.venv', '.tls', '__pycache__', 'test-data', 'test-results', 'playwright-report', 'coverage']);
const rootFiles = new Set(['remote-admin.cmd', '.dockerignore', '.gitattributes', '.gitignore', 'AGENTS.md', 'compose.https.yaml', 'compose.yaml',
  'Dockerfile', 'LICENSE', 'package-lock.json', 'package.json', 'README.md', 'manage-server.ps1', 'repair-lan.cmd','diagnose-lan.cmd','enable-lan-ip.cmd','setup-browser.cmd','start.bat', 'stop.bat', 'start-lan.bat', 'start.sh', 'THIRD_PARTY_NOTICES.md']);
const sourceDirectories = new Set(['docs', 'examples', 'public', 'scripts', 'server', 'tests', 'third-party']);
const runtimeScripts = new Set(['scripts/maintenance-accounts.mjs','scripts/controller-host.mjs','scripts/admin-assets.mjs','scripts/remote-admin.mjs','scripts/app-update.mjs','scripts/remote-admin.ps1',
  'scripts/admin/maintenance.js','scripts/server-admin.mjs','scripts/wps-admin.mjs','scripts/wps-admin.ps1','scripts/admin/management.js',
  'scripts/configure-service.ps1','scripts/configure-wps.ps1','scripts/service-storage.ps1','scripts/service-runtime.ps1',
  'scripts/lan-check.mjs','scripts/lan-policy.mjs','scripts/lan-access.mjs','scripts/repair-lan.mjs','scripts/LanCertificateProbe.cs','scripts/connect-browser.ps1','scripts/allow-lan.ps1',
  'scripts/lan-ip.mjs','scripts/diagnose-lan.ps1','scripts/lan-target.ps1','scripts/lan-subnet.ps1',
  'scripts/admin/index.html','scripts/admin/admin.css','scripts/admin/admin.js','scripts/windows-service.ps1','scripts/LuojianService.cs','scripts/restore-backup.mjs', 'scripts/wps-dbsheet-snapshot.mjs','scripts/wps-preflight.mjs',
  'scripts/lan-https.mjs', 'scripts/export-lan-client.mjs','scripts/device-launcher.mjs', 'scripts/lan-load-check.mjs','scripts/benchmark-live.mjs','scripts/benchmark-collaboration.mjs']);
const deploymentCertificates = /\.(?:pem|key|crt|cer|pfx|p12|p7b|jks|keystore)$/i;
const configuredCertificateFiles = new Set([process.env.WENSHU_TLS_CERT, process.env.WENSHU_TLS_KEY].filter(Boolean).map(file => resolve(file)));
const dataReadme = '# 项目数据\n\n首次创建共享项目后，服务端在此保存项目 JSON、备份与 assets 媒体文件。\n发行包不含任何现有项目、密码散列、登录令牌或用户数据。\n备份前停止服务并复制整个 data 目录；不要让两个服务实例同时写同一目录。\n也可使用 DATA_DIR 环境变量指定其他位置。\n';

async function json(path) { return JSON.parse(await readFile(path, 'utf8')); }
async function hash(path) { return createHash('sha256').update(await readFile(path)).digest('hex'); }

const addressDataPath = 'public/vendor/address-regions';

async function validateAddressDirectory() {
  const directory = join(root, addressDataPath);
  const manifest = await json(join(directory, 'MANIFEST.json'));
  const { source, files } = manifest;
  if (manifest.format !== 'wenshu-address-regions' || manifest.version !== 1 || source?.name !== 'real-china-division'
      || source.version !== '0.3.0' || source.license !== 'CC-BY-4.0'
      || source.sha256 !== 'd5b7233644b0e1620b79f08795f17506a30748f7ddb99a5f8b6443f4c8649192'
      || !files?.['provinces.json']) {
    throw new Error('地址目录版本、许可或根清单不完整。');
  }
  const paths = await collect(directory);
  const shards = paths.filter(path => path.endsWith('.json') && path !== 'MANIFEST.json');
  if (shards.length !== Object.keys(files).length || shards.some(path => !Object.hasOwn(files, path))) {
    throw new Error('地址目录实际分片与清单不一致。');
  }
  for (const path of shards) {
    const entry = files[path];
    if (!/^(?:provinces\.json|provinces\/\d{2}\.json|villages\/\d{4}\.json)$/.test(path)
        || !Number.isSafeInteger(entry?.bytes) || entry.bytes <= 0 || !/^[a-f0-9]{64}$/.test(entry.sha256)
        || (await stat(join(directory, path))).size !== entry.bytes || await hash(join(directory, path)) !== entry.sha256) {
      throw new Error(`地址目录分片校验失败：${path}`);
    }
  }
  return { version: source.version, license: source.license };
}

async function collect(directory, relativeDirectory = '', projectTree = false) {
  const files = [];
  for (const item of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(directory, item.name);
    const relativePath = asPosix(join(relativeDirectory, item.name));
    if (projectTree && !relativeDirectory && !sourceDirectories.has(item.name) && !rootFiles.has(item.name)) continue;
    if (skippedDirectories.has(item.name) || /^\.(?:vendor-build-|dwg-old-|tmp-|scratch|dbg)/i.test(item.name)) continue;
    if (projectTree && relativeDirectory === 'scripts' && /^(?:board-debug(?:-.+)?|page-console-diag)\.mjs$/i.test(item.name)) continue;
    if (projectTree && relativeDirectory === 'scripts/dwg-preview' && ['bin','obj'].includes(item.name)) continue;
    if (/^\.env(?:\.|$)/.test(item.name) && item.name !== '.env.example') continue;
    if (deploymentCertificates.test(item.name) || configuredCertificateFiles.has(path)) continue;
    if (['.DS_Store', 'Thumbs.db', 'desktop.ini'].includes(item.name) || /\.(?:zip|tgz|log|tmp|bak|swp|orig)$/i.test(item.name) || item.name.endsWith('~')) continue;
    if (item.isSymbolicLink()) throw new Error(`不打包符号链接，请检查：${relativePath}`);
    if (item.isDirectory()) files.push(...await collect(path, relativePath, projectTree));
    else if (item.isFile()) files.push(relativePath);
  }
  return files;
}

async function validateGpuToolchains() {
  const directory = join(root, 'public/vendor/gpu-toolchains');
  const manifest = await json(join(directory, 'MANIFEST.json'));
  const paths = (await collect(directory)).filter(path => path !== 'MANIFEST.json');
  if (!manifest.files || paths.length !== Object.keys(manifest.files).length) throw new Error('GPU 编译工具链清单不完整。');
  for (const path of paths) {
    const entry = manifest.files[path];
    if (!entry || !Number.isSafeInteger(entry.bytes) || (await stat(join(directory, path))).size !== entry.bytes
      || await hash(join(directory, path)) !== entry.sha256) throw new Error('GPU 编译工具链校验失败：'+path);
  }
}

async function validateRelease() {
  const required = [
    'public/access-entry.js','public/core/project-capabilities.js','public/core/ai-rules.js','public/core/ai-audit.js','public/core/project-duplicates.js','server/ai-rules.js',
    'public/project-ai-checks.js','public/project-ai-rules-ui.js','public/project-ai-rules.css','public/project-ai-write.js',
    'server/browser-sessions.js','scripts/admin-assets.mjs','server/duckdns.js','server/duckdns-provider.js','server/acme.cjs',
    'public/computer-name.js','server/local-profile.js','server/device-profile.js','public/core/board-automation.js',
    'public/core/markdown-transfer.js','public/core/external-markdown.js','public/core/markdown-resource.js','public/markdown-files.js','docs/MARKDOWN.md',
    'public/image-preview.js','public/image-preview.css','public/document-preview-zoom.js',
    'examples/AI_RULES.json','examples/smart-tasks.wenshu-smart-table.json','examples/views-demo.wenshu-sheet.json','docs/V1.20_GUIDE.md','docs/WPS_DBSHEET_SNAPSHOT.md','docs/V1.19_GUIDE.md','docs/V1.18_GUIDE.md','docs/V1.17_GUIDE.md','docs/V1.16_GUIDE.md',
    'public/wps-login.js','public/wps-login.css','public/wps-auth-complete.html','public/wps-auth-complete.js','public/core/workspace-origin.js',
    'public/permissions/wps-permissions.js','public/permissions/wps-access-picker.js','public/permissions/wps-access-picker.css','scripts/admin/management.js','scripts/wps-admin.ps1','scripts/wps-admin.mjs','server/runtime-activity.js','server/wps-admin-access.js','server/wps-project-directory.js',
    'server/wps-auth.js','server/wps-avatar.js','server/wps-policy.js','server/wps-oauth-client.js','server/wps-department-directory.js','server/wps-cloud-files.js','server/wps-cloud-dbsheet.js',
    'server/wps-collaboration-messages.js','server/smart-button-messages.js','server/smart-button-airscripts.js','server/smart-button-delays.js','docs/WPS_LOGIN.md',
    'public/core/wps-dbsheet-import.js','public/core/wps-dbsheet-fields.js','public/core/wps-dbsheet-views.js','public/core/wps-dbsheet-relations.js','public/core/wps-dbsheet-auto-number.js','scripts/wps-dbsheet-snapshot.mjs','scripts/wps-preflight.mjs',
    'public/core/smart-document.js','public/core/smart-document-query.js','public/core/smart-document-page-link.js','public/core/smart-document-relation-sources.js','public/core/smart-document-wps-source.js','public/core/smart-document-import-links.js','public/core/smart-document-formula.js','public/core/smart-document-tenure.js','public/core/smart-document-duplicate-mark.js','public/core/smart-document-accumulation.js',
    'public/core/smart-document-workdays.js',
    'public/core/smart-document-address.js','public/core/smart-document-address-directory.js','scripts/vendor-address-regions.mjs',
    'public/smart-document-address-controls.js','public/smart-document-address-settings.js','public/smart-document-address.css',
    `${addressDataPath}/provinces.json`,`${addressDataPath}/MANIFEST.json`,`${addressDataPath}/NOTICE.txt`,
    'public/vendor/licenses/real-china-division@0.3.0/DATA-LICENSE.md',
    'public/smart-document-editor.js','public/smart-document-editor-state.js','public/smart-document-editor.css',
    'public/pdf-block.js','public/pdf-block.css','public/pdf-reader.js','public/pdf-reader.css','public/pdf-attachment-bookmarks.js',
    'public/pdf-attachment-preview.js','public/pdf-attachment-find.js','public/pdf-attachment-highlight.js','scripts/vendor-pdfjs.mjs',
    'public/ofd-attachment-preview.js','scripts/vendor-ofd.mjs',
    'public/dwg-attachment-preview.js','public/dwg-attachment-worker.js','public/core/project-asset-dwg.js',
    'scripts/dwg-preview/DwgPreview.csproj','scripts/dwg-preview/Program.cs','scripts/vendor-dwg.mjs',
    'public/smart-document-toolbar.js','public/smart-document-batch.js','public/smart-document-field-settings.js','public/smart-document-field-settings.css','public/smart-document-person-filter.js',
    'public/core/smart-document-temporal-range.js','public/core/smart-document-field-range.js','public/core/smart-document-numeric-range.js',
    'public/smart-document-temporal-range-settings.js','public/smart-document-numeric-range-settings.js','public/smart-document-field-validation.js',
    'public/smart-document-date-interval-settings.js',
    'public/core/smart-document-progress.js','public/smart-document-progress-settings.js',
    'public/smart-document-field-popup.js','public/smart-document-watermark-settings.js','public/core/smart-document-attachment-watermark.js','public/smart-document-wps-cloud-picker.js','public/smart-document-wps-relation-reader.js',
    'public/core/smart-document-field-templates.js','public/core/smart-document-department.js','public/smart-document-department-controls.js','public/smart-document-department-settings.js',
    'public/core/smart-document-person-info.js','public/core/smart-document-person-info-runtime.js','public/smart-document-person-info-reader.js',
    'public/core/smart-document-invoice-xml.js','public/core/smart-document-transform.js','public/smart-document-transform-settings.js','public/core/smart-document-chinese-number.js',
    'public/core/smart-document-numeric-tools.js','public/core/smart-document-field-compare.js','public/core/smart-document-date-parse.js',
    'public/core/smart-document-invoice.js','public/core/smart-document-ocr.js','public/core/smart-document-extraction.js',
    'public/core/smart-document-id-card-extract.js',
    'public/smart-form.html','public/smart-form-fill.js','public/smart-form-fill.css','public/smart-form-barcode.js','public/smart-form-record-link.js','public/core/smart-form-outputs.js',
    'public/smart-form-attachment.js','public/smart-attachment-camera.js',
    'server/smart-form-publication.js','server/smart-form-routes.js','server/smart-form-state.js','server/smart-form-upload.js','server/smart-form-manual-links.js',
    'public/core/smart-document-automation-events.js','public/smart-document-notifications.js','public/smart-document-notifications.css','server/smart-notifications.js','server/smart-notification-wps.js',
    'public/smart-document-condition-input.js','public/smart-document-date-values.js','public/smart-document-button-text-values.js',
    'public/smart-document-rich-text-mentions.js','public/smart-document-rich-text-autosave.js',
    'public/smart-document-attachment-batch.js','public/smart-document-button-flow.js','public/smart-document-button-airscripts.js','public/smart-document-button-value-picker.js','public/smart-document-button-record-scope.js','public/smart-document-button-find.js','public/smart-document-button-condition-value.js',
    'public/smart-document-page-picker.js','public/smart-document-page-picker.css','public/smart-document-page-link.css','public/smart-document-grid-edge.css','public/smart-document-field-groups.js','public/smart-document-header-colors.js','public/smart-document-choice-cells.js','public/smart-document-choice-cells.css','public/smart-document-panels.js','public/smart-document-render.js','public/smart-document-view.js',
    'public/smart-document-convert.js','public/smart-document-convert.css','public/smart-document-creation.js','public/typed-smart-document.js',
    'public/spreadsheet-workspace.js','public/spreadsheet-smart-view.js',
    'docs/V1.15_GUIDE.md','docs/SPREADSHEET_VIEWS.md','docs/SMART_TABLES.md','docs/VALIDATION.md',
    'public/core/spreadsheet-views.js','public/core/spreadsheet-view-data.js','public/core/spreadsheet-chart-options.js',
    'public/core/smart-table.js','public/core/smart-table-schema.js','public/core/trash.js','public/trash-actions.js',
    'public/smart-table-editor.js','public/smart-table-editor.css','public/spreadsheet-data-view.js','public/spreadsheet-floating.js',
    'public/spreadsheet-views-editor.js','public/spreadsheet-views.css','public/spreadsheet-preview-controller.js',
    'public/core/spreadsheet-formula-preview.js','public/spreadsheet-formula-preview.js','scripts/univer-formula-runtime.js','scripts/univer-formula-preview-entry.js',
    'scripts/benchmark-live.mjs','scripts/benchmark-collaboration.mjs','server/collaboration-updates.js','public/core/collaboration-updates.js','public/core/board-video.js',
    'server/live-edits.js','server/live-journal.js','public/model-review.js','public/model-projection.js','public/core/model-notes.js',
    'public/model-space.js','public/model-ruler.js','public/board/board-text.js',
    'public/core/board-query.js','public/board/board-tags.js','public/board/board-ink.js','public/board/board-ink-worker.js',
    'public/board/board-video-preview.js','public/board/board-video-player.js',
    'scripts/maya-entry.js','public/maya-worker.js','public/maya-preview.js','public/vendor/three/maya.js',
    'public/vendor/licenses/_rodeo.build_maya@0.1.1/LICENSE-MIT','public/vendor/licenses/_rodeo.build_maya@0.1.1/LICENSE-APACHE',
    'public/vendor/licenses/_rodeo.build_maya@0.1.1/NOTICES.md','docs/MODEL_ANNOTATIONS.md','docs/PAGE_EDITING.md',
    'scripts/model-entry.js','public/model-view.js','docs/MODEL_PREVIEW.md','public/vendor/three/model.js','public/vendor/licenses/three@0.183.2/LICENSE',
    'scripts/vendor-echarts.mjs','public/vendor/echarts/echarts.js','public/vendor/echarts/echarts.js.LEGAL.txt','public/vendor/echarts/NOTICE.txt','public/vendor/echarts/MANIFEST.json',
    'public/vendor/univer/formula-preview.js','public/vendor/univer/formula-preview.js.LEGAL.txt',
    'public/vendor/licenses/echarts@6.0.0/LICENSE','public/vendor/licenses/echarts@6.0.0/NOTICE','public/vendor/licenses/zrender@6.0.0/LICENSE',
    'public/page-icon.js','public/core/page-icon.js','public/project-access-ui.js','public/project-access.js','public/project-access-fields.js','server/project-access.js',
    'public/core/spreadsheet-native.js','public/core/spreadsheet-adapter.js','scripts/vendor-univer.mjs','scripts/univer-entry.js',
    'public/spreadsheet-basic-editor.js','public/spreadsheet-editor.css','public/spreadsheet-frame.html','public/spreadsheet-frame.js','public/spreadsheet-frame.css','public/spreadsheet-session.js',
    'public/vendor/univer/univer.js','public/vendor/univer/univer.css','public/vendor/univer/MANIFEST.json',
    'public/vendor/univer/univer.js.LEGAL.txt','public/vendor/univer/NOTICE.txt','public/vendor/licenses/_univerjs_protocol@1.3.1/LICENSE','public/vendor/licenses/_univerjs_protocol@1.3.1/NOTICE',
    'docs/V1.14_GUIDE.md','docs/ACCESS.md','docs/SPREADSHEETS.md',
    'public/page-edit-context.js','public/diagram-navigation.js','public/clipboard.js','docs/V1.13_GUIDE.md',
    'public/theme.html','public/theme-editor.js','public/theme-editor.css','public/theme-runtime.js','public/theme.css','public/core/theme.js','public/core/theme-editor.js',
    'public/themes/default.json','public/themes/light-blue.json','public/themes/dark.json','public/themes/theme-v1.schema.json','public/themes/THEMES.md','docs/THEMES.md',
    'public/core/typed-pages.js','public/typed-page-editor.js','public/typed-page.css','public/home-placement.js',
    'public/core/component-size.js','public/component-resize.js','public/component-resize.css','public/context-menu.js','public/context-menu.css','docs/V1.12_GUIDE.md',
    'public/core/resources.js','public/resource-page.js','public/resource-page.css','public/resource-import.js','public/resource-drag.js','public/resource-modal.js','public/resource-intent.js','docs/V1.11_GUIDE.md',
    'public/core/graph-appearance.js','public/core/generated-graph-layout.js','public/core/xmind-layout.js','docs/V1.10_GUIDE.md','docs/V1.10_DESIGN.md',
    'public/resource-access.js','public/resource-access.css','public/resource-actions.js','public/resource-library.js','public/resource-library.css','public/core/resource-index.js',
    'public/component-palette.js','public/component-palette.css','public/core/block-placement.js','public/graph-resource-access.js','docs/V1.9_GUIDE.md','docs/V1.9_DESIGN.md',
    'public/workspace-navigation.css','public/interactive-pages.js','public/wiki-smart-text.js',
    'public/gpu-case-media.js','public/gpu-live-input.js','server/gpu-shadertoy-media.js','public/gpu-case-compiler.js','public/gpu-compiler-worker.js','public/vendor/gpu-toolchains/MANIFEST.json','public/gpu-autoplay.js','public/core/gpu-case.js','public/gpu-case-runtime.js','public/webgl-view.js','public/webgl-editor.js','public/webgl-draft.js','public/webgl-code.js','public/webgl-split.js','public/webgl-examples.js','public/webgl-runtime.html','public/webgl-runtime.js','public/webgl.css',
    'docs/MATERIALS.md','server/rendering-plugins.js','public/core/render-archive.js',
    'public/material-workspace.js','public/material-editor.js','public/material-editor.css','public/material-preview.js','public/material-compiler.js','public/material-parameter-worker.js','public/material-preview-scene.js','public/material-assets.js','public/material-view.js','public/rendering-editor.js','public/core/material-resource.js','public/core/material-graph.js',
    'public/local-projects.js','public/local-project-folders.js','public/local-discovery-ui.js','public/local-media.js','public/local-project-images.js','public/local-image-worker.js','public/project-manager.js','public/project-manager.css','public/project-transfer.js','public/project-navigation.js','public/project-automation.js',
    'public/core/portable-archive.js','public/core/media-markdown.js','server/project-lifecycle.js','server/recycle.js','server/recycle-admin.js','server/rich-content-api.js',
    'public/core/spreadsheet.js','public/core/spreadsheet-formula.js','public/core/spreadsheet-edit.js','public/core/spreadsheet-archive.js','public/core/rich-operations.js',
    'public/spreadsheet-view.js','public/spreadsheet-editor.js','public/spreadsheet-io.js','public/spreadsheet-worker.js','public/spreadsheet.css',
    'public/smart-document-print-excel.js','public/smart-document-print-word.js',
    'public/docx-attachment-preview.js','public/rtf-attachment-preview.js','public/pptx-attachment-preview.js','public/legacy-ppt-attachment-preview.js','public/dxf-attachment-preview.js','public/document-preview-zoom.js',
    'public/zip-attachment-preview.js',
    'public/core/project-asset-cfb.js','public/core/project-asset-ppt.js','public/core/project-asset-doc.js','public/core/project-asset-dxf.js','public/core/project-asset-rtf.js',
    'public/core/formula.js','public/core/plot.js','public/core/plot-session.js','public/plot-view.js','public/plot-editor.js','public/plot.css',
    'public/vendor/spreadsheet/xlsx.mjs','public/vendor/spreadsheet/cpexcel.full.mjs','public/vendor/spreadsheet/LICENSE','third-party/sheetjs-0.20.3/manifest.json',
    'scripts/vendor-spreadsheet.mjs','docs/V1.7_LOCAL_PROJECTS.md','docs/V1.7_GUIDE.md','docs/V1.7_DESIGN.md','docs/V1.7_PLAN.md',
    'public/core/mindmap.js', 'public/core/mindmap-limits.js', 'public/core/mindmap-markup.js', 'public/core/mindmap-zip.js', 'public/core/mindmap-deflate.js',
    'public/core/mindmap-import.js', 'public/mindmap-operations.js', 'public/workspace-context.js', 'public/wiki-editor-preview.js', 'server/mindmap-api.js',
    'docs/MINDMAP_FORMATS.md', 'docs/V1.6_DESIGN.md', 'docs/V1.6_PLAN.md',
    'server/automation-api.js', 'server/automation-actions.js', 'server/openapi.js', 'server/page-renderer.js', 'server/render-cdp.js',
    'server/ai-api.js', 'server/ai-oauth.js', 'server/ai-state.js', 'server/ai-tools.js', 'server/ai-action-policy.js', 'server/action-preparation.js', 'docs/PROJECT_AI.md',
    'public/ai-consent.html', 'public/ai-consent.js', 'public/ai-consent.css', 'public/core/project-link.js',
    'public/automation-actions.js', 'public/automation-session.js', 'public/graph-automation.js', 'public/wiki-automation.js', 'public/wiki-frame.js',
    'public/ai-render.html', 'public/ai-render.js', 'public/ai-render.css', 'public/api-docs.html', 'public/api-docs.js', 'public/api-docs.css',
    'public/fonts.css', 'public/assets/fonts/NotoSansSC.ttf', 'public/assets/fonts/OFL.txt', 'public/assets/fonts/SOURCES.json', 'public/assets/fonts/NotoColorEmoji.ttf', 'public/assets/fonts/NotoColorEmoji-OFL.txt',
    'docs/AUTOMATION_API.md', 'docs/api/openapi.json', 'docs/api/automation-schema.json', 'docs/api/action-catalog.json',
    'examples/wenshu-client.mjs', 'examples/project-edit.mjs', 'examples/Caddyfile', 'scripts/api-docs.mjs',
    'package.json', 'package-lock.json', 'README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md',
    'scripts/maintenance-accounts.mjs','scripts/controller-host.mjs','server/release-status.js','public/core/flow-sources.js','public/automation-status.js','remote-admin.cmd','docs/REMOTE_UPDATES.md','public/smart-document-ui.js','stop.bat','scripts/windows-service.ps1','scripts/LuojianService.cs','public/profile.js','public/profile.css','docs/AI-INSTALL.md',
    'server/mcp-login.js','public/mcp-login.html','public/mcp-login.js','public/mcp-login.css',
    'start.bat', 'start.sh', 'manage-server.ps1', 'repair-lan.cmd','diagnose-lan.cmd','enable-lan-ip.cmd','setup-browser.cmd', ...runtimeScripts, 'server/windows-local-https.js', 'Dockerfile', 'compose.yaml', 'compose.https.yaml', '.dockerignore',
    'start-lan.bat', 'server/lan-domain.js', 'server/lan-listeners.js', 'scripts/lan-https.mjs',
     'scripts/export-lan-client.mjs','scripts/device-launcher.mjs', 'examples/lan.config.json', 'docs/LAN_DOMAIN.md',
    'server/index.js', 'server/backup.js', 'server/project-imports.js', 'server/zip-reader.js', 'public/project-import.js', 'public/wiki-project-import.js', 'public/core/bounded-cache.js', 'scripts/restore-backup.mjs', 'public/index.html', 'public/graph.html', 'public/wiki.js', 'public/wiki-preview.js', 'public/wiki-home.js', 'public/wiki-home.css', 'public/wiki-tags.js','public/wiki-tags.css','public/core/page-tags.js', 'public/wiki-home-drafts.js', 'public/wiki-copy.js', 'public/core/home.js', 'public/wiki-access.js', 'public/wiki-render.js', 'public/wiki-import.js', 'public/wiki.css', 'public/core/wiki.js', 'public/app.js', 'public/core/graph.js',
    'public/vendor/markdown/marked.esm.js', 'public/vendor/markdown/LICENSE',
    'public/core/markdown-math.js','public/vendor/markdown/math.js','public/vendor/markdown/katex.min.css',
    'public/core/formula-input.js','public/formula-editor.js',
    'docs/PARAGRAPH_AUTHORS.md','public/core/document-authors.js','public/core/paragraph-authors.js','public/author-panel.js','public/author-panel.css',
    'public/wiki-authors.js','public/canvas-author-view.js','public/table-dialog-authors.js','public/table-author-targets.js',
    'public/core/document-archive.js','public/core/archive-codec.js','scripts/vendor-archive.mjs',
    'public/core/operations.js', 'scripts/vendor.mjs', 'scripts/package.mjs',
    'node_modules/ws/package.json', 'node_modules/ws/LICENSE',
    'public/vendor/mermaid/mermaid.esm.min.mjs', 'public/vendor/mermaid/LICENSE',
    'public/vendor/licenses/packages.json', 'public/vendor/VENDOR_MANIFEST.json',
  ];
  for (const name of required) {
    const info = await stat(join(root, name));
    if (!info.isFile() || info.size === 0) throw new Error(`必要文件缺失或为空：${name}`);
  }
  const contractCheck = spawnSync(process.execPath, [join(root, 'scripts/api-docs.mjs'), '--check'], { cwd: root, encoding: 'utf8', windowsHide: true });
  if (contractCheck.error || contractCheck.status !== 0) {
    throw new Error(`离线接口定义与实现不一致，请先执行 npm run api:docs。${contractCheck.error?.message || contractCheck.stderr?.trim() || ''}`);
  }
  const [metadata, ws, vendor, lockfile] = await Promise.all([
    json(join(root, 'package.json')), json(join(root, 'node_modules/ws/package.json')),
    json(join(root, 'public/vendor/VENDOR_MANIFEST.json')), json(join(root, 'package-lock.json')),
  ]);
  if ([metadata.version, lockfile.version, lockfile.packages?.['']?.version].some(version => version !== APP_VERSION)) {
    throw new Error('应用版本、package.json 和锁文件的版本不一致。');
  }
  if (metadata.dependencies?.ws !== ws.version || metadata.dependencies?.mermaid !== vendor.mermaid?.version || metadata.dependencies?.marked !== vendor.marked?.version) {
    throw new Error('package.json 与运行依赖版本不一致；执行 npm ci 和 npm run vendor 后重试。');
  }
  if (vendor.ws?.version !== ws.version || !Array.isArray(vendor.files) || vendor.files.length < 2) {
    throw new Error('vendor 清单不完整或过期；请执行 npm run vendor。');
  }
  if (vendor.math?.katex !== metadata.dependencies.katex || vendor.math?.asciimath !== metadata.dependencies['asciimath-parser']) {
    throw new Error('Markdown 数学公式依赖版本不一致，请执行 npm run vendor');
  }
  const mathCss = await readFile(join(root, 'public/vendor/markdown/katex.min.css'), 'utf8');
  const fonts = [...mathCss.matchAll(/url\(([^)]+)\)/g)].map(m => 'markdown/' + m[1]);
  if (!fonts.length || !['markdown/math.js', 'markdown/katex.min.css', ...fonts].every(path => vendor.files.some(file => file.path === path))) {
    throw new Error('Markdown 数学公式缺少脚本、样式或字体校验记录');
  }
  if(vendor.sheetjs?.version!=='0.20.3')throw new Error('SheetJS vendor 清单缺失或版本不一致');
  if(vendor.univer?.version!=='1.3.1'||vendor.univer?.license!=='Apache-2.0'||metadata.dependencies?.['@univerjs/presets']!==vendor.univer.version)throw new Error('Univer 开源编辑器清单缺失或版本不一致');
  if(!Array.isArray(vendor.univer.plugins)||vendor.univer.plugins.length<7||vendor.univer.plugins.some(name=>metadata.dependencies?.[name]!==vendor.univer.version))throw new Error('Univer 插件版本未锁定或未完整打包');
  if(!Array.isArray(vendor.univer.packages)||vendor.univer.packages.some(item=>item.name?.startsWith('@univerjs-pro/')))throw new Error('Univer 清单包含未允许的商业插件');
  for(const asset of [vendor.univer.entry,vendor.univer.stylesheet,vendor.univer.notice,vendor.univer.formulaPreview])if(!vendor.files.some(file=>file.path===asset))throw new Error('Univer 主程序或样式缺少运行校验记录');
  if(vendor.maya?.version!=='0.1.1'||metadata.dependencies['@rodeo.build/maya']!==vendor.maya.version||
    vendor.maya.entry!=='three/maya.js'||!vendor.files.some(file=>file.path===vendor.maya.entry))throw new Error('Maya 预览组件缺失或版本不一致');
  if(vendor.three?.version!=='0.183.2'||metadata.dependencies.three!==vendor.three.version||!vendor.files.some(file=>file.path==='three/model.js'))throw new Error('三维模型预览依赖缺失或版本不一致');
  if(vendor.echarts?.version!=='6.0.0'||vendor.echarts?.license!=='Apache-2.0'||metadata.dependencies?.echarts!==vendor.echarts.version)throw new Error('ECharts 开源图表清单缺失或版本不一致');
  for(const asset of [vendor.echarts.entry,vendor.echarts.notice,'echarts/MANIFEST.json'])if(!vendor.files.some(file=>file.path===asset))throw new Error('ECharts 文件缺少运行校验记录');
  if(vendor.zxing?.version!=='0.21.3'||vendor.zxing?.license!=='Apache-2.0'||metadata.dependencies?.['@zxing/library']!==vendor.zxing.version)throw new Error('ZXing 条码清单缺失或版本不一致');
  for(const asset of [vendor.zxing.entry,vendor.zxing.notice,'zxing/MANIFEST.json'])if(!vendor.files.some(file=>file.path===asset))throw new Error('ZXing 文件缺少运行校验记录');
  if(vendor.pdfjs?.version!=='6.5.438'||vendor.pdfjs?.license!=='Apache-2.0'||metadata.dependencies?.['pdfjs-dist']!==vendor.pdfjs.version)throw new Error('PDF.js 清单缺失或版本不一致');
  for(const asset of ['pdfjs/pdf.mjs','pdfjs/pdf.worker.mjs','pdfjs/LICENSE'])if(!vendor.files.some(file=>file.path===asset))throw new Error('PDF.js 文件缺少运行校验记录');
  if(vendor.ofd?.version!=='0.3.1'||vendor.ofd?.license!=='MIT'||metadata.dependencies?.['@ofdrw/ofdrw-viewer-engine']!==vendor.ofd.version)throw new Error('OFD 阅读器清单缺失或版本不一致');
  for(const asset of ['ofd/engine.mjs','ofd/LICENSE'])if(!vendor.files.some(file=>file.path===asset))throw new Error('OFD 阅读器文件缺少运行校验记录');
  for (const file of vendor.files) {
    if (!/^(?:markdown\/(?:katex\.min\.css|fonts\/KaTeX_[\w-]+\.(?:woff2?|ttf))|(?:mermaid|markdown|spreadsheet)\/[A-Za-z0-9_./-]+\.(?:mjs|js)|(?:univer|echarts|zxing|three)\/[A-Za-z0-9_./-]+\.(?:js|css|txt|json)|pdfjs\/(?:[A-Za-z0-9_./-]+\.(?:mjs|js|bcmap|pfb|ttf)|(?:[A-Za-z0-9_-]+\/)?LICENSE(?:_[A-Z0-9_]+)?)|ofd\/(?:engine\.mjs|LICENSE))$/.test(file.path) || file.path.split('/').includes('..')) {
      throw new Error('vendor 清单包含无效路径。');
    }
    if (await hash(join(root, 'public/vendor', file.path)) !== file.sha256) {
      throw new Error(`运行文件校验失败：${file.path}；请执行 npm run vendor。`);
    }
  }
  await verifyDwgVendor();
  const addressRegions = await validateAddressDirectory();
  await validateGpuToolchains();
  let files = await collect(root, '', true);
  if (profile === 'runtime') {
    files = files.filter(name => !name.startsWith('tests/') && !name.startsWith('third-party/') &&
      (!name.startsWith('scripts/') || runtimeScripts.has(name)) &&
      !['.gitattributes','.gitignore','AGENTS.md'].includes(name));
    // Older installers reject a new file if that path already exists outside
    // the installed manifest. Never ship leftover copies of the old picker.
    for(const name of ['public/wps-access-picker.css','public/wps-access-picker.js','public/wps-permissions.js']){
      if(files.includes(name))throw Error('请从干净的源码目录打包，发现旧权限组件 '+name);
    }
    // Check the filtered runtime, not just the source checkout.
    const consolePage=await readFile(join(root,'scripts/admin/index.html'),'utf8');
    for(const tab of ['overview','activity','settings','lan','wps','permissions','server-projects','recycle','logs','maintenance','administrators']){
      if(!consolePage.includes('data-tab="'+tab+'"')||!consolePage.includes('<section id="'+tab+'"'))
        throw Error('服务管理页面缺少栏目 '+tab);
    }
    for(const [,asset] of consolePage.matchAll(/(?:src|href)="\/([a-z0-9.-]+\.(?:js|css))"/g)){
      if(!files.includes((asset.startsWith('wps-access-picker.')?'public/permissions/':'scripts/admin/')+asset))throw Error('运行包缺少服务管理资源 '+asset);
    }
  }
  if (profile !== 'source') files.push(...await collect(join(root, 'node_modules/ws'), 'node_modules/ws'));
  files.sort();
  for (const name of files) {
    if (name.startsWith('public/vendor/') && /\.map$/i.test(name)) throw new Error(`发行包不应包含 sourcemap：${name}`);
  }
  const bundled = profile==='source' ? {} : {...await bundledAdminAssets(),'server/acme.cjs':await bundleAcme(root)};
  // Hash the exact bytes that go into the ZIP. Do not emit template entries
  // alongside generated files, even when the fallback ZIP writer is used.
  const releaseFiles = await Promise.all(files.map(async name => {
    if (Object.hasOwn(bundled,name)) return {path:name,bytes:Buffer.byteLength(bundled[name]),
      sha256:createHash('sha256').update(bundled[name]).digest('hex')};
    return {path:name,bytes:(await stat(join(root,name))).size,sha256:await hash(join(root,name))};
  }));
  const manifest = {
    name: prefix, profile, version: metadata.version, node: '>=22',
    three:vendor.three.version, maya:vendor.maya.version, mermaid: vendor.mermaid.version, ws: ws.version,
    marked: metadata.dependencies.marked, sheetjs: vendor.sheetjs?.version, univer: vendor.univer.version, echarts: vendor.echarts.version, zxing: vendor.zxing.version, pdfjs: vendor.pdfjs.version, addressRegions,
    note: 'Project data, local certificate stores, deployment certificate files and development scratch files are excluded. Hashes exclude this manifest and the optional generated data README.',
    files: releaseFiles,
  };
  return { files, manifest, bundled };
}

const pythonSource = String.raw`
import json, os, stat, sys, zipfile
spec = json.load(sys.stdin)
with zipfile.ZipFile(spec['output'], 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for name in spec['files']:
        source = os.path.join(spec['root'], *name.split('/'))
        info = zipfile.ZipInfo.from_file(source, spec['prefix'] + '/' + name)
        if name == 'start.sh':
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | 0o755) << 16
        info.compress_type = zipfile.ZIP_DEFLATED
        with open(source, 'rb') as stream:
            archive.writestr(info, stream.read())
    for name, content in spec['generated'].items():
        info = zipfile.ZipInfo(spec['prefix'] + '/' + name)
        info.external_attr = (stat.S_IFREG | 0o644) << 16
        info.compress_type = zipfile.ZIP_DEFLATED
        archive.writestr(info, content.encode('utf-8'))
with zipfile.ZipFile(spec['output']) as archive:
    bad = archive.testzip()
    if bad:
        raise RuntimeError('ZIP integrity check failed: ' + bad)
`;

async function createArchive(files, generated, temporaryOutput) {
  const spec = JSON.stringify({ root, prefix, output: temporaryOutput, files, generated });
  // Node writes the JSON specification as UTF-8; Windows Python may otherwise
  // decode piped stdin with its legacy locale and corrupt the generated README.
  for (const [command, preargs] of [['python3', ['-X', 'utf8']], ['python', ['-X', 'utf8']], ['py', ['-3', '-X', 'utf8']]]) {
    const available = spawnSync(command, [...preargs, '-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)'], { stdio: 'ignore', windowsHide: true });
    if (available.error || available.status !== 0) continue;
    const result = spawnSync(command, [...preargs, '-c', pythonSource], { input: spec, encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
    if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr?.trim() || 'Python 打包失败。');
    return;
  }
  const zipCheck = spawnSync('zip', ['-v'], { stdio: 'ignore', windowsHide: true });
  if (zipCheck.error || zipCheck.status !== 0) throw new Error('打包需 Python 3.8+ 或 zip 命令。它们仅为开发打包工具，运行应用不需要。');
  const stage = await mkdtemp(join(tmpdir(), 'linkweave-package-'));
  try {
    for (const name of files) {
      const target = join(stage, prefix, name);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(join(root, name), target);
      await chmod(target, name === 'start.sh' ? 0o755 : 0o644);
    }
    for (const [name, content] of Object.entries(generated)) {
      const target = join(stage, prefix, name);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content);
    }
    const result = spawnSync('zip', ['-q', '-r', '-X', temporaryOutput, prefix], { cwd: stage, encoding: 'utf8', windowsHide: true });
    if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr?.trim() || 'zip 打包失败。');
    const verify = spawnSync('zip', ['-T', temporaryOutput], { encoding: 'utf8', windowsHide: true });
    if (verify.error || verify.status !== 0) throw new Error('ZIP 完整性检查失败。');
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

async function main() {
  if (args.includes('--help')) {
    console.log('用法：node scripts/package.mjs [--check] [--profile release|source|runtime] [--output /path/package.zip]\n默认 profile 为 release。--check 只校验文件，不创建 ZIP。');
    return;
  }
  const validArgs = new Set(['--check', '--output', '--profile']);
  for (let index = 0; index < args.length; index++) {
    if (!validArgs.has(args[index])) throw new Error(`未知参数：${args[index]}`);
    const flag = args[index];
    if (flag === '--output' && !args[++index]) throw new Error('--output 后必须提供 ZIP 路径。');
    if (flag === '--profile' && !['source','runtime','release'].includes(args[++index])) {
      throw new Error('--profile 需指定 source、runtime 或 release。');
    }
  }
  if (extname(output).toLowerCase() !== '.zip') throw new Error('输出文件必须以 .zip 结尾。');
  const { files, manifest, bundled } = await validateRelease();
  const bytes = manifest.files.reduce((sum, file) => sum + file.bytes, 0);
  console.log(`发行校验通过：${files.length} 个源文件/运行文件，${(bytes / 1024 / 1024).toFixed(2)} MiB。`);
  console.log(`Mermaid ${manifest.mermaid} / ws ${manifest.ws} / Node.js ${manifest.node}。发行包排除现有数据和部署证书。`);
  if (checkOnly) return;
  await mkdir(dirname(output), { recursive: true });
  const temporaryOutput = `${output}.tmp-${process.pid}.zip`;
  try {
    const generated = { ...bundled, 'RELEASE_MANIFEST.json': JSON.stringify(manifest, null, 2) + '\n' };
    if (profile === 'runtime' && process.env.LUOJIAN_SIGNING_PUBLIC) {
      const publicKey = process.env.LUOJIAN_SIGNING_PUBLIC;
      if (!/^MCowBQYDK2VwAyEA[A-Za-z0-9+/]{43}=$/.test(publicKey)) throw Error('发布公钥无效');
      generated['UPDATE_PUBLIC_KEY'] = publicKey + '\n';
    }
    if (profile !== 'source') generated['data/README.md'] = dataReadme;
    await createArchive(files.filter(name=>!Object.hasOwn(bundled,name)), generated, temporaryOutput);
    await rename(temporaryOutput, output);
    console.log(`已生成：${output}`);
    console.log(`大小：${((await stat(output)).size / 1024 / 1024).toFixed(2)} MiB`);
    console.log(`SHA-256：${await hash(output)}`);
  } finally {
    await rm(temporaryOutput, { force: true });
  }
}

main().catch(error => {
  console.error(`发行打包失败：${error.message}`);
  process.exitCode = 1;
});
