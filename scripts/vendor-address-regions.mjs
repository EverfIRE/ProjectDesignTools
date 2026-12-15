import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const source = {
  name: 'real-china-division', version: '0.3.0',
  url: 'https://github.com/nbsetsail/real-china-division/releases/tag/0.3.0',
  license: 'CC-BY-4.0', sha256: 'd5b7233644b0e1620b79f08795f17506a30748f7ddb99a5f8b6443f4c8649192',
};
const releaseFolder = `${source.name}-data-${source.version}`;
const target = fileURLToPath(new URL('../public/vendor/address-regions/', import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const divisionId = /^[0-9]{12}$/;
const villageId = /^[0-9]{20}$/;
const groups = {
  1101: '市辖区', 1201: '市辖区', 3101: '市辖区', 5001: '市辖区', 5002: '县',
  4190: '省直辖县级行政区划', 4290: '省直辖县级行政区划', 4690: '省直辖县级行政区划', 6590: '自治区直辖县级行政区划',
};

function readPinnedArchive(archive) {
  if (sha256(archive) !== source.sha256) throw Error(`行政区划源包 SHA-256 与锁定版本 ${source.version} 不一致`);
  const tar = gunzipSync(archive);
  const files = new Map();
  // The locked GitHub release is a regular tar with POSIX 512-byte headers.
  for (let offset = 0; offset + 512 <= tar.length && tar[offset];) {
    const name = tar.toString('utf8', offset, offset + 100).split('\0')[0];
    const bytes = parseInt(tar.toString('ascii', offset + 124, offset + 136), 8);
    const start = offset + 512;
    if (!Number.isSafeInteger(bytes) || start + bytes > tar.length) throw Error('行政区划源包归档头无效');
    files.set(name, tar.subarray(start, start + bytes));
    offset = start + Math.ceil(bytes / 512) * 512;
  }
  const manifest = JSON.parse(files.get(`${releaseFolder}/DATA_MANIFEST.json`).toString('utf8'));
  const read = name => {
    const entry = manifest.files.find(item => item.name === name);
    const data = files.get(`${releaseFolder}/${name}`);
    if (!entry || !data || data.length !== entry.bytes || sha256(data) !== entry.sha256) throw Error(`行政区划源文件校验失败 ${name}`);
    return JSON.parse((entry.gz ? gunzipSync(data) : data).toString('utf8'));
  };
  return { provinces: read('divisions_v1.json').provinces, townships: read('townships_v1.json'), villages: read('villages_v1.json.gz') };
}

function makeDirectory({ provinces, townships, villages }) {
  const roots = [];
  const provinceShards = new Map(), villageShards = new Map();
  const countyIds = new Set(), townParents = new Map(), villageIds = new Set();
  const unmatchedVillages = { unknownTown: 0, invalidTown: 0, missingTown: 0, missingCounty: 0, crossCounty: 0, invalidCode: 0 };
  const counts = { provinces: 0, cities: 0, counties: 0, townships: 0, villages: 0, sourceVillages: 0, unmatchedVillages };

  function append(children, id, name, validId = divisionId) {
    if (!validId.test(id) || typeof name !== 'string' || !name.trim()) throw Error(`行政区划条目无效 ${id}`);
    children.push([id, name]);
  }

  for (const [provinceName, province] of Object.entries(provinces)) {
    const provinceId = province.code;
    const shard = {};
    provinceShards.set(provinceId.slice(0, 2), shard);
    append(roots, provinceId, provinceName);
    counts.provinces++;
    const cities = shard[provinceId] = [];
    for (const [cityName, city] of Object.entries(province.cities)) {
      if (city.code) {
        append(cities, city.code, cityName);
        shard[city.code] = [];
        counts.cities++;
      }
      for (const [countyName, countyId] of Object.entries(city.counties)) {
        const prefix = countyId.slice(0, 4);
        const cityId = city.code ?? `${prefix}00000000`;
        if (!city.code && !shard[cityId]) {
          append(cities, cityId, groups[prefix]);
          shard[cityId] = [];
          counts.cities++;
        }
        if (countyIds.has(countyId)) throw Error(`区县代码重复 ${countyId}`);
        append(shard[cityId], countyId, countyName);
        countyIds.add(countyId);
        counts.counties++;
      }
    }
  }

  for (const [countyId, { townships: names }] of Object.entries(townships)) {
    const shard = provinceShards.get(countyId.slice(0, 2));
    if (!countyIds.has(countyId)) throw Error(`乡镇所属区县不存在 ${countyId}`);
    const children = shard[countyId] = [];
    for (const [name, id] of Object.entries(names)) {
      const prefix = id.slice(0, 4);
      if (!id.endsWith('000') || townParents.has(id)) throw Error(`乡镇代码无效或重复 ${id}`);
      append(children, id, name);
      townParents.set(id, countyId);
      if (!villageShards.has(prefix)) villageShards.set(prefix, {});
      counts.townships++;
    }
  }

  for (const [countyId, group] of Object.entries(villages)) {
    for (const { code, name, town } of group.villages) {
      counts.sourceVillages++;
      if (typeof code !== 'string' || !villageId.test(code)) { unmatchedVillages.invalidCode++; continue; }
      if (villageIds.has(code)) throw Error(`村或社区代码重复 ${code}`);
      villageIds.add(code);
      if (!town) { unmatchedVillages.missingTown++; continue; }
      if (!/^[0-9]{9}$/.test(town)) { unmatchedVillages.invalidTown++; continue; }
      const parentId = `${town}000`;
      const parentCounty = townParents.get(parentId);
      if (parentCounty !== countyId) {
        if (parentCounty) unmatchedVillages.crossCounty++;
        else if (Object.hasOwn(townships, countyId)) unmatchedVillages.unknownTown++;
        else unmatchedVillages.missingCounty++;
        continue;
      }
      const shard = villageShards.get(parentId.slice(0, 4));
      append(shard[parentId] ??= [], code, name, villageId);
      counts.villages++;
    }
  }

  const byCode = (left, right) => left[0] < right[0] ? -1 : 1;
  const content = new Map([['provinces.json', roots.sort(byCode)]]);
  for (const [folder, shards] of [['provinces', provinceShards], ['villages', villageShards]]) {
    for (const key of [...shards.keys()].sort()) {
      const entries = Object.entries(shards.get(key)).sort(byCode);
      content.set(`${folder}/${key}.json`, Object.fromEntries(entries.map(([id, children]) => [id, children.sort(byCode)])));
    }
  }
  return { counts, content };
}

const [archivePath, ...extra] = process.argv.slice(2);
if (!archivePath || extra.length) throw Error('用法为 node scripts/vendor-address-regions.mjs <已下载的 real-china-division-data-0.3.0.tar.gz>');
const { counts, content } = makeDirectory(readPinnedArchive(await readFile(archivePath)));
const files = {};
for (const [relativePath, payload] of content) {
  const file = join(target, relativePath);
  const bytes = Buffer.from(`${JSON.stringify(payload)}\n`);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, bytes);
  files[relativePath] = { bytes: bytes.length, sha256: sha256(bytes) };
}
const manifest = { format: 'wenshu-address-regions', version: 1, source, counts, files };
await writeFile(join(target, 'MANIFEST.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`生成 ${content.size} 个区划目录文件。`);
console.log(JSON.stringify(counts));
