import test from 'node:test';
import assert from 'node:assert/strict';
import { hostWpsApplication } from './helpers/wps-application-fixture.js';
import { applySmartDocumentOperations, createSmartDocument } from '../public/core/smart-document.js';
import { projectSmartRecordDraft } from '../public/core/smart-document-query.js';

test('cloud selection needs a matching browser grant and writable WPS project session', async t => {
  let calls = 0;
  let finishList, beginList;
  const waiting = new Promise(resolve => { beginList = resolve; });
  const blocked = new Promise(resolve => { finishList = resolve; });
  const h = await hostWpsApplication({ wpsCloudFiles: {
    async list({ accessToken, view, query }) {
      assert.match(accessToken, /^[a-f0-9]{48}$/);
      calls++;
      if (query === '授权过期') throw Object.assign(Error('expired upstream credential'), { code: 'WPS_CLOUD_REAUTHORIZE' });
      if (query === '并发撤回') { beginList(); await blocked; }
      assert.ok(['recent', 'starred', 'frequent'].includes(view) || view === 'all' && query === '跨盘');
      return { items: [{ kind: 'file', driveId: 'drive_1', fileId: 'file_1', name: '云端测试', selectable: true }] };
    },
    async select({ accessToken, entries }) {
      assert.match(accessToken, /^[a-f0-9]{48}$/);
      assert.deepEqual(entries, [{ driveId: 'drive_1', fileId: 'file_1' }]);
      calls++;
      return { files: [{ name: '云端测试', url: 'https://365.kdocs.cn/l/testReference' }] };
    },
  } });
  t.after(async () => { finishList(); await h.close(); });
  const cookie = await h.nodeLogin();
  const created = await h.request('/api/projects', { cookie, body: { name: '云文件权限', accessMode: 'wps',
    wpsMembers: [{ companyId: 'company', userId: 'reader', role: 'reader' }] } });
  assert.equal(created.status, 201);
  const { project, token } = created.data;
  const base = `/api/projects/${project.id}/wps-cloud-files`;
  assert.deepEqual((await h.request(`${base}/status`, { token, cookie })).data, { available: true, authorized: false });
  assert.equal((await h.request(`${base}?view=recent`, { token, cookie })).status, 401);
  const globalSearch = `${base}?view=all&query=${encodeURIComponent('跨盘')}`;
  assert.equal((await h.request(globalSearch, { token, cookie })).status, 401);
  assert.equal((await h.request(`${base}?view=starred`, { token, cookie })).status, 401);
  assert.equal(calls, 0);

  const authorization = await h.nodeAuthorizeCloud(cookie);
  assert.equal(new URL(authorization.headers.get('location'), h.url).searchParams.has('error'), false);
  assert.deepEqual((await h.request(`${base}/status`, { token, cookie })).data, { available: true, authorized: true });
  assert.equal((await h.request(`${base}?view=recent`, { token })).status, 401);
  const otherCookie = await h.nodeLogin('reader');
  const reader = await h.request(`/api/projects/${project.id}/join`, { cookie: otherCookie, body: {} });
  assert.equal((await h.request(`${base}?view=recent`, { token: reader.data.token, cookie: otherCookie })).status, 403);
  assert.equal((await h.request(globalSearch, { token: reader.data.token, cookie: otherCookie })).status, 403);
  assert.equal((await h.request(`${base}?view=frequent`, { token: reader.data.token, cookie: otherCookie })).status, 403);
  assert.equal((await h.request(`${base}?view=recent`, { token, cookie: otherCookie })).status, 401);
  assert.equal((await h.request(`${base}?view=folder&driveId=..`, { token, cookie })).status, 400);
  assert.equal((await h.request(`${base}?view=all&url=https://example.invalid`, { token, cookie })).status, 400);
  assert.equal((await h.request(`${base}?view=all&query=%20%20`, { token, cookie })).status, 400);
  assert.equal((await h.request(globalSearch + '&driveId=drive_2', { token, cookie })).status, 400);
  const entries = [{ driveId: 'drive_1', fileId: 'file_1' }];
  assert.equal((await h.request(`${base}/select`, { token, cookie, body: { entries: [...entries, ...entries] } })).status, 400);
  assert.equal(calls, 0);
  const listing = await h.request(`${base}?view=recent`, { token, cookie });
  assert.equal(listing.status, 200);
  assert.equal(listing.headers.get('cache-control'), 'no-store');
  assert.equal(listing.data.items[0].fileId, 'file_1');
  assert.deepEqual((await h.request(globalSearch, { token, cookie })).data, listing.data);
  for (const view of ['starred', 'frequent']) {
    const favorites = await h.request(`${base}?view=${view}`, { token, cookie });
    assert.equal(favorites.status, 200);
    assert.deepEqual(favorites.data, listing.data);
  }
  assert.deepEqual((await h.request(`${base}/select`, { token, cookie, body: { entries } })).data,
    { files: [{ name: '云端测试', url: 'https://365.kdocs.cn/l/testReference' }] });
  assert.equal(calls, 5);
  const expired = await h.request(`${base}?view=recent&query=${encodeURIComponent('授权过期')}`, { token, cookie });
  assert.equal(expired.status, 401);
  assert.equal(expired.data.code, 'WPS_CLOUD_REAUTHORIZE');
  assert.deepEqual((await h.request(`${base}/status`, { token, cookie })).data, { available: true, authorized: false });
  h.setActor('owner');
  assert.equal(new URL((await h.nodeAuthorizeCloud(cookie)).headers.get('location'), h.url).searchParams.has('error'), false);
  const pending = h.request(`${base}?view=recent&query=${encodeURIComponent('并发撤回')}`, { token, cookie });
  await Promise.race([waiting, pending.then(response => assert.fail(`Listing returned before the fixture was entered: ${response.status}`))]);
  try {
    assert.equal((await h.request('/api/auth/wps/logout', { cookie, body: {} })).status, 200);
  } finally { finishList(); }
  assert.equal((await pending).status, 401);
});

