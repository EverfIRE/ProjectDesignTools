import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHomeModule, createDefaultHome } from '../public/core/home.js';
import { validateProject } from '../public/core/operations.js';
import { createResource, resourceToBlock } from '../public/core/resources.js';
import { normalizeSmartDocument } from '../public/core/smart-document.js';
import { ocrAttachmentSignature } from '../public/core/smart-document-ocr.js';
import { createPage } from '../public/core/wiki.js';
import { prepareProjectImport } from '../public/wiki-import.js';
import { mediaReferences, prepareLocalBackup, readProjectBackup } from '../public/project-transfer.js';
import { collectMediaReferences, prepareProjectBackup, rewriteProjectMedia } from '../server/backup.js';
import { referencedAssetIds, createRenderNetworkPolicy } from '../server/page-renderer.js';
import { createApp } from '../server/app.js';
import { renderFixture } from './helpers/render-fixture.js';

const firstAsset = `a_${'1'.repeat(32)}`, literalAsset = `a_${'2'.repeat(32)}`;
const local = `local-asset:${firstAsset}`, missingLocal = `local-asset:${literalAsset}`;
const formattedLiteral = { tag: 'span', color: '#bb1234', backgroundColor: '#ffe599', fontSize: 24, children: [missingLocal] };
const bundled = '/assets/knowledge-overview.png';
const encodedBundled = '/assets/%6bnowledge-overview.png';
const external = 'https://example.invalid/handbook';
const rich = (...nodes) => ({ format: 'wenshu-rich-text', nodes });
const image = (src, alt = '资料图片') => ({ tag: 'img', src, alt });
const link = (href, label) => ({ tag: 'a', href, children: [label] });
const projectUrl = (projectId, assetId = firstAsset) => `/api/projects/${projectId}/assets/${assetId}`;

function smartTable(value, defaultValue) {
  return { version: 1, activeTableId: 'data', tables: [{ id: 'data', title: '资料',
    fields: [{ id: 'rich', title: '说明', type: 'richText', ...(defaultValue ? { defaultValue } : {}) }],
    records: [{ id: 'row', values: { rich: value } }], views: [{ id: 'grid', title: '表格', type: 'grid', options: {} }],
  }] };
}

function projectWithRichMedia({ imageUrl, defaultUrl, standalone = true } = {}) {
  const project = renderFixture();
  const doc = smartTable(rich({ tag: 'p', align: 'right', children: [formattedLiteral, image(imageUrl, projectUrl(project.id, literalAsset)), link(external, '远程资料')] }),
    defaultUrl ? rich(link(defaultUrl, '默认附件')) : undefined);
  const resource = createResource('smartTable', { id: 'r_rich', name: '富文本资料', smartTable: doc });
  project.resources = [resource];
  const home = createDefaultHome();
  home.modules.push(createHomeModule('content', { id: 'h_rich', block: { id: 'b_home', type: 'smartTable', smartTable: smartTable(rich(link(`${encodedBundled}#home`, '首页资料'))) } }));
  project.home = home;
  project.pages.push(createPage('独立智能表格', { id: 'p_rich', kind: 'smartTable', resourceId: resource.id, blocks: [] }));
  if (!standalone) project.pages[0].blocks.push(resourceToBlock(resource, { id: 'b_shared' }));
  project.pages.push(createPage('归档资料', { id: 'p_archive', archived: true, blocks: [{ id: 'b_archived', type: 'smartTable', smartTable: smartTable(rich(image(`${bundled}?v=3#archive`))) }] }));
  return validateProject(project);
}

const resourceContent = project => project.resources[0].smartTable.tables[0];
const resourceImage = project => resourceContent(project).records[0].values.rich.nodes[0].children[1];

