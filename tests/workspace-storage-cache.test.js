import test from 'node:test';
import { fixtureLink } from './helpers/filesystem.js';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, open, writeFile, lstat, rename, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createStorage } from '../server/storage.js';

const initialTime = '2026-11-04T10:00:00.000Z';
const savedTime = '2026-11-04T11:00:00.000Z';
const protectedAccess = { mode: 'protected', hasEditorPassword: true, hasReaderPassword: false };

function record(id, name, updatedAt = initialTime) {
  return {
    version: 1,
    project: {
      id, name, revision: 0, createdAt: initialTime, updatedAt,
      documents: [{ id: 'd_main', name: '图表', mode: 'graph', source: '', graph: {
        direction: 'LR', nodes: [{ id: 'n_root', label: '正文', x: 0, y: 0, width: 180, height: 72, shape: 'rounded', color: 'mint' }],
        edges: [], groups: [],
      } }],
      pages: [],
    },
    password: { algorithm: 'scrypt', salt: 'a'.repeat(32), hash: 'b'.repeat(128) },
    readerPassword: null, appliedOperations: [], dedupeFloorRevision: 0,
  };
}

async function environment(t, initialRecords = []) {
  const root = await mkdtemp(path.join(tmpdir(), 'wenshu-list-cache-'));
  const directory = path.join(root, 'data');
  await mkdir(directory);
  const filename = id => path.join(directory, `${id}.json`);
  const write = value => writeFile(filename(value.project.id), `${JSON.stringify(value)}\n`);
  for (const value of initialRecords) await write(value);
  const storage = await createStorage(directory);
  t.after(async () => { await storage.close(); await rm(root, { recursive: true, force: true }); });
  return { root, directory, filename, write, storage };
}

// Observe actual I/O without replacing filesystem results or adding a storage debug API.
async function observeBodyReads(t, filename) {
  const probe = await open(filename, 'r');
  const prototype = Object.getPrototypeOf(probe), originalRead = prototype.readFile;
  await probe.close();
  let count = 0, bytes = 0;
  t.mock.method(prototype, 'readFile', async function (...args) {
    const value = await originalRead.apply(this, args);
    count++;
    bytes += Buffer.byteLength(value);
    return value;
  });
  return { get count() { return count; }, get bytes() { return bytes; }, reset() { count = 0; bytes = 0; } };
}

test('unchanged directory refresh reuses validated summaries without reading project bodies', async t => {
  const h = await environment(t, [record('p_one', '项目甲')]);
  const first = await h.storage.listProjects();
  const reads = await observeBodyReads(t, h.filename('p_one'));
  first[0].name = '调用方修改';
  first[0].access.mode = 'open'; // A caller must not mutate later policy summaries.
  first[0].documents = ['不能污染缓存'];
  for (let refresh = 0; refresh < 2; refresh++) {
    assert.deepEqual(await h.storage.listProjects(), [{ id: 'p_one', name: '项目甲', updatedAt: initialTime, access: protectedAccess }]);
  }
  assert.equal(reads.count, 0, 'unchanged refresh must not read or revalidate complete project files');
  assert.equal(reads.bytes, 0);
});

test('successful save refreshes only the changed summary and the next unchanged refresh reads no body', async t => {
  const h = await environment(t, [record('p_one', '项目甲'), record('p_two', '项目乙')]);
  await h.storage.listProjects();
  const reads = await observeBodyReads(t, h.filename('p_one'));
  const previous = h.storage.records.get('p_one');
  const next = structuredClone(previous);
  Object.assign(next.project, { name: '保存后的项目', revision: 1, updatedAt: savedTime });
  await h.storage.save(next, previous);
  assert.deepEqual(await h.storage.listProjects(), [
    { id: 'p_one', name: '保存后的项目', updatedAt: savedTime, access: protectedAccess },
    { id: 'p_two', name: '项目乙', updatedAt: initialTime, access: protectedAccess },
  ]);
  assert.equal(reads.count, 1, 'only the saved file needs full validation');
  assert.equal(h.storage.records.get('p_one'), next);
  reads.reset();
  await h.storage.listProjects();
  assert.equal(reads.count, 0);
});

test('cached entries disappear after deletion, directory or invalid record replacement and return after repair', async t => {
  const originals = [record('p_missing', '已移走'), record('p_link', '链接替换'), record('p_dir', '目录替换'), record('p_bad', '记录损坏'), record('p_keep', '仍可使用')];
  const h = await environment(t, originals);
  await h.storage.listProjects();
  const reads = await observeBodyReads(t, h.filename('p_keep'));
  const outside = path.join(h.root, 'outside.json');
  await writeFile(outside, JSON.stringify(originals[1]));
  await rm(h.filename('p_missing'));
  await rm(h.filename('p_link'));
  const linked=await fixtureLink(t,outside,h.filename('p_link'),{label:'cached project record symbolic-link rejection'});
  await rm(h.filename('p_dir'));
  await mkdir(h.filename('p_dir'));
  const broken = structuredClone(originals[3]);
  broken.password.hash = 'invalid'; // Valid JSON and project; full record validation must still run.
  await h.write(broken);
  assert.deepEqual(await h.storage.listProjects(), [{ id: 'p_keep', name: '仍可使用', updatedAt: initialTime, access: protectedAccess }]);
  assert.equal(reads.count, 1, 'only the damaged regular file is read; cached files and links are not');
  assert.equal(h.storage.records.size, originals.length, 'listing never changes loaded records or authorization');
  if(linked)await rm(h.filename('p_link'));
  await rm(h.filename('p_dir'), { recursive: true });
  for (const original of originals.slice(0, 4)) await h.write(original);
  assert.deepEqual((await h.storage.listProjects()).map(item => item.id), ['p_bad', 'p_dir', 'p_keep', 'p_link', 'p_missing']);
  reads.reset();
  await h.storage.listProjects();
  assert.equal(reads.count, 0, 'repaired records can populate the cache again');
});

