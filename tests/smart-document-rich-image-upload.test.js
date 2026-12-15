import test from 'node:test';
import assert from 'node:assert/strict';
import { mountSmartDocumentHost } from '../public/typed-smart-document.js';
import { clearLocalMedia, localMediaOwner, renderedMediaURL } from '../public/local-media.js';
import { ProjectSession } from '../public/session.js';

const assetId = `a_${'a'.repeat(32)}`;
const png = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], '图标.png', { type: 'image/png' });
const fixture = (sessionFields = {}) => {
  const session = { project: { id: 'project_a' }, writable: true, activeLocalProjectId: 'project_a', isShared: false, ...sessionFields };
  let options;
  const host = mountSmartDocumentHost({}, {
    session, readSource: () => ({ document: { version: 1 }, title: '测试表' }),
    mountEditor: (_, input) => { options = input; return { destroy() {} }; },
  });
  return { host, session, options };
};

test('local rich-text upload stores the blob in the project and registers its local URL', async t => {
  t.after(clearLocalMedia);
  const observed = [];
  const { options } = fixture({ putLocalAsset: async input => {
    observed.push(input);
    return { id: assetId, name: input.name, url: `local-asset:${assetId}` };
  } });
  assert.deepEqual(await options.uploadRichTextImage(png), { src: `local-asset:${assetId}`, alt: '图标.png' });
  assert.equal(observed[0].mime, 'image/png');
  assert.equal(observed[0].blob.type, 'image/png');
  assert.equal(observed[0].blob.size, png.size);
  assert.equal(localMediaOwner(), 'project_a');
  assert.match(renderedMediaURL(`local-asset:${assetId}`), /^blob:/);
});

test('shared image upload uses the existing project endpoint and authorization', async t => {
  const url = `/api/projects/project_a/assets/${assetId}`;
  const fetcher = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ asset: { id: assetId, name: '图标.png', url } }), { status: 201 }));
  const { options } = fixture({ isShared: true, room: { projectId: 'project_a', clientId: 'c', token: 'project-token' } });
  assert.deepEqual(await options.uploadRichTextImage(png), { src: url, alt: '图标.png' });
  const [path, request] = fetcher.mock.calls[0].arguments;
  assert.equal(path, `/api/projects/project_a/assets?name=${encodeURIComponent(png.name)}`);
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.Authorization, 'Bearer project-token');
  assert.equal(request.headers['Content-Type'], 'image/png');
  assert.equal(request.body, png);
  assert.equal(request.redirect, 'error');
});

test('an unsupported file or stale editor fails before any media upload', async () => {
  let uploads = 0;
  const { host, session, options } = fixture({ putLocalAsset: async () => { uploads++; } });
  await assert.rejects(options.uploadRichTextImage(new File(['payload'], 'x.svg', { type: 'image/svg+xml' })), /格式|PNG/);
  const large = new File(['x'], 'x.png', { type: 'image/png' });
  Object.defineProperty(large, 'size', { value: 100 * 1024 * 1024 + 1 });
  await assert.rejects(options.uploadRichTextImage(large), /100 MiB/);
  session.writable = false;
  await assert.rejects(options.uploadRichTextImage(png), /权限/);
  session.writable = true; session.project = { id: 'project_b' };
  await assert.rejects(options.uploadRichTextImage(png), /改变|切换/);
  host.destroy();
  await assert.rejects(options.uploadRichTextImage(png), /关闭|改变/);
  assert.equal(uploads, 0);
  assert.equal(fixture().options.uploadRichTextImage, undefined);
});

test('a canceled rich-text modal cannot publish a queued local image', async t => {
  t.after(clearLocalMedia);
  let open = true, writes = 0;
  const { options } = fixture({
    putLocalAsset: async (input, { beforeWrite }) => {
      open = false;
      beforeWrite();
      writes++;
      return { id:assetId, url:'local-asset:' + assetId };
    },
  });
  await assert.rejects(options.uploadRichTextImage(png, () => {
    if (!open) throw Error('编辑窗口已关闭');
  }), /编辑窗口已关闭/);
  assert.equal(writes, 0);
});

test('late media results cannot register into another project or expose a forged URL', async t => {
  t.after(clearLocalMedia);
  const local = fixture({ putLocalAsset: async () => {
    local.session.activeLocalProjectId = 'project_b';
    return { id: assetId, url: `local-asset:${assetId}` };
  } });
  await assert.rejects(local.options.uploadRichTextImage(png), /改变|切换/);
  assert.equal(renderedMediaURL(`local-asset:${assetId}`), '');
  const fetcher = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    asset: { id: assetId, url: `/api/projects/project_b/assets/${assetId}` },
  }), { status: 201 }));
  const shared = fixture({ isShared: true, room: { projectId: 'project_a', clientId: 'c', token: 'project-token' } });
  await assert.rejects(shared.options.uploadRichTextImage(png), /媒体|地址/);
  shared.session.room.projectId = 'project_b';
  await assert.rejects(shared.options.uploadRichTextImage(png), /授权|会话|项目/);
  assert.equal(fetcher.mock.callCount(), 1);
});

test('the local session rechecks the captured project and editor immediately before writing bytes', async () => {
  for (const change of ['project', 'editor']) {
    const written = [];
    const localRepository = {
      putAsset: async id => { written.push(id); return { id: assetId }; },
      read: async id => ({ project: { id }, version: 2 }),
    };
    let release, closed = false;
    const pendingFlush = new Promise(resolve => { release = resolve; });
    const session = {
      localRepository, activeLocalProjectId: 'project_a', writable: true,
      requireLocalRepository: () => localRepository, flushLocalWrites: () => pendingFlush,
      localWriteStates: new Map(['project_a', 'project_b'].map(id => [id, { persistedProject: { id } }])),
      syncLocalFolder() {},
    };
    const upload = ProjectSession.prototype.putLocalAsset.call(session, { blob: png, name: png.name }, {
      beforeWrite() { if (closed) throw new Error('编辑器已关闭'); },
    });
    if (change === 'project') session.activeLocalProjectId = 'project_b';
    else closed = true;
    release();
    await assert.rejects(upload, /工程已改变|编辑器已关闭/);
    assert.deepEqual(written, []);
  }
});

test('a server upload result is discarded if its authorization changed in flight', async t => {
  let finish;
  const pendingResponse = new Promise(resolve => { finish = resolve; });
  t.mock.method(globalThis, 'fetch', () => pendingResponse);
  const { session, options } = fixture({ isShared: true, room: { projectId: 'project_a', clientId: 'c', token: 'project-token' } });
  const pending = options.uploadRichTextImage(png);
  session.room.token = 'new-token';
  finish(new Response(JSON.stringify({ asset: { id: assetId, url: `/api/projects/project_a/assets/${assetId}` } }), { status: 201 }));
  await assert.rejects(pending, /会话已改变/);
});