test('rich media collection and remapping are exact across canonical, hydrated, inline, archived, and default content', () => {
  const id = renderFixture().id, source = `${projectUrl(id)}?v=2#crop`, defaultUrl = `${bundled}?name=default`;
  const original = projectWithRichMedia({ imageUrl: source, defaultUrl, standalone: false });
  const paths = mediaReferences(original);
  assert.deepEqual(new Set(paths), new Set([source, defaultUrl, `${encodedBundled}#home`, `${bundled}?v=3#archive`, external]));
  const refs = collectMediaReferences(original);
  assert.deepEqual(new Set(refs.local.map(ref => ref.original)), new Set(paths.filter(url => url !== external)));
  assert.equal(refs.local.find(ref => ref.original === `${encodedBundled}#home`).pathname, bundled);
  assert.deepEqual(refs.external, [{ url: external, reason: 'external-http' }]);
  const target = `${projectUrl('PNew')}?v=2#crop`, targetDefault = `${projectUrl('PNew', literalAsset)}?name=default`;
  const rewritten = rewriteProjectMedia(original, new Map([[source, target], [defaultUrl, targetDefault]]));
  assert.equal(resourceImage(rewritten).src, target);
  assert.equal(resourceImage(rewritten).alt, projectUrl(id, literalAsset));
  assert.equal(resourceContent(rewritten).fields[0].defaultValue.nodes[0].href, targetDefault);
  assert.equal(rewritten.pages[0].blocks.at(-1).smartTable.tables[0].records[0].values.rich.nodes[0].children[1].src, target);
  assert.equal(resourceImage(original).src, source);
  assert.throws(() => validateProject(rewritten), /其他项目|跨项目/);
  assert.equal(resourceImage(validateProject({ ...rewritten, id: 'PNew' })).src, target);
});

