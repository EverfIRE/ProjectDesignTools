import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {createBoardMedia, readBoardBlob} from '../public/board/board-media.js';

const id = i => 'a_' + i.toString(16).padStart(32, '0');
const asset = new Blob(['fixture'], {type: 'image/webp'});
const media = i => ({
  kind: 'media', id: 'm' + i, assetId: id(i), name: i + '.png', mime: 'image/png',
  x: (i % 200) * 160, y: Math.floor(i / 200) * 80, w: 160, h: 80,
  previewId: id(30000 + Math.floor(i / 64)), previewIndex: i % 64,
});
const camera = {zoom: 1, x: 0, y: 0};
const local = readAssetBlob => ({isShared: false, activeLocalProjectId: 'PROJECT', localRepository: {readAssetBlob}});
function replaceGlobal(t, name, value) {
  const original = globalThis[name];
  globalThis[name] = value;
  t.after(() => { if (original === undefined) delete globalThis[name]; else globalThis[name] = original; });
}
function fixture(t, {read = async () => ({blob: asset}), ready = () => {}, current = () => true} = {}) {
  const reads = [], bitmaps = [], draws = [];
  let peak = 0, running = 0, redraws = 0;
  const session = local(async (project, key) => {
    assert.equal(project, 'PROJECT');
    reads.push(key); peak = Math.max(peak, ++running);
    try { return await read(key); } finally { running--; }
  });
  replaceGlobal(t, 'createImageBitmap', async (blob, options) => {
    assert.equal(blob, asset);
    const bitmap = {width: options.resizeWidth, height: options.resizeHeight, closed: false, close() { this.closed = true; }};
    bitmaps.push(bitmap);
    await ready();
    return bitmap;
  });
  const board = createBoardMedia({session, mark() { redraws++; }, sameSession: current});
  const ctx = {drawImage(...args) { draws.push(args); }};
  t.after(board.destroy);
  return {board, reads, bitmaps, ctx, draws, peak: () => peak, redraws: () => redraws};
}

test('20,000 visible tiles share 313 downsized sheets, drain a bounded queue and remain resident between frames', async t => {
  const f = fixture(t);
  const all = Array.from({length: 20000}, (_, i) => media(i));
  const prepare = () => f.board.prepare(all, {...camera, zoom: 0.1}, 3200, 800, 2);
  prepare();
  assert.equal(f.board.stats().active, 4);
  assert.equal(f.board.stats().queued, 309);
  await tick();
  assert.equal(f.peak(), 4);
  assert.equal(f.reads.length, 313);
  assert.equal(new Set(f.reads).size, 313);
  assert.equal(f.board.stats().bytes, 313 * 256 * 256 * 4);
  prepare();
  await tick();
  assert.equal(f.reads.length, 313);
  f.board.draw(f.ctx, all[63]);
  assert.deepEqual(f.draws[0].slice(1), [224, 232, 32, 16, 63 * 160, 0, 160, 80]);
  f.board.destroy();
  assert.equal(f.board.stats().bytes, 0);
  assert.ok(f.bitmaps.every(bitmap => bitmap.closed));
});

test('a larger view upgrades images and GIFs while video stays on its poster', async t => {
  const f = fixture(t);
  const items = [media(0), {...media(1), mime: 'video/mp4'}, {...media(2), mime: 'image/gif'}];
  f.board.prepare(items, {...camera, zoom: .2}, 1200, 800);
  await tick();
  assert.deepEqual(f.reads, [items[0].previewId]);
  f.board.prepare(items, camera, 1200, 800);
  await tick();
  assert.ok(f.reads.includes(items[0].assetId));
  assert.ok(f.reads.includes(items[2].assetId));
  assert.ok(!f.reads.includes(items[1].assetId));
  f.board.draw(f.ctx, items[0]);
  assert.deepEqual(f.draws[0].slice(1), [0, 0, 160, 80]);
  assert.equal(f.draws[0][0].width, 256);
  assert.equal(f.draws[0][0].height, 128);
  const reads = f.reads.length;
  f.board.prepare(items, {...camera, zoom: .2}, 1200, 800);
  await tick();
  assert.equal(f.reads.length, reads, 'a small zoom-out should reuse the larger sheet');
});

