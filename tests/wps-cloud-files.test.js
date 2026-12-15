import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createWpsCloudFiles } from '../server/wps-cloud-files.js';

const appId = 'AK_fixture';
const appSecret = 'synthetic-app-secret';
const accessToken = 'fixture-delegated-token';
const base = 'https://openapi.wps.cn';
const data = value => Response.json({ code: 0, data: value });
const page = (items, next_page_token = '') => data({ items, next_page_token });
const file = (id, props = {}) => ({ id, type: 'file', drive_id: 'drive_1', name: `${id}.pdf`, permission: { preview: true },
  link_id: id, link_url: `https://365.kdocs.cn/l/${id}`, ...props });

function fixture(respond, tuning = {}) {
  const calls = [];
  const cloud = createWpsCloudFiles({ appId, appSecret, ...tuning, fetchImpl(rawUrl, request) {
    const url = new URL(rawUrl), headers = new Headers(request.headers);
    assert.equal(url.origin, base);
    assert.equal(request.method, 'GET');
    assert.equal(request.redirect, 'error');
    assert.equal(request.credentials, 'omit');
    assert.equal(headers.get('authorization'), `Bearer ${accessToken}`);
    assert.ok(Number.isFinite(Date.parse(headers.get('x-kso-date'))));
    const signatureInput = 'KSO-1GET' + url.pathname + url.search + 'application/json' + headers.get('x-kso-date');
    const expectedSignature = createHmac('sha256', appSecret).update(signatureInput).digest('hex');
    assert.equal(headers.get('x-kso-authorization'), `KSO-1 ${appId}:${expectedSignature}`);
    calls.push(url);
    return respond(url, request);
  } });
  return { calls, cloud };
}

test('upstream credential expiration requests another authorization while a scope refusal stays a permission error', async () => {
  const expired = fixture(() => Response.json({ code: 401000001 }, { status: 401 })).cloud;
  await assert.rejects(expired.list({ accessToken, view: 'recent' }), { status: 401, code: 'WPS_CLOUD_REAUTHORIZE' });
  const refused = fixture(() => Response.json({ code: 403000001 }, { status: 403 })).cloud;
  await assert.rejects(refused.list({ accessToken, view: 'recent' }), { status: 403, code: 'WPS_CLOUD_SCOPE_DENIED' });
});

test('cloud browsing requests the documented personal, recent and shared search scopes', async () => {
  const fileWithPrivateMeta = file('plan', { created_by: { name: '合成运营资料' }, link_url: 'https://kdocs.cn/l/plan' });
  const { cloud, calls } = fixture(() => page([
    { file: fileWithPrivateMeta }, { file: file('restricted', { permission: { preview: false } }) },
    { file: file('missing_link', { link_url: '' }) }, { file: file('unknown_permission', { permission: undefined }) },
    { file: file('shortcut', { type: 'shortcut' }) },
  ], 'opaque+/='));
  for (const [view, scope] of [['recent', 'latest'], ['personal', 'personal_drive'], ['shared', 'share_to_me']]) {
    const result = await cloud.list({ accessToken, view, query: '例 & 预算', cursor: 'opaque?=abc' });
    const url = calls.at(-1);
    assert.equal(url.pathname, '/v7/files/search');
    assert.equal(url.searchParams.get('scope'), scope);
    assert.equal(url.searchParams.get('keyword'), '例 & 预算');
    assert.equal(url.searchParams.get('type'), 'file_name');
    assert.equal(url.searchParams.get('with_link'), 'true');
    assert.equal(url.searchParams.get('with_permission'), 'true');
    assert.equal(url.searchParams.get('page_token'), 'opaque?=abc');
    assert.deepEqual(result, { items: [
      { kind: 'file', driveId: 'drive_1', fileId: 'plan', name: 'plan.pdf', selectable: true },
      { kind: 'file', driveId: 'drive_1', fileId: 'restricted', name: 'restricted.pdf', selectable: false },
      { kind: 'file', driveId: 'drive_1', fileId: 'missing_link', name: 'missing_link.pdf', selectable: false },
      { kind: 'file', driveId: 'drive_1', fileId: 'unknown_permission', name: 'unknown_permission.pdf', selectable: false },
    ], nextCursor: 'opaque+/=' });
  }
});