test('WPS downloaders can download only a saved, still-authorized attachment using their own cloud grant', async t => {
  const url = 'https://365.kdocs.cn/l/savedCloudFile';
  const wpsSource = { driveId: 'drive_1', fileId: 'file_1' };
  const body = { url, wpsSource }, resultUrl = 'https://storage.wps.cn/object?mock_signature=private';
  const attachment = { ...body, name: '已保存的云端附件' };
  const grants = new Set();
  let mode = 'allow', start, release;
  const started = new Promise(resolve => { start = resolve; });
  const released = new Promise(resolve => { release = resolve; });
  const h = await hostWpsApplication({ wpsCloudFiles: {
    async download({ accessToken, url, wpsSource, signal }) {
      assert.deepEqual({ url, wpsSource }, body);
      assert.match(accessToken, /^[a-f0-9]{48}$/u);
      assert.equal(signal.aborted, false);
      grants.add(accessToken);
      if (mode === 'paused') { start(); await released; }
      if (mode === 'denied') throw Object.assign(Error('无下载权限'), { status: 403, code: 'WPS_CLOUD_DOWNLOAD_DENIED' });
      if (mode === 'expired') throw Object.assign(Error('授权失效'), { code: 'WPS_CLOUD_REAUTHORIZE' });
      return { url: resultUrl, upstreamToken: accessToken };
    },
  } });
  t.after(async () => { release(); await h.close(); });
  const ownerCookie = await h.nodeLogin();
  const initial = applySmartDocumentOperations(createSmartDocument(), [
    { type: 'field:add', tableId: 'table_1', field: { id: 'files', title: '附件', type: 'attachment' } },
    { type: 'record:add', tableId: 'table_1', record: { id: 'record_1', values: { field_1: '文档', files: [attachment] } } },
    { type: 'record:add', tableId: 'table_1', record: { id: 'record_2', values: { field_1: '旧链接', files: [{ url: 'https://365.kdocs.cn/l/oldLink', name: '旧链接' }] } } },
  ]);
  const created = await h.request('/api/projects', { cookie: ownerCookie, body: { name: '附件原件下载', accessMode: 'wps',
    resources: [{ type: 'smartTable', id: 'resource_1', name: '云附件表', smartTable: initial }],
    wpsMembers: [{ companyId: 'company', userId: 'reader', role: 'downloader' }] } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { project, token } = created.data;
  const base = `/api/projects/${project.id}/wps-cloud-files`;
  const owner = { token, cookie: ownerCookie };
  const check = (session, requested = body) => h.request(base + '/download', { ...session, body: requested });
  await h.nodeAuthorizeCloud(ownerCookie);
  const readerCookie = await h.nodeLogin('reader');
  const joined = await h.request(`/api/projects/${project.id}/join`, { cookie: readerCookie, body: {} });
  assert.equal(joined.status, 200, JSON.stringify(joined.data));
  const reader = { token: joined.data.token, cookie: readerCookie };
  assert.deepEqual((await h.request(base + '/status', reader)).data, { available: true, authorized: false });
  assert.equal((await check(reader)).data.code, 'WPS_CLOUD_REAUTHORIZE');
  assert.equal(grants.size, 0);
  await h.nodeAuthorizeCloud(readerCookie);
  assert.deepEqual((await h.request(base + '/status', reader)).data, { available: true, authorized: true });
  assert.equal((await h.request(base + '?view=recent', reader)).data.code, 'READ_ONLY');
  assert.equal((await check({ ...reader, cookie: ownerCookie })).data.code, 'WPS_LOGIN_REQUIRED');
  for (const forged of [
    { ...body, url: 'https://365.kdocs.cn/l/oldLink' }, { ...body, wpsSource: { ...wpsSource, fileId: 'other' } },
  ]) assert.equal((await check(reader, forged)).data.code, 'WPS_CLOUD_ATTACHMENT_NOT_LINKED');
  assert.equal((await check(reader, { ...body, url: url + '?token=spoof' })).status, 400);
  assert.equal((await check(reader, { ...body, token: 'spoof' })).status, 400);
  assert.equal(grants.size, 0);
  for (const session of [owner, reader]) {
    const downloaded = await check(session);
    assert.equal(downloaded.status, 200);
    assert.equal(downloaded.headers.get('cache-control'), 'no-store');
    assert.equal(downloaded.headers.get('referrer-policy'), 'no-referrer');
    assert.deepEqual(downloaded.data, { url: resultUrl });
  }
  assert.equal(grants.size, 2);
  const persisted = (await h.request(`/api/projects/${project.id}`, { token })).data.project;
  assert.deepEqual(persisted.resources[0].smartTable.tables[0].records[0].values.files, [attachment]);
  assert.doesNotMatch(JSON.stringify(persisted), /mock_signature/u);
  mode = 'denied';
  assert.equal((await check(reader)).data.code, 'WPS_CLOUD_DOWNLOAD_DENIED');
  mode = 'expired';
  assert.equal((await check(reader)).data.code, 'WPS_CLOUD_REAUTHORIZE');
  assert.equal((await h.request(base + '/status', reader)).data.authorized, false);
  await h.nodeAuthorizeCloud(readerCookie);
  mode = 'paused';
  const pending = check(reader);
  await Promise.race([started, pending.then(() => assert.fail('下载请求未到达模拟 WPS 服务'))]);
  try {
    const removed = await h.request(`/api/v1/projects/${project.id}/operations`, { token, body: {
      requestId: 'remove_cloud_attachment', expectedRevision: project.revision, ops: [{ kind: 'resource:remove', resourceId: 'resource_1' }],
    } });
    assert.equal(removed.status, 200, JSON.stringify(removed.data));
  } finally { release(); }
  const refused = await pending;
  assert.equal(refused.status, 403);
  assert.equal(refused.data.code, 'WPS_CLOUD_ATTACHMENT_NOT_LINKED');
});

test('a saved WPS attachment default is available from the new-record form', async t => {
  const reference = { url: 'https://365.kdocs.cn/l/defaultCloudFile', wpsSource: { driveId: 'drive_1', fileId: 'file_1' } };
  const attachment = { ...reference, name: '默认云附件' };
  const downloadUrl = 'https://storage.wps.cn/object?mock_signature=default';
  let calls = 0;
  const h = await hostWpsApplication({ wpsCloudFiles: {
    async download({ url, wpsSource }) {
      assert.deepEqual({ url, wpsSource }, reference);
      calls++;
      return { url: downloadUrl };
    },
  } });
  t.after(() => h.close());
  const cookie = await h.nodeLogin();
  const smartTable = applySmartDocumentOperations(createSmartDocument(), [
    { type: 'field:add', tableId: 'table_1', field: { id: 'files', title: '附件', type: 'attachment', defaultValue: [attachment] } },
  ]);
  const created = await h.request('/api/projects', { cookie, body: { name: '默认云附件下载', accessMode: 'wps',
    resources: [{ type: 'smartTable', id: 'resource_1', name: '云附件表', smartTable }] } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { project, token } = created.data;
  const savedTable = project.resources[0].smartTable;
  assert.equal(savedTable.tables[0].records.length, 0);
  assert.deepEqual(projectSmartRecordDraft(savedTable, 'table_1', {}).record.values.files, [attachment]);
  await h.nodeAuthorizeCloud(cookie);
  const downloaded = await h.request(`/api/projects/${project.id}/wps-cloud-files/download`, { token, cookie, body: reference });
  assert.equal(downloaded.status, 200, JSON.stringify(downloaded.data));
  assert.deepEqual(downloaded.data, { url: downloadUrl });
  assert.equal(calls, 1);
});