test('local backups collect rich-text-only files, preserve URL suffixes and never request remote links', async () => {
  const project = projectWithRichMedia({ imageUrl: `${local}?v=2#crop`, defaultUrl: `${encodedBundled}#default` });
  const bytes = await readFile(new URL(`../public${bundled}`, import.meta.url));
  const blob = new Blob([bytes], { type: 'image/png' }), fetched = [];
  const assets = [{ id: firstAsset, name: '图片.png', mime: blob.type, size: blob.size, blob }];
  const backup = await prepareLocalBackup({ project, assets }, { fetchImpl: async url => { fetched.push(url); return new Response(blob); } });
  assert.deepEqual(fetched, [bundled]);
  const restored = await readProjectBackup(backup.blob);
  assert.equal(resourceImage(restored.project).src, `${local}?v=2#crop`);
  assert.equal(restored.assets.length, 2);
  assert.match(resourceContent(restored.project).fields[0].defaultValue.nodes[0].href, /^local-asset:a_[a-f0-9]{32}#default$/);
  assert.deepEqual(restored.manifest.externalReferences, [{ url: external, reason: 'external-http' }]);
  assert.equal(resourceImage(restored.project).alt, projectUrl(project.id, literalAsset));
  await assert.rejects(prepareLocalBackup({ project, assets: [] }, { fetchImpl: async () => new Response(blob) }), /缺少引用的媒体/);
});

test('rich-text columns and their file downloads retain structure, filename and bytes across local and shared ZIP restore', async t => {
  const name = '项目说明.txt', bytes = '只在富文本引用的本地文件\n保留这一行。';
  const blob = new Blob([bytes], { type: 'text/plain' });
  const file = link(`${local}?download=1`, name);
  const code = { tag: 'pre', children: ['const x = "<x>";\n  x;\n'] };
  const layout = { tag: 'div', layout: 'columns', children: [
    { tag: 'div', children: [file, code] },
    { tag: 'div', children: [{ tag: 'blockquote', children: ['资料说明'] }, { tag: 'hr' }] },
  ] };
  const project = renderFixture();
  project.resources = [createResource('smartTable', { id: 'r_file', name: '富文本附件', smartTable: smartTable(rich(layout)) })];
  project.pages.push(createPage('富文本附件页', { id: 'p_file', kind: 'smartTable', resourceId: 'r_file', blocks: [] }));
  const backup = await prepareLocalBackup({ project, assets: [{ id: firstAsset, name, mime: blob.type, size: blob.size, blob }] });
  const localCopy = await readProjectBackup(backup.blob);
  assert.deepEqual(resourceContent(localCopy.project).records[0].values.rich.nodes, [layout]);
  assert.equal(localCopy.assets[0].name, name);
  assert.equal(await localCopy.assets[0].blob.text(), bytes);

  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-rich-file-'));
  const app = await createApp({ dataDir });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${app.port}`;
  const uploaded = await fetch(`${origin}/api/project-imports`, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: backup.blob });
  const { importId, token } = await uploaded.json();
  assert.equal(uploaded.status, 201);
  const restored = await fetch(`${origin}/api/project-imports/${importId}/commit`, { method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '恢复富文本附件', nickname: '测试', password: 'test-restore-123456' }),
  });
  const result = await restored.json();
  assert.equal(restored.status, 201, JSON.stringify(result));
  assert.notEqual(result.project.id, project.id);
  const [restoredLayout] = resourceContent(result.project).records[0].values.rich.nodes;
  assert.equal(restoredLayout.layout, 'columns');
  assert.equal(restoredLayout.children.length, 2);
  assert.deepEqual(restoredLayout.children[1], layout.children[1]);
  const [restoredFile] = restoredLayout.children[0].children;
  assert.deepEqual(restoredLayout.children[0].children[1], code);
  assert.deepEqual(restoredFile.children, [name]);
  assert.match(restoredFile.href, new RegExp(`^${projectUrl(result.project.id, 'a_')}[a-f0-9]{32}\\?download=1$`));
  const unauthenticated = await fetch(origin + restoredFile.href);
  assert.equal(unauthenticated.status, 401);
  const response = await fetch(origin + restoredFile.href, { headers: { Authorization: `Bearer ${result.token}` } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-disposition'), /^attachment;.*filename\*=UTF-8''/);
  assert.ok(response.headers.get('content-disposition').includes(encodeURIComponent(name)));
  assert.equal(await response.text(), bytes);
});

test('server backups bundle rich defaults and inline media and restore them under new IDs', async t => {
  const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
  const project = projectWithRichMedia({ imageUrl: `${encodedBundled}?v=2#proof`, defaultUrl: `${bundled}#download` });
  const prepared = await prepareProjectBackup({ snapshot: { project, assets: [] }, publicDir });
  t.after(prepared.cleanup);
  const backup = await readFile(prepared.filePath);
  const restored = await readProjectBackup(new Blob([backup]));
  assert.equal(restored.manifest.assets.length, 1);
  assert.equal(restored.manifest.assets[0].sourceUrl, bundled);
  assert.match(resourceImage(restored.project).src, /^local-asset:a_[a-f0-9]{32}\?v=2#proof$/);
  assert.deepEqual(restored.manifest.externalReferences, [{ url: external, reason: 'external-http' }]);
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-rich-media-'));
  const app = await createApp({ dataDir, publicDir });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${app.port}`;
  const upload = await fetch(`${origin}/api/project-imports`, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: backup });
  const imported = await upload.json();
  assert.equal(upload.status, 201, JSON.stringify(imported));
  const commit = await fetch(`${origin}/api/project-imports/${imported.importId}/commit`, { method: 'POST',
    headers: { Authorization: `Bearer ${imported.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '恢复智能表格媒体', nickname: '测试', password: 'test-import-123456' }),
  });
  const result = await commit.json();
  assert.equal(commit.status, 201, JSON.stringify(result));
  assert.notEqual(result.project.id, project.id);
  const src = resourceImage(result.project).src;
  assert.ok(src.startsWith(`/api/projects/${result.project.id}/assets/a_`));
  assert.ok(src.endsWith('?v=2#proof'));
  const [paragraph] = resourceContent(result.project).records[0].values.rich.nodes;
  assert.equal(paragraph.align, 'right');
  assert.deepEqual(paragraph.children[0], formattedLiteral);
  assert.equal(resourceContent(result.project).fields[0].defaultValue.nodes[0].href, `${src.split('?')[0]}#download`);
  const response = await fetch(`${origin}${src}`, { headers: { Authorization: `Bearer ${result.token}` } });
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), await readFile(path.join(publicDir, bundled.slice(1))));
  for (const [imageUrl, code] of [[local, 'BACKUP_MEDIA_MISSING'], [projectUrl(project.id), 'BACKUP_MEDIA_MISSING']]) {
    const broken = projectWithRichMedia({ imageUrl });
    await assert.rejects(prepareProjectBackup({ snapshot: { project: broken, assets: [] }, publicDir }), error => error.code === code);
  }
});