test('global attachment search includes files from all drives and only enables previewable originals', async () => {
  const { cloud, calls } = fixture(() => page([
    { file: file('plan', { drive_id: 'team_drive', name: '报价明细.pdf' }) },
    { file: file('image', { name: '报价截图.png' }) },
    { file: file('restricted', { permission: { preview: false } }) },
    { file: file('no_link', { link_url: '', link_id: '' }) },
    { file: file('folder', { type: 'folder' }) },
  ], 'global-next'));
  const request = { accessToken, view: 'all', query: ' 报价 ', cursor: 'global-page' };
  await assert.rejects(cloud.list({ ...request, query: '   ' }), { code: 'WPS_CLOUD_INVALID_INPUT' });
  assert.deepEqual(await cloud.list(request), { items: [
    { kind: 'file', driveId: 'team_drive', fileId: 'plan', name: '报价明细.pdf', selectable: true },
    { kind: 'file', driveId: 'drive_1', fileId: 'image', name: '报价截图.png', selectable: true },
    { kind: 'file', driveId: 'drive_1', fileId: 'restricted', name: 'restricted.pdf', selectable: false },
    { kind: 'file', driveId: 'drive_1', fileId: 'no_link', name: 'no_link.pdf', selectable: false },
  ], nextCursor: 'global-next' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].pathname, '/v7/files/search');
  assert.deepEqual(Object.fromEntries(calls[0].searchParams), {
    page_size: '50', page_token: 'global-page', type: 'file_name', scope: 'all',
    keyword: '报价', with_permission: 'true', file_type: 'file', with_link: 'true',
  });
});

test('global relation search requests multidimensional tables across drives', async () => {
  const { cloud, calls } = fixture(() => page([
    { file: file('plan', { drive_id: 'team_drive', name: '报价明细.dbt', link_url: '' }) },
    { file: file('restricted', { name: '报价归档.dbt', permission: { preview: false } }) },
  ], 'global-next'));
  const request = { accessToken, view: 'all', query: ' 报价 ', cursor: 'global-page' };
  await assert.rejects(cloud.list({ ...request, relation: true, query: '  ' }), { code: 'WPS_CLOUD_INVALID_INPUT' });
  assert.deepEqual(await cloud.list({ ...request, relation: true }), { items: [
    { kind: 'file', driveId: 'team_drive', fileId: 'plan', name: '报价明细.dbt', selectable: true },
    { kind: 'file', driveId: 'drive_1', fileId: 'restricted', name: '报价归档.dbt', selectable: false },
  ], nextCursor: 'global-next' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].pathname, '/v7/files/search');
  assert.deepEqual(Object.fromEntries(calls[0].searchParams), {
    page_size: '50', page_token: 'global-page', type: 'file_name', scope: 'all',
    keyword: '报价', with_permission: 'true', file_type: 'file', file_exts: 'dbt',
  });
});

test('relation browsing offers the delegated WPS shared-by-me scope with the same table and permission checks', async () => {
  const { cloud, calls } = fixture(() => page([
    { file: file('readable', { name: '共享的多维表.dbt', link_url: '' }) },
    { file: file('denied', { name: '已撤权的多维表.dbt', permission: { preview: false } }) },
  ], 'following-page'));
  const options = { accessToken, view: 'sharedByMe', cursor: 'first-page' };
  await assert.rejects(cloud.list(options), { code: 'WPS_CLOUD_INVALID_INPUT' });
  const { items, nextCursor } = await cloud.list({ ...options, relation: true });
  assert.deepEqual(items.map(({ fileId, selectable }) => [fileId, selectable]), [['readable', true], ['denied', false]]);
  assert.equal(nextCursor, 'following-page');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].pathname, '/v7/files/search');
  assert.equal(calls[0].searchParams.get('scope'), 'share_by_me');
  assert.equal(calls[0].searchParams.get('with_permission'), 'true');
  assert.equal(calls[0].searchParams.get('file_exts'), 'dbt');
  assert.equal(calls[0].searchParams.get('page_token'), 'first-page');
  assert.equal(calls[0].searchParams.has('with_link'), false);
});

