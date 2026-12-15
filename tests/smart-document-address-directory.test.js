import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadSmartAddressChildren } from '../public/core/smart-document-address-directory.js';

const base = '/vendor/address-regions/';
const province = '110000000000';
const city = '110100000000';
const county = '110106000000';
const town = '110106101000';
const village = '11010610121610000004';

test('loads five levels from the installed same-origin directory', async context => {
  const urls = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.mode, 'same-origin');
    assert.equal(options.redirect, 'error');
    urls.push(url);
    const file = new URL(`../public${url}`, import.meta.url);
    return new Response(await readFile(file), { headers: { 'Content-Type': 'application/json' } });
  });
  for (const [parent, child] of [['', province], [province, city], [city, county], [county, town], [town, village]]) {
    const entries = await loadSmartAddressChildren(parent);
    assert.ok(entries.some(({ id, name }) => id === child && name.trim()));
  }
  assert.deepEqual(await loadSmartAddressChildren(village), []);
  const reassignedVillage = { id: '11010620321610000014', name: '南苑村' };
  assert.ok((await loadSmartAddressChildren('110106005000')).some(entry => entry.id === reassignedVillage.id && entry.name === reassignedVillage.name));
  assert.ok(!(await loadSmartAddressChildren('110106203000')).some(entry => entry.id === reassignedVillage.id));
  assert.deepEqual(urls, [`${base}provinces.json`, `${base}provinces/11.json`, `${base}villages/1101.json`]);
});

test('rejects unsafe IDs, handles cancellation and retries failed loads', async context => {
  const parent = '440305000000';
  const controller = new AbortController();
  let attempts = 0;
  const fetch = context.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, `${base}provinces/44.json`);
    assert.equal(options.signal, controller.signal);
    if (++attempts === 1) return new Response(null, { status: 503 });
    const list = [['440305001000', '同名街道'], ['440305002000', '同名街道']];
    return Response.json({ [parent]: list });
  });
  await assert.rejects(loadSmartAddressChildren('../other.json'), /标识/);
  const cancelled = AbortSignal.abort();
  await assert.rejects(loadSmartAddressChildren(parent, { signal: cancelled }), { name: 'AbortError' });
  await assert.rejects(loadSmartAddressChildren(parent, { signal: controller.signal }), /503/);
  assert.deepEqual(await loadSmartAddressChildren(parent, { signal: controller.signal }), [
    { id: '440305001000', name: '同名街道' }, { id: '440305002000', name: '同名街道' },
  ]);
  assert.equal(fetch.mock.callCount(), 2);
});

test('the installed shards match the locked release manifest and published coverage', async () => {
  const root = new URL('../public/vendor/address-regions/', import.meta.url);
  const manifest = JSON.parse(await readFile(new URL('MANIFEST.json', root), 'utf8'));
  assert.equal(manifest.format, 'wenshu-address-regions');
  assert.equal(manifest.version, 1);
  assert.equal(manifest.source.sha256, 'd5b7233644b0e1620b79f08795f17506a30748f7ddb99a5f8b6443f4c8649192');
  assert.equal(manifest.source.license, 'CC-BY-4.0');
  const { counties, townships, villages, sourceVillages, unmatchedVillages } = manifest.counts;
  assert.deepEqual([counties, townships, villages, sourceVillages], [2847, 38749, 601338, 604626]);
  assert.deepEqual(unmatchedVillages, { unknownTown: 2560, invalidTown: 48, missingTown: 0, missingCounty: 679, crossCounty: 0, invalidCode: 1 });
  let publishedVillages = 0;
  for (const [path, { bytes, sha256 }] of Object.entries(manifest.files)) {
    assert.match(path, /^(?:provinces\.json|provinces\/[0-9]{2}\.json|villages\/[0-9]{4}\.json)$/);
    const contents = await readFile(new URL(path, root));
    assert.equal(contents.length, bytes, path);
    assert.equal(createHash('sha256').update(contents).digest('hex'), sha256, path);
    if (path.startsWith('villages/')) {
      for (const entries of Object.values(JSON.parse(contents))) publishedVillages += entries.length;
    }
  }
  assert.equal(publishedVillages, villages);
});