test('shared ZIP restore re-signs only current certificate snapshots for remapped attachments', async t => {
  const blob = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhioAAAAASUVORK5CYII=', 'base64')], { type: 'image/png' });
  const asset = { id: firstAsset, name: '合成车牌.png', mime: blob.type, size: blob.size, blob };
  const attachment = { name: asset.name, url: local, mime: asset.mime, size: asset.size };
  const recognize = normalizeSmartDocument({ version: 1, activeTableId: 'data', tables: [{
    id: 'data', title: '证照',
    fields: [
      { id: 'name', title: '名称', type: 'text' }, { id: 'photos', title: '照片', type: 'attachment' },
      { id: 'ocr', title: '车牌识别', type: 'ocrRecognition', ocrRecognitionSettings: { kind: 'licensePlate', sourceFieldId: 'photos', parts: ['plateNumber'] } },
      { id: 'plate', title: '车牌号码', type: 'ocrResult', ocrOutputSettings: { recognitionFieldId: 'ocr', kind: 'licensePlate', part: 'plateNumber' } },
    ],
    records: ['current', 'stale'].map(id => ({ id, values: { name: id, photos: [attachment] } })),
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] });
  const facts = { plateNumber: '00A123' };
  const snapshot = { kind: 'licensePlate', status: 'partial', documents: [{ fileName: asset.name, facts }] };
  const sourceSignature = ocrAttachmentSignature([attachment]);
  const staleSignature = ocrAttachmentSignature([{ ...attachment, url: missingLocal }]);
  const [current, stale] = recognize.tables[0].records;
  current.values.ocr = { ...snapshot, sourceSignature };
  stale.values.ocr = { ...snapshot, sourceSignature: staleSignature };

  const project = renderFixture();
  const resource = createResource('smartTable', { id: 'r_ocr', name: '证照附件', smartTable: recognize });
  project.resources = [resource];
  project.pages.push(createPage('证照附件页', { id: 'p_ocr', kind: 'smartTable', resourceId: resource.id, blocks: [] }));
  const backup = await prepareLocalBackup({ project, assets: [asset] });
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-ocr-restore-'));
  const app = await createApp({ dataDir });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${app.port}`;
  const upload = await fetch(`${origin}/api/project-imports`, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: backup.blob });
  const imported = await upload.json();
  assert.equal(upload.status, 201, JSON.stringify(imported));
  const commit = await fetch(`${origin}/api/project-imports/${imported.importId}/commit`, { method: 'POST',
    headers: { Authorization: `Bearer ${imported.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '恢复证照附件', nickname: '测试', password: 'test-ocr-restore' }),
  });
  const result = await commit.json();
  assert.equal(commit.status, 201, JSON.stringify(result));
  const [restoredCurrent, restoredStale] = resourceContent(result.project).records.map(record => record.values);
  const remapped = restoredCurrent.photos[0].url;
  assert.match(remapped, new RegExp(`^/api/projects/${result.project.id}/assets/a_[a-f0-9]{32}$`));
  assert.notEqual(restoredCurrent.ocr.sourceSignature, sourceSignature);
  assert.equal(restoredCurrent.ocr.sourceSignature, ocrAttachmentSignature(restoredCurrent.photos));
  assert.deepEqual(restoredCurrent.ocr.documents[0].facts, facts);
  assert.equal(restoredStale.photos[0].url, remapped);
  assert.equal(restoredStale.ocr.sourceSignature, staleSignature);
  assert.notEqual(restoredStale.ocr.sourceSignature, ocrAttachmentSignature(restoredStale.photos));
});

test('a generic JSON merge cannot register or relabel another project’s rich-text assets', () => {
  const source = projectWithRichMedia({ imageUrl: projectUrl(renderFixture().id) });
  const destination = validateProject({ ...renderFixture(), id: 'destination' });
  assert.throws(() => prepareProjectImport(source, destination), /其他项目.*ZIP/);
});

test('snapshot policy allows actual same-project rich assets and excludes literal rich text and external URLs', () => {
  const origin = 'http://127.0.0.1:3000', id = renderFixture().id;
  const project = projectWithRichMedia({ imageUrl: projectUrl(id) });
  assert.deepEqual([...referencedAssetIds(project, origin)], [firstAsset]);
  const policy = createRenderNetworkPolicy({ origin, project, mainFrameId: 'main' });
  const allows = url => policy({ request: { url: new URL(url, origin).href, method: 'GET' }, resourceType: 'Image', frameId: 'main' }).allowed;
  assert.equal(allows(projectUrl(id)), true);
  assert.equal(allows(projectUrl(id, literalAsset)), false);
  assert.equal(allows(projectUrl('foreign')), false);
  assert.equal(allows(external), false);
});