test('the WPS starred and frequent sources use the delegated drive listings and pagination limits', async () => {
  const entries = [
    { object_type: 'file', file: file('allowed', { name: '已收藏.dbt', link_id: '', link_url: '' }) },
    { object_type: 'file', file: file('denied', { name: '已撤权.dbt', permission: { preview: false } }) },
    { object_type: 'file', file: file('pdf', { permission: { preview: true }, link_id: '', link_url: '' }) },
    { object_type: 'drive', drive: { id: 'drive_2', name: '团队资料' } },
  ];
  const { cloud, calls } = fixture(() => page(entries, 'next-drive-page'));
  for (const [view, route, limit] of [['starred', '/v7/drive_star/items', '50'], ['frequent', '/v7/drive_freq/items', '20']]) {
    for (const relation of [false, true]) {
      const result = await cloud.list({ accessToken, view, cursor: 'current-drive-page', relation });
      assert.equal(calls.at(-1).pathname, route);
      assert.equal(calls.at(-1).searchParams.get('with_permission'), 'true');
      assert.equal(calls.at(-1).searchParams.get('page_size'), limit);
      assert.equal(calls.at(-1).searchParams.get('page_token'), 'current-drive-page');
      assert.equal(result.nextCursor, 'next-drive-page');
      assert.deepEqual(result.items.map(item => [item.kind, item.fileId, item.selectable]), [
        ['file', 'allowed', true], ['file', 'denied', false], ['file', 'pdf', !relation], ['library', undefined, undefined],
      ]);
    }
  }
});

test('confirming a starred attachment uses fresh metadata and requires a stable original link', async () => {
  let metadata = file('favorite');
  const { cloud, calls } = fixture(url => {
    if (url.pathname === '/v7/drive_star/items') return page([{ object_type: 'file', file: file('favorite', {
      link_id: '', link_url: '',
    }) }]);
    assert.equal(url.pathname, '/v7/drives/drive_1/files/favorite/meta');
    assert.equal(url.searchParams.get('with_permission'), 'true');
    return data(metadata);
  });
  const { items } = await cloud.list({ accessToken, view: 'starred' });
  assert.equal(items[0].selectable, true);
  assert.equal(calls.length, 1);
  const options = { accessToken, entries: [{ driveId: items[0].driveId, fileId: items[0].fileId }] };
  assert.deepEqual(await cloud.select(options), { files: [{
    name: 'favorite.pdf', url: 'https://365.kdocs.cn/l/favorite', wpsSource: options.entries[0],
  }] });
  metadata = file('favorite', { link_id: '', link_url: '' });
  await assert.rejects(cloud.select(options), { code: 'WPS_CLOUD_FILE_UNAVAILABLE' });
  metadata = file('favorite', { permission: { preview: false } });
  await assert.rejects(cloud.select(options), { code: 'WPS_CLOUD_FILE_UNAVAILABLE' });
  assert.equal(calls.length, 4);
});

