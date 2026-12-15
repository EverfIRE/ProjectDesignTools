import test from 'node:test';
import assert from 'node:assert/strict';
import { createSmartAttachmentSource } from '../public/smart-document-attachment-source.js';
import { writeZipEntries } from '../public/core/spreadsheet-archive.js';

const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const asset = `a_${'7'.repeat(32)}`;
const path = `/api/projects/p_docs/assets/${asset}`;
const file = { url: `${path}?download=1#文件`, name: '计划.DOCX', mime };
const origin = { projectId: 'p_docs', shared: true, clientId: 'reader' };
const failWrite = () => assert.fail('preview must only require read permission');
const sharedSession = () => ({ room: { projectId: 'p_docs', clientId: 'reader', token: 'token' } });

test('DOCX preview requests only a canonical project asset with the reader token', async () => {
  const requests = [];
  const { documentPreview, workbookPreview } = createSmartAttachmentSource(sharedSession(), origin, failWrite, () => {}, {
    fetchDocument: async (url, options) => {
      requests.push([url, options.headers.Authorization, options.mode, options.redirect, options.credentials]);
      return new Response(null, { status: 403 });
    },
  });
  assert.equal(documentPreview.accepts(file), true);
  assert.equal(workbookPreview.accepts(file), false);
  for (const unsupported of [
    { ...file, url: `local-asset:${asset}` },
    { ...file, url: 'https://example.test/计划.docx' },
    { ...file, url: path.replace('p_docs', 'p_other') },
    { ...file, url: path.replace('p_docs', 'p%5fdocs') },
    { ...file, wpsSource: { fileId: 'remote-file' } },
    { ...file, mime: 'application/vnd.ms-excel' },
  ]) {
    assert.equal(documentPreview.accepts(unsupported), false);
    await assert.rejects(documentPreview.read(unsupported), /地址.*预览/);
  }
  await assert.rejects(documentPreview.read(file), /原始 DOCX 附件/);
  assert.deepEqual(requests, [[path, 'Bearer token', 'same-origin', 'error', 'omit']]);
});

test('DOCX preview rejects size, response type and a redirected response before rendering', async () => {
  let requests = 0;
  let response;
  const { documentPreview } = createSmartAttachmentSource(sharedSession(), origin, failWrite, () => {}, {
    fetchDocument: async () => { requests++; return response; },
  });
  const limit = 10 * 1024 * 1024;
  await assert.rejects(documentPreview.read({ ...file, size: limit + 1 }), /10 MiB/);
  assert.equal(requests, 0);
  response = new Response('html', { headers: { 'Content-Type': 'text/html' } });
  await assert.rejects(documentPreview.read(file), /原始 DOCX 附件/);
  response = new Response('redirected', { headers: { 'Content-Type': mime } });
  Object.defineProperty(response, 'redirected', { value: true });
  await assert.rejects(documentPreview.read(file), /原始 DOCX 附件/);
  let cancelled = false;
  response = new Response(new ReadableStream({
    start(stream) { stream.enqueue(new Uint8Array(limit + 1)); },
    cancel() { cancelled = true; },
  }), { headers: { 'Content-Type': mime } });
  await assert.rejects(documentPreview.read(file), /10 MiB/);
  assert.equal(cancelled, true);
});

test('DOCX preview discards a late response after the read session changes', async () => {
  const session = sharedSession();
  let beginRequest, resolveResponse;
  const requested = new Promise(resolve => { beginRequest = resolve; });
  const { documentPreview } = createSmartAttachmentSource(session, origin, failWrite, () => {}, {
    fetchDocument() {
      beginRequest();
      return new Promise(resolve => { resolveResponse = resolve; });
    },
  });
  const pending = documentPreview.read(file);
  await requested;
  session.room.token = 'replacement-token';
  let cancelled = false;
  resolveResponse(new Response(new ReadableStream({ cancel() { cancelled = true; } }), {
    headers: { 'Content-Type': mime },
  }));
  await assert.rejects(pending, /附件访问授权已改变/);
  assert.equal(cancelled, true);
});

test('DOCX preview keeps the read authorization it opened with', () => {
  const session = sharedSession();
  const { documentPreview } = createSmartAttachmentSource(session, origin, failWrite, () => {});
  const check = documentPreview.captureAccess();
  check();
  session.blocked = true;
  assert.throws(check, /附件访问授权已改变/);
  session.blocked = false;
  session.room.token = 'replacement-token';
  assert.throws(check, /附件访问授权已改变/);
  documentPreview.captureAccess()();
});

for (const [format, deckMime] of [
  ['DOC', 'application/msword'],
  ['PPTX', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ['PPSX', 'application/vnd.openxmlformats-officedocument.presentationml.slideshow'],
  ['POTX', 'application/vnd.openxmlformats-officedocument.presentationml.template'],
]) test(`${format} preview uses the same scoped attachment reader and checks the original format`, async () => {
  const deck = { ...file, name: `计划.${format}`, mime: deckMime };
  const requests = [];
  const { documentPreview, workbookPreview } = createSmartAttachmentSource(sharedSession(), origin, failWrite, () => {}, {
    fetchDocument: async (url, options) => {
      requests.push([url, options.headers.Authorization]);
      return new Response('not a presentation', { headers: { 'Content-Type': mime } });
    },
  });
  assert.equal(documentPreview.accepts(deck), true);
  assert.equal(workbookPreview.accepts(deck), false);
  assert.equal(documentPreview.accepts({ ...deck, url: path.replace('p_docs', 'p_other') }), false);
  assert.equal(documentPreview.accepts({ ...deck, url: `https://example.test/计划.${format}` }), false);
  await assert.rejects(documentPreview.read(deck), new RegExp(`原始 ${format} 附件`));
  assert.deepEqual(requests, [[path, 'Bearer token']]);
});

test('ranged local presentation preview rejects an attachment replaced while it is reading', async () => {
  const deckMime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  const blob = new Blob([writeZipEntries(new Map([['ppt/presentation.xml', new TextEncoder().encode('<presentation/>')]]))],
    { type: deckMime });
  let reads = 0;
  const session = {
    activeLocalProjectId: 'local_docs',
    putLocalAsset: failWrite,
    requireLocalRepository: () => ({
      async readAssetBlob() { return { id: asset, blob, sha256: ++reads === 1 ? 'first' : 'replacement' }; },
    }),
  };
  const { documentPreview } = createSmartAttachmentSource(session,
    { projectId: 'local_docs', localId: 'local_docs' }, failWrite, () => {});
  await assert.rejects(documentPreview.read({ url: `local-asset:${asset}`, name: '计划.pptx', mime: deckMime }), /本机演示文稿附件已改变/);
  assert.equal(reads, 2);
});