test('sparse sheets all get a preview, and visiting new groups evicts older bitmaps within the byte cap', async t => {
  const f = fixture(t);
  const sparse = Array.from({length: 1024}, (_, i) => ({...media(i), previewId: id(50000 + i), previewIndex: 0}));
  f.board.prepare(sparse, {...camera, zoom: .05}, 1200, 800);
  await tick();
  assert.equal(f.board.stats().entries, 1024);
  assert.equal(f.reads.length, 1024);
  for (const item of sparse) f.board.draw(f.ctx, item);
  assert.equal(f.draws.length, 1024);
  for (let i = 0; i < 3; ++i) {
    const next = Array.from({length: 16}, (_, j) => media(64 * (i * 16 + j)));
    f.board.prepare(next, {...camera, zoom: .8}, 1200, 800);
    await tick();
    assert.ok(f.board.stats().bytes <= 128 * 1024 * 1024);
  }
  assert.equal(f.board.stats().entries, 32);
  assert.ok(f.bitmaps[0].closed);
});

test('moving away drops obsolete queued requests and closes late decodes', async t => {
  const pending = Promise.withResolvers();
  const f = fixture(t, {ready: () => pending.promise});
  f.board.prepare(Array.from({length: 30}, (_, i) => media(64 * i)), {...camera, zoom: .2}, 640, 480);
  await tick();
  assert.equal(f.bitmaps.length, 4);
  f.board.prepare([], camera, 640, 480);
  pending.resolve();
  await tick();
  assert.equal(f.reads.length, 4);
  assert.ok(f.bitmaps.every(bitmap => bitmap.closed));
  assert.equal(f.board.stats().entries, 0);
});

test('a closed board releases late results and cannot request a redraw or more assets', async t => {
  const pending = Promise.withResolvers();
  const f = fixture(t, {ready: () => pending.promise});
  f.board.prepare([media(0)], camera, 640, 480);
  await tick();
  f.board.destroy();
  pending.resolve();
  await tick();
  assert.ok(f.bitmaps.every(bitmap => bitmap.closed));
  assert.equal(f.redraws(), 0);
  await assert.rejects(f.board.drawExport(f.ctx, media(0), 1), /会话已改变/);
});

test('PNG export keeps one atlas outside the viewport cache and reports missing media by name', async t => {
  const f = fixture(t, {read: async key => {
    if (key === id(99)) throw Error('找不到原件');
    return {blob: asset};
  }});
  for (let i = 0; i < 64; ++i) await f.board.drawExport(f.ctx, media(i), .5);
  assert.equal(f.draws.length, 64);
  assert.equal(f.reads.length, 1);
  assert.equal(f.board.stats().bytes, 0);
  assert.equal(f.board.stats().exportBytes, 1024 * 1024 * 4);
  await f.board.drawExport(f.ctx, {...media(1), mime: 'video/mp4'}, 2);
  assert.equal(f.reads.length, 1);
  await assert.rejects(f.board.drawExport(f.ctx, media(99), 1), /99.png.*找不到原件/);
  await f.board.drawExport(f.ctx, media(100), 1);
  assert.equal(f.draws.length, 66);
  assert.ok(f.bitmaps[0].closed);
});

test('shared reads restrict the URL to an authenticated project path and check session after await', async t => {
  const session = {isShared: true, project: {id: 'P'}, room: {token: 'fixture'}};
  let requests = 0;
  replaceGlobal(t, 'fetch', async (url, options) => {
    requests++;
    assert.equal(url, '/api/projects/P/assets/' + id(0));
    assert.equal(options.headers.Authorization, 'Bearer fixture');
    assert.equal(options.mode, 'same-origin');
    assert.equal(options.redirect, 'error');
    if (requests === 2) session.room.token = 'changed';
    return new Response(asset);
  });
  await assert.rejects(readBoardBlob(session, '../other'), /引用无效/);
  assert.equal(requests, 0);
  assert.equal((await readBoardBlob(session, id(0))).type, 'image/webp');
  await assert.rejects(readBoardBlob(session, id(0)), /会话已改变/);
  session.room.token = '';
  await assert.rejects(readBoardBlob(session, id(0)), /会话已改变/);
  assert.equal(requests, 2);
});

test('a failed thumbnail does not hammer storage on redraw and images can fall back to their originals', async t => {
  const item = media(0);
  const f = fixture(t, {read: async key => {
    if (key === item.previewId) throw Error('missing');
    return {blob: asset};
  }});
  for (let i = 0; i < 4; i++) {
    f.board.prepare([item], {...camera, zoom: .3}, 640, 480);
    await tick();
  }
  assert.deepEqual(f.reads, [item.previewId, item.assetId]);
  assert.equal(f.board.stats().failed, 1);
  assert.equal(f.board.stats().entries, 1);
});