test('Wiki navigation uses only Wiki grants, then resolves the original by the file grant and its current preview permission', async () => {
  const { cloud, calls } = fixture(url => {
    if (url.pathname === '/v7/wiki/spaces') return page([{ id: 'space_1', name: '企业知识库' }], 'next-space');
    if (url.pathname === '/v7/wiki/spaces/space_1/files/0/children') return page([
      { id: 'folder_1', parent_id: '0', name: '项目目录', type: 'folder' },
      { id: 'node_1', parent_id: '0', name: '台账.dbt', type: 'shortcut', origin_file_id: 'original' },
      { id: 'ordinary', parent_id: '0', name: '普通表格.xlsx', type: 'file' },
    ]);
    if (url.pathname === '/v7/wiki/spaces/space_1/files/node_1/meta') {
      return data({ id: 'node_1', name: '台账.dbt', type: 'shortcut', origin_file_id: 'original' });
    }
    if (url.pathname === '/v7/files/original/meta') return data(file('original', { name: '台账.dbt' }));
    if (url.pathname.endsWith('/files/revoked/meta') && url.pathname.includes('/wiki/')) {
      return data({ id: 'revoked', name: '撤权表.dbt', type: 'file' });
    }
    if (url.pathname === '/v7/files/revoked/meta') return data(file('revoked', { name: '撤权表.dbt', permission: { preview: false } }));
    throw Error('unexpected endpoint');
  });
  const spaces = await cloud.listWiki({ accessToken });
  assert.deepEqual(spaces, { items: [{ kind: 'library', spaceId: 'space_1', name: '企业知识库' }], nextCursor: 'next-space' });
  const rows = await cloud.listWiki({ accessToken, spaceId: 'space_1' });
  assert.deepEqual(rows.items, [
    { kind: 'folder', spaceId: 'space_1', nodeId: 'folder_1', name: '项目目录' },
    { kind: 'file', spaceId: 'space_1', nodeId: 'node_1', name: '台账.dbt', selectable: true },
    { kind: 'file', spaceId: 'space_1', nodeId: 'ordinary', name: '普通表格.xlsx', selectable: false },
  ]);
  assert.deepEqual(await cloud.resolveWikiFile({ accessToken, fileAccessToken: accessToken, spaceId: 'space_1', nodeId: 'node_1' }),
    { driveId: 'drive_1', fileId: 'original' });
  await assert.rejects(cloud.resolveWikiFile({ accessToken, fileAccessToken: accessToken, spaceId: 'space_1', nodeId: 'revoked' }),
    { status: 403, code: 'WPS_CLOUD_FILE_UNAVAILABLE' });
  assert.equal(calls.find(url => url.pathname === '/v7/files/original/meta').searchParams.get('with_permission'), 'true');
});

test('library and folder navigation expose only visible names, stable IDs and an opaque cursor', async () => {
  const directory = { drive: { id: 'drive_1', name: '团队资料', quota: { remaining: 0 } }, group: { id: 'group_1' } };
  const children = [file('directory', { type: 'folder', name: '预算文档' }), file('ignore')];
  const { cloud, calls } = fixture(url => page(url.pathname === '/v7/doclibs' ? [directory] : children));
  assert.deepEqual(await cloud.list({ accessToken, view: 'libraries' }), {
    items: [{ kind: 'library', driveId: 'drive_1', name: '团队资料' }],
  });
  assert.equal(calls[0].pathname, '/v7/doclibs');
  assert.deepEqual(await cloud.list({ accessToken, view: 'folder', driveId: 'drive_1', parentId: '0', query: '预算' }), {
    items: [{ kind: 'folder', driveId: 'drive_1', fileId: 'directory', name: '预算文档' }],
  });
  assert.equal(calls[1].pathname, '/v7/drives/drive_1/files/0/children');
});

test('relation folders keep directories and native table names while disabling known non-table files', async () => {
  const { cloud } = fixture(() => page([
    file('directory', { type: 'folder', name: '本周.PDF' }),
    file('native', { name: '项目台账', link_url: '' }),
    file('title', { name: '版本.2026' }),
    file('table', { name: '报价.DBT', link_url: '' }),
    file('pdf', { name: '行程.PDF' }),
    file('spreadsheet', { name: '普通表格.ksheet' }),
    file('restricted', { name: '仅管理员可用', permission: { preview: false } }),
  ], 'next-folder-page'));
  const options = { accessToken, view: 'folder', driveId: 'drive_1' };
  const { items, nextCursor } = await cloud.list({ ...options, relation: true });
  assert.equal(nextCursor, 'next-folder-page');
  assert.deepEqual(items.map(({ kind, fileId, selectable }) => [kind, fileId, selectable]), [
    ['folder', 'directory', undefined], ['file', 'native', true], ['file', 'title', true], ['file', 'table', true],
    ['file', 'pdf', false], ['file', 'spreadsheet', false], ['file', 'restricted', false],
  ]);
  const attachments = await cloud.list(options);
  assert.equal(attachments.items.find(item => item.fileId === 'pdf').selectable, true);
  assert.equal(attachments.items.find(item => item.fileId === 'spreadsheet').selectable, true);
});

