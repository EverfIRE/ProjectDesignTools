import test from 'node:test';
import assert from 'node:assert/strict';
import {importBoardFiles} from '../public/board/board-import.js';
import {normalizeVisualBoard} from '../public/core/visual-board.js';
import {ProjectSession} from '../public/session.js';

const gif = i => new File(['GIF89a01234'], '动图' + i + '.gif', {type:'image/gif'});
const video = () => new File([new Uint8Array([0, 0, 0, 16]), 'ftypisom0000'], '演示.mp4', {type:'video/mp4'});
const id = i => 'a_' + i.toString(16).padStart(32, '0');

function fixture(t) {
  const results = {draws:[], stored:[], groups:[], progress:[], closed:0, videoReleased:0, sheets:[], peak:0};
  const controller = new AbortController();
  let serial = 0, active = 0;
  function mock(key, value) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    globalThis[key] = value;
    t.after(() => { if (old) Object.defineProperty(globalThis, key, old); else delete globalThis[key]; });
  }
  mock('createImageBitmap', async () => {
    results.peak = Math.max(results.peak, ++active);
    return {width:480, height:240, close() { active--; results.closed++; }};
  });
  mock('document', {createElement(tag) {
    if (tag === 'video') return new class extends EventTarget {
      videoWidth = 300; videoHeight = 600;
      set src(value) { this.url = value; queueMicrotask(() => this.dispatchEvent(new Event('loadeddata'))); }
      removeAttribute() { this.url = ''; }
      load() { if (!this.url) results.videoReleased++; }
    }();
    const canvas = {
      getContext() { return {drawImage(_image, ...args) { results.draws.push(args); }}; },
      toBlob(done, type) {
        results.sheets.push([canvas.width, canvas.height]);
        done(new Blob(['webp'], {type}));
      },
    };
    return canvas;
  }});
  const session = {async putLocalAssets(values, {beforeWrite}) {
    beforeWrite();
    results.stored.push(values);
    return values.map(() => ({id:id(++serial)}));
  }};
  const options = {
    session, origin:{x:-20, y:24}, check() {}, signal:controller.signal, makeId:() => 'n' + (++serial),
    onProgress:state => results.progress.push(state), onBatch:items => results.groups.push(items),
  };
  return {options, controller, results, mock};
}

test('board batches GIF originals, transparent thumbnail sheets and justified rows across batches', async t => {
  const {options, results} = fixture(t);
  const files = Array.from({length:131}, (_, i) => gif(i));
  const outcome = await importBoardFiles({...options, files});
  assert.deepEqual(outcome, {added:131, failed:0, errors:[]});
  assert.deepEqual(results.stored.map(batch => batch.length), [65, 65, 4]);
  assert.ok(results.stored.every(batch => batch[0].mime === 'image/webp'));
  assert.equal(await results.stored[0][1].blob.text(), await files[0].text());
  assert.deepEqual(results.sheets, Array(3).fill([1024, 1024]));
  assert.deepEqual(results.draws[0], [0, 32, 128, 64]);
  assert.deepEqual(results.draws[63], [896, 928, 128, 64]);
  assert.equal(results.closed, 131);
  assert.ok(results.peak <= 2);
  assert.deepEqual(results.progress.at(-1), {processed:131, total:131});
  assert.ok(results.groups.every(items => items.length <= 64));
  const items = normalizeVisualBoard({version:1, elements:results.groups.flat()}).elements;
  assert.deepEqual(items.map(item => item.name), files.map(file => file.name));
  assert.equal(items[0].previewId, items[63].previewId);
  assert.notEqual(items[63].previewId, items[64].previewId);
  assert.equal(items[64].previewIndex, 0);
  assert.equal(items[0].x, -20);
  assert.equal(items[0].y, 24);
  for (const [i, item] of items.entries()) {
    assert.equal(item.w / item.h, 2);
    const prev = items[i - 1];
    if (!prev) continue;
    if (prev.y === item.y) assert.ok(Math.abs(item.x - prev.x - prev.w - 12) < 1e-6);
    else assert.ok(Math.abs(item.y - prev.y - prev.h - 12) < 1e-6);
  }
});