test('same inode and size with restored mtime still refreshes via ctime without replacing runtime credentials', async t => {
  const original = record('p_one', '项目甲');
  const h = await environment(t, [original]);
  const filename = h.filename('p_one');
  // An exactly representable whole-second mtime can be restored without rounding.
  const mtimeSeconds = 1700000000;
  await utimes(filename, mtimeSeconds, mtimeSeconds);
  await h.storage.listProjects();
  const before = await lstat(filename, { bigint: true });
  const running = h.storage.records.get('p_one');
  const changed = structuredClone(original);
  changed.project.name = '项目乙';
  changed.password.hash = 'c'.repeat(128);
  // Rapid updates can share a ctime tick. Retry the fixture write until the change is observable.
  const deadline = performance.now() + 1000;
  let after;
  do {
    await h.write(changed);
    await utimes(filename, mtimeSeconds, mtimeSeconds);
    after = await lstat(filename, { bigint: true });
    if (after.ctimeNs !== before.ctimeNs) break;
    await delay(10);
  } while (performance.now() < deadline);
  assert.equal(after.dev, before.dev);
  assert.equal(after.ino, before.ino);
  assert.equal(after.size, before.size);
  assert.equal(after.mtimeNs, before.mtimeNs);
  assert.notEqual(after.ctimeNs, before.ctimeNs, 'fixture must change ctime while preserving the other fingerprint fields');
  assert.deepEqual(await h.storage.listProjects(), [{ id: 'p_one', name: '项目乙', updatedAt: initialTime, access: protectedAccess }]);
  assert.equal(h.storage.records.get('p_one'), running);
  assert.equal(running.project.name, '项目甲');
  assert.equal(running.password.hash, 'b'.repeat(128));
});

test('atomic file replacement is revalidated and does not admit a mismatched project id', async t => {
  const h = await environment(t, [record('p_one', '项目甲')]);
  await h.storage.listProjects();
  const replacement = path.join(h.directory, 'replacement.tmp');
  await writeFile(replacement, JSON.stringify(record('p_one', '替换后的项目')));
  await rename(replacement, h.filename('p_one'));
  assert.deepEqual(await h.storage.listProjects(), [{ id: 'p_one', name: '替换后的项目', updatedAt: initialTime, access: protectedAccess }]);
  await writeFile(replacement, JSON.stringify(record('p_other', '不匹配的项目')));
  await rename(replacement, h.filename('p_one'));
  assert.deepEqual(await h.storage.listProjects(), []);
  assert.equal(h.storage.records.get('p_one').project.name, '项目甲');
});

test('an old open file spanning a save cannot seed a stale summary with the new file fingerprint', async t => {
  const h = await environment(t, [record('p_one', '项目甲')]);
  await h.storage.listProjects();
  await h.write(record('p_one', '旧句柄的项目'));
  const previous = h.storage.records.get('p_one');
  const next = structuredClone(previous);
  Object.assign(next.project, { name: '并发保存后的项目', revision: 1, updatedAt: savedTime });
  const probe = await open(h.filename('p_one'), 'r');
  const prototype = Object.getPrototypeOf(probe), originalRead = prototype.readFile;
  await probe.close();
  let saved = false,sharingViolation=null;
  t.mock.method(prototype, 'readFile', async function (...args) {
    const value = await originalRead.apply(this, args);
    if (!saved) {
      saved = true;
      try{await h.storage.save(next, previous);}catch(error){
        if(process.platform!=='win32'||!['EPERM','EACCES'].includes(error.code))throw error;
        sharingViolation=error;
      }
    }
    return value;
  });
  await h.storage.listProjects();
  assert.equal(saved, true, 'save must occur after the old file contents were read');
  t.mock.restoreAll();
  if(sharingViolation){
    assert.equal(sharingViolation.committed,false,'an open-file replacement refusal must not publish the save');
    assert.equal(h.storage.records.get('p_one'),previous,'failed replacement must retain acknowledged data');
    await h.storage.save(next,previous); // The reader has now closed its handle.
  }
  for (let refresh = 0; refresh < 2; refresh++) {
    assert.deepEqual(await h.storage.listProjects(), [{ id: 'p_one', name: '并发保存后的项目', updatedAt: savedTime, access: protectedAccess }]);
  }
});

test('summary caches remain isolated for the same project id in separate storage directories', async t => {
  const first = await environment(t, [record('p_shared', '目录甲')]);
  const second = await environment(t, [record('p_shared', '目录乙')]);
  for (let refresh = 0; refresh < 2; refresh++) {
    assert.deepEqual(await first.storage.listProjects(), [{ id: 'p_shared', name: '目录甲', updatedAt: initialTime, access: protectedAccess }]);
    assert.deepEqual(await second.storage.listProjects(), [{ id: 'p_shared', name: '目录乙', updatedAt: initialTime, access: protectedAccess }]);
  }
});