test('selection checks current metadata and returns the stable WPS link and locator without URL credentials', async () => {
  const { cloud, calls } = fixture(url => {
    const id = url.pathname.split('/').at(-2);
    return data(file(id, { link_url: `https://www.kdocs.cn/l/${id}?from=fixture&access_token=private#tab`, size: 21 }));
  });
  const result = await cloud.select({ accessToken, entries: [{ driveId: 'drive_1', fileId: 'one' }, { driveId: 'drive_1', fileId: 'two' }] });
  assert.deepEqual(result, { files: [
    { name: 'one.pdf', url: 'https://www.kdocs.cn/l/one', wpsSource: { driveId: 'drive_1', fileId: 'one' } },
    { name: 'two.pdf', url: 'https://www.kdocs.cn/l/two', wpsSource: { driveId: 'drive_1', fileId: 'two' } },
  ] });
  assert.deepEqual(calls.map(url => url.pathname), ['/v7/drives/drive_1/files/one/meta', '/v7/drives/drive_1/files/two/meta']);
  assert.ok(calls.every(url => url.searchParams.get('with_permission') === 'true'));
});

test('download rechecks the exact WPS original link and current download permission before obtaining a signed URL', async () => {
  const url = 'https://365.kdocs.cn/l/one', downloadUrl = 'https://storage.wps.cn/object?signature=mock';
  const options = { accessToken, url, wpsSource: { driveId: 'drive_1', fileId: 'one' } };
  const { cloud, calls } = fixture(request => request.pathname.endsWith('/meta')
    ? data(file('one', { link_url: url + '?session=fixture', permission: { download: true } }))
    : data({ url: downloadUrl, hashes: [{ sum: 'fixture', type: 'sha256' }] }));
  assert.deepEqual(await cloud.download(options), { url: downloadUrl });
  assert.deepEqual(calls.map(request => request.pathname + request.search), [
    '/v7/drives/drive_1/files/one/meta?with_permission=true',
    '/v7/drives/drive_1/files/one/download?storage_base_domain=wps.cn',
  ]);
  for (const patch of [{ permission: { preview: true } }, { permission: { download: false } },
    { id: 'different' }, { drive_id: 'different' }, { type: 'folder' },
    { link_id: 'other', link_url: 'https://365.kdocs.cn/l/other' }]) {
    const denied = fixture(() => data(file('one', { permission: { download: true }, ...patch })));
    await assert.rejects(denied.cloud.download(options), { status: 403, code: 'WPS_CLOUD_DOWNLOAD_DENIED' });
    assert.equal(denied.calls.length, 1);
  }
  for (const unsafe of [downloadUrl.replace('https:', 'http:'), 'https://wps.cn.example.invalid/signed',
    'https://user:pass@storage.wps.cn/object', 'https://storage.wps.cn:8443/object',
    'https://storage.wps.cn/object#mock', ' https://storage.wps.cn/object', 'https://storage.wps.cn\\object', undefined]) {
    const denied = fixture(request => request.pathname.endsWith('/meta')
      ? data(file('one', { permission: { download: true } })) : data({ url: unsafe }));
    await assert.rejects(denied.cloud.download(options), { status: 503, code: 'WPS_CLOUD_UNAVAILABLE' });
  }
  await assert.rejects(cloud.download({ ...options, url: url + '?session=should-not-persist' }), { status: 400 });
  assert.equal(calls.length, 2);
});