test('invalid files do not poison valid media in the same batch, video preview is released', async t => {
  const {options, results} = fixture(t);
  const files = [new File(['oops'], 'bad.png'), video(), new File(['text'], 'note.txt'), gif(0)];
  const outcome = await importBoardFiles({...options, files});
  assert.equal(outcome.failed, 2);
  assert.equal(outcome.added, 2);
  assert.match(outcome.errors.join(' '), /bad.png/);
  assert.deepEqual(results.groups.flat().map(item => item.previewIndex), [1, 3]);
  assert.equal(results.videoReleased, 1);
  assert.ok(results.draws.some(draw => draw.join() === '160,0,64,128'));
});

test('abort or changed session after storage cannot add anything to the current board', async t => {
  const {options, results, controller} = fixture(t);
  let stale = false;
  const store = options.session.putLocalAssets;
  options.session.putLocalAssets = async (...args) => { const items = await store(...args); stale = true; return items; };
  await assert.rejects(importBoardFiles({...options, files:[gif(1)], check() { if (stale) throw Error('其他工程'); }}), /其他工程/);
  controller.abort();
  await assert.rejects(importBoardFiles({...options, files:[gif(2)]}), {name:'AbortError'});
  assert.deepEqual(results.groups, []);
  assert.equal(results.stored.length, 1);
});

test('shared uploads use raw blobs, bounded transfers and preserve successful originals', async t => {
  const {options, results, mock} = fixture(t);
  let serial = 0, active = 0, peak = 0;
  const session = {isShared:true, project:{id:'demo'}, room:{token:'token'}};
  const calls = [];
  mock('fetch', async (path, request) => {
    const name = new URL(path, 'http://localhost').searchParams.get('name');
    calls.push({name, request});
    peak = Math.max(++active, peak);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    if (name === '动图1.gif') return {ok:false, json:async () => ({message:'原件被拒绝'})};
    return {ok:true, json:async () => ({asset:{id:id(++serial)}})};
  });
  const outcome = await importBoardFiles({...options, session, files:Array.from({length:7}, (_, i) => gif(i))});
  assert.equal(peak, 3);
  assert.equal(calls.length, 8);
  assert.ok(calls.every(({request}) => request.body instanceof Blob && request.headers.Authorization === 'Bearer token'));
  assert.equal(outcome.failed, 1);
  assert.equal(outcome.added, 6);
  assert.match(outcome.errors[0], /原件被拒绝/);
  assert.deepEqual(results.groups.flat().map(item => item.previewIndex), [0, 2, 3, 4, 5, 6]);
});

test('a server cooldown can be cancelled without committing or retrying the batch', async t => {
  const {options, results, controller, mock} = fixture(t);
  const session = {isShared:true, project:{id:'demo'}, room:{token:'token'}};
  let calls = 0;
  mock('fetch', async () => { calls++; return {status:429, ok:false, json:async () => ({})}; });
  const onProgress = state => { if (state.waiting) controller.abort(); };
  await assert.rejects(importBoardFiles({...options, session, onProgress, files:[gif(0)]}), {name:'AbortError'});
  assert.equal(calls, 1);
  assert.deepEqual(results.groups, []);
});

test('local session serializes asset versions and rechecks workspace identity before writing', async () => {
  const session = new ProjectSession();
  session.project = {id:'demo'};
  session.activeLocalProjectId = 'demo';
  const state = {tail:Promise.resolve(), version:1};
  session.localWriteStates.set('demo', state);
  const versions = [];
  session.localRepository = {async putAssets(_id, _values, {expectedVersion, beforeWrite}) {
    await Promise.resolve();
    beforeWrite();
    versions.push(expectedVersion);
    return {assets:[{id:id(expectedVersion)}], version:expectedVersion + 1};
  }};
  await Promise.all([session.putLocalAssets([gif(1)]), session.putLocalAssets([gif(2)])]);
  assert.deepEqual(versions, [1, 2]);
  assert.equal(session.localRecordVersion, 3);
  const pending = session.putLocalAssets([gif(3)]);
  session.activeLocalProjectId = 'changed';
  await assert.rejects(pending, /工程或编辑权限/);
  assert.equal(versions.length, 2);
});

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
test('Chrome imports 1,024 local images with 16 WebP sheets and only opens non-board references eagerly',
  {skip:!executable, timeout:90000}, async t => {
    const {createApp} = await import('../server/app.js');
    const {launchChromium, connectCDP} = await import('../server/render-cdp.js');
    const {mkdtemp, rm} = await import('node:fs/promises');
    const {tmpdir} = await import('node:os');
    const {join} = await import('node:path');
    const dataDir = await mkdtemp(join(tmpdir(), 'luojian-board-media-'));
    let app, browser, cdp;
    t.after(async () => {
      cdp?.close();
      try { await browser?.dispose(); }
      finally { await app?.close(); await rm(dataDir, {recursive:true, force:true}); }
    });
    app = await createApp({dataDir, host:'127.0.0.1', port:0});
    browser = await launchChromium({executable});
    cdp = await connectCDP(browser.webSocketUrl, {timeoutMs:70000});
    const {targetId} = await cdp.send('Target.createTarget', {url:'about:blank'});
    const {sessionId} = await cdp.send('Target.attachToTarget', {targetId, flatten:true});
    const send = (method, params = {}) => cdp.send(method, params, sessionId);
    await send('Page.enable');
    const loaded = new Promise(resolve => cdp.on('Page.loadEventFired', (_, id) => { if (id === sessionId) resolve(); }));
    await send('Page.navigate', {url:'http://127.0.0.1:' + app.port + '/api-docs.html'});
    await loaded;
    const run = async () => {
      const {importBoardFiles} = await import('/board/board-import.js');
      const {ProjectSession} = await import('/session.js');
      const {createLocalProjectRepository} = await import('/local-projects.js');
      const {createTypedPageOperations} = await import('/core/typed-pages.js');
      const {createBlock, createPage} = await import('/core/wiki.js');
      const workspaceId = 'ws_' + 'd'.repeat(64);
      const repo = await createLocalProjectRepository({workspaceId});
      const session = new ProjectSession();
      session.workspace = {workspaceId};
      session.localRepository = repo;
      // The eager preview cache is specific to existing IndexedDB projects.
      // Newly created directory projects load every asset on demand.
      const {id} = await repo.create({name:'白板导入'});
      await session.openLocalProject(id);
      const canvas = document.createElement('canvas');
      canvas.width = 96; canvas.height = 48;
      canvas.getContext('2d').fillRect(0, 0, 96, 48);
      const blob = await new Promise(done => canvas.toBlob(done));
      const files = Array.from({length:1024}, (_, i) => new File([blob], i + '.png', {type:blob.type}));
      const elements = [];
      let serial = 0;
      const start = (await repo.read(id)).version;
      const result = await importBoardFiles({files, session, origin:{x:0, y:0}, check() {},
        makeId:() => 'item' + (++serial), onBatch:items => elements.push(...items)});
      if (result.failed) throw Error(result.errors.join(','));
      const record = await repo.read(id);
      const board = {version:1, elements};
      const {operations} = createTypedPageOperations('board', '照片', {board}, session.project);
      const assetId = elements[0].assetId;
      const page = createPage('图片引用', {blocks:[createBlock('image', {assetId, url:'local-asset:' + assetId})]});
      await session.commit([...operations, {kind:'page:add', page}]);
      const preview = await repo.listPreviewAssets(id);
      const fresh = await repo.read(id);
      const saved = fresh.project.resources[0].board.elements;
      const tile = await repo.readAssetBlob(id, saved[63].previewId);
      const original = await repo.readAssetBlob(id, saved[64].assetId);
      const bitmap = await createImageBitmap(tile.blob);
      const size = [bitmap.width, bitmap.height];
      bitmap.close();
      let conflict, missing;
      try { await repo.putAssets(id, [{name:'old.png', blob}], {expectedVersion:start}); }
      catch (error) { conflict = error.code; }
      saved[0].assetId = 'a_' + 'f'.repeat(32);
      try { await repo.save(id, fresh.project, {expectedVersion:fresh.version}); }
      catch (error) { missing = error.code; }
      repo.close();
      return {added:result.added, saved:saved.length, count:record.assetCount, versions:record.version - start,
        visible:preview.length, alias:preview[0]?.id === assetId, size, mime:tile.blob.type, bytes:original.blob.size === blob.size,
        conflict, missing};
    };
    const result = await send('Runtime.evaluate', {expression:'(' + run.toString() + ')()', awaitPromise:true, returnByValue:true});
    if (result.exceptionDetails) assert.fail(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    assert.deepEqual(result.result.value, {added:1024, saved:1024, count:1040, versions:16, visible:1, alias:true,
      size:[1024, 1024], mime:'image/webp', bytes:true, conflict:'LOCAL_CONFLICT', missing:'LOCAL_ASSET_MISSING'});
  });