test('the entire selection fails if a file lacks a supported original link or current permission', async () => {
  for (const changed of [
    { link_url: '' }, { link_url: 'https://kdocs.cn.example.invalid/l/two' },
    { link_url: 'https://365.kdocs.cn/redirect?url=https://other.invalid/' },
    { link_url: 'https://365.kdocs.cn/l/wrong' }, { permission: { preview: false } },
    { id: 'unrequested' }, { drive_id: 'another_drive' }, { type: 'folder' },
  ]) {
    const { cloud } = fixture(url => data(url.pathname.endsWith('/one/meta') ? file('one') : file('two', changed)));
    await assert.rejects(cloud.select({ accessToken, entries: [{ driveId: 'drive_1', fileId: 'one' }, { driveId: 'drive_1', fileId: 'two' }] }),
      { code: 'WPS_CLOUD_FILE_UNAVAILABLE' });
  }
});

test('bad file and folder identifiers never leave the server', async () => {
  const { cloud, calls } = fixture(() => data({}));
  for (const id of ['.', '..', 'folder/path', '%2f', 'x?scope=all', 'x\\a', 'x#y']) {
    await assert.rejects(cloud.list({ accessToken, view: 'folder', driveId: 'drive_1', parentId: id }), { code: 'WPS_CLOUD_INVALID_INPUT' });
    await assert.rejects(cloud.select({ accessToken, entries: [{ driveId: id, fileId: 'one' }] }), { code: 'WPS_CLOUD_INVALID_INPUT' });
  }
  await assert.rejects(cloud.list({ accessToken, view: 'any' }), { code: 'WPS_CLOUD_INVALID_INPUT' });
  await assert.rejects(cloud.list({ accessToken, view: 'recent', cursor: 'cursor\n' }), { code: 'WPS_CLOUD_INVALID_INPUT' });
  await assert.rejects(cloud.list({ accessToken, view: 'recent', query: '例'.repeat(256), cursor: '+'.repeat(1024) }),
    { code: 'WPS_CLOUD_INVALID_INPUT' });
  await assert.rejects(cloud.select({ accessToken, entries: [{ driveId: 'drive_1', fileId: 'one', url: 'https://example.invalid' }] }),
    { code: 'WPS_CLOUD_INVALID_INPUT' });
  assert.equal(calls.length, 0);
});

test('upstream authorization failures, oversized responses and redirects are bounded', async () => {
  const { cloud: denied } = fixture(() => Response.json({ code: 403000001, msg: accessToken }, { status: 403 }));
  await assert.rejects(denied.list({ accessToken, view: 'recent' }),
    error => error.code === 'WPS_CLOUD_SCOPE_DENIED' && !error.message.includes(accessToken));
  for (const response of [
    new Response('', { status: 302, headers: { location: 'https://other.invalid/' } }),
    Response.json({}, { headers: { 'content-length': '999999' } }),
    new Response(new Uint8Array(600000), { headers: { 'content-type': 'application/json' } }),
  ]) {
    const { cloud } = fixture(() => response);
    await assert.rejects(cloud.list({ accessToken, view: 'recent' }), { code: 'WPS_CLOUD_UNAVAILABLE' });
  }
});

test('a caller can cancel the directory read and a stalled body obeys the server deadline', async () => {
  const controller = new AbortController();
  let upstreamSignal;
  const { cloud: pending } = fixture((_, request) => {
    upstreamSignal = request.signal;
    return new Promise(() => {});
  });
  const request = pending.list({ accessToken, view: 'recent', signal: controller.signal });
  controller.abort();
  await assert.rejects(request, { code: 'WPS_CLOUD_ABORTED' });
  assert.equal(upstreamSignal.aborted, true);

  let cancelled = false;
  const { cloud: slow } = fixture(() => new Response(new ReadableStream({
    cancel() { cancelled = true; },
  }), { headers: { 'content-type': 'application/json' } }), { timeoutMs: 30 });
  await assert.rejects(slow.list({ accessToken, view: 'recent' }), { code: 'WPS_CLOUD_UNAVAILABLE' });
  assert.equal(cancelled, true);
});
