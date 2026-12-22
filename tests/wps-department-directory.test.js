import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createWpsDepartmentDirectory } from '../server/wps-department-directory.js';
import { createWpsProjectDirectory } from '../server/wps-project-directory.js';
import { kso1Signature } from '../server/wps-oauth-client.js';

const appId = 'AK_test';
const appSecret = 'synthetic-secret';
const companyId = 'company';
const rootDepartmentId = 'AD_root';
const identity = { appId, companyId, userId: 'AU_actor' };
const contactIdentity = { appId, companyId, userId: 'AU_target' };
const key = id => `wps-dept:${createHash('sha256').update(JSON.stringify([appId, companyId, id])).digest('hex')}`;
const personKey = id => `wps:${createHash('sha256').update(JSON.stringify([appId, companyId, id])).digest('hex')}`;
const token = (access_token = 'temporary-app-token', expires_in = 7200) =>
  Response.json({ access_token, expires_in, token_type: 'bearer' });
const page = (items, next_page_token) => Response.json({ code: 0, data: { items, next_page_token } });
const item = (id, name, abs_path) => ({ id, name, abs_path, leaders: [{ user_id: 'private-leader' }], ex_dept_id: 'private-id' });
const provider = (fetchImpl, options = {}) => createWpsDepartmentDirectory({ appId, appSecret, companyId, rootDepartmentId, fetchImpl, ...options });

test('access picker browses direct departments and users without exposing unrelated profile fields', async () => {
  const cursor = 'next+/==', avatarUrl = 'https://example.wps.cn/avatar.png';
  const member = (id, extra = {}, dept_id = 'AD_team') => ({
    user_id:id, dept_id, user_info:{ id, user_name:'李工', avatar:avatarUrl, email:'private', status:'active', ...extra },
  });
  const directory = provider(async url => {
    if (url.endsWith('/oauth2/token')) return token();
    const { pathname, searchParams } = new URL(url);
    const query = Object.fromEntries(searchParams);
    if (pathname === '/v7/depts/AD_root/children') {
      assert.deepEqual(query, { recursive:'false', page_size:'50' });
      return page([{ ...item('AD_team', '设计部'), parent_id:'AD_root' }]);
    }
    if (pathname === '/v7/depts/AD_team/children') return page([item('AD_sub', '视觉设计')]);
    assert.equal(pathname, '/v7/depts/AD_team/members');
    assert.deepEqual(query, { status:'active', recursive:'false', with_user_detail:'true', page_size:'50',
      ...(searchParams.has('page_token') ? { page_token:cursor } : {}) });
    if (query.page_token) return page([member('AU_second', { avatar:'https://external.example/avatar.png' })]);
    return page([member('AU_member'), member('AU_member'), member('AU_hidden', {}, 'AD_other'), member('AU_disabled', { status:'disabled' }),
      member('AU_foreign', { company_id:'other' }), { user_id:'AU_no_detail', dept_id:'AD_team' }], cursor);
  });
  const parentId = 'AD_team';
  assert.deepEqual(await directory.listAccessDirectory({ identity, kind:'departments' }), { items:[{ id:parentId, name:'设计部' }] });
  assert.deepEqual(await directory.listAccessDirectory({ identity, kind:'departments', parentId }), { items:[{ id:'AD_sub', name:'视觉设计' }] });
  assert.deepEqual(await directory.listAccessDirectory({ identity, kind:'users', parentId }), {
    items:[{ id:'AU_member', name:'李工', avatarUrl }], nextCursor:cursor,
  });
  assert.deepEqual(await directory.listAccessDirectory({ identity, kind:'users', parentId, cursor }), {
    items:[{ id:'AU_second', name:'李工' }],
  });
});

test('access groups use signed enterprise and authenticated-user queries without sharing membership results', async () => {
  const group = (id, extra = {}) => ({ id, company_id:companyId, status:'enable', source:'default',
    name:'研发组', member_total:10, mail:'private', owner_id:'private', ...extra });
  const cursor = 'next+/==';
  let tokenCalls = 0;
  const directory = provider(async (url, init) => {
    const { pathname, search, searchParams } = new URL(url);
    if (pathname === '/oauth2/token') { tokenCalls++; return token(); }
    assert.equal(pathname, '/v7/groups');
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.authorization, 'Bearer temporary-app-token');
    assert.equal(init.headers['x-kso-authorization'], kso1Signature({ appId, appSecret, method:'GET', requestUri:pathname + search,
      contentType:init.headers['content-type'], ksoDate:init.headers['x-kso-date'] }));
    const query = Object.fromEntries(searchParams);
    assert.deepEqual(query, { source:'default', status:'enable', page_size:'50',
      ...(query.user_id ? { user_id:query.user_id, joined:'true' } : {}), ...(query.page_token ? { page_token:cursor } : {}) });
    if (!query.user_id) return page([group('A'), group('B'), group('A')]);
    if (query.user_id === contactIdentity.userId) return page([group('B')]);
    assert.equal(query.user_id, identity.userId);
    if (query.page_token) return page([group('A')]);
    return page([group('B', { status:'recycled' }), group('B', { company_id:'other' }), group('B', { source:'other' }),
      group('B', { company_id:undefined })], cursor);
  });
  const a = { id:'A', name:'研发组', memberCount:10 }, b = { ...a, id:'B' };
  assert.deepEqual(await directory.listAccessDirectory({ identity, kind:'groups' }), { items:[a,b] });
  assert.deepEqual(await directory.listAccessDirectory({ identity, kind:'myGroups', userId:'ignored' }), { items:[], nextCursor:cursor });
  assert.deepEqual(await directory.listAccessDirectory({ identity, kind:'myGroups', cursor }), { items:[a] });
  assert.deepEqual(await directory.listAccessDirectory({ identity:contactIdentity, kind:'myGroups' }), { items:[b] });
  assert.equal(tokenCalls, 1);
});

test('access group preview expands departments while excluding nested groups, unavailable and foreign users', async () => {
  const parentId = 'AG_team', groupItem = (id, extra = {}) => ({
    item_id:id, group_id:parentId, item_type:'normal', nickname:'private',
    user_info:{ id, status:'active', company_id:companyId, user_name:'王工', depts:[{ name:'private' }], ...extra },
  });
  const directory = provider(async url => {
    if (url.endsWith('/oauth2/token')) return token();
    const { pathname, searchParams } = new URL(url);
    assert.equal(pathname, '/v7/groups/AG_team/members');
    assert.deepEqual(Object.fromEntries(searchParams), { with_expand:'true', with_user_info:'true', page_size:'50' });
    return page([groupItem('AU_one'), groupItem('AU_one'), groupItem('AU_two', { status:'dimission' }),
      groupItem('AU_three', { company_id:'foreign' }), { ...groupItem('AU_four'), item_type:'group' },
      { ...groupItem('AU_five'), user_info:null }]);
  });
  assert.deepEqual(await directory.listAccessDirectory({ identity, kind:'groupUsers', parentId }), { items:[{ id:'AU_one', name:'王工' }] });
});

test('parallel access checks reuse one tenant token but keep all signed user filters and results distinct', async () => {
  let tokenCalls = 0;
  const directory = provider(async url => {
    if (url.endsWith('/oauth2/token')) { tokenCalls++; return token(); }
    const user = new URL(url).searchParams.get('user_id');
    return page([{ id:'group_' + user, company_id:companyId, status:'enable', source:'default', name:'测试组' }]);
  }, { timeoutMs:3000 });
  const users = Array.from({ length:50 }, (_, i) => 'member_' + i);
  const responses = await Promise.all(users.map(userId => directory.listAccessDirectory({
    identity:{ ...identity, userId }, kind:'myGroups',
  })));
  assert.deepEqual(responses.map(response => response.items[0].id), users.map(user => 'group_' + user));
  assert.equal(tokenCalls, 1);
});

test('access directory rejects invalid origins, paths, cursors and pre-cancelled callers before requesting a token', async () => {
  let calls = 0;
  const directory = provider(() => { calls++; throw Error('unexpected fetch'); });
  for (const options of [
    { identity:{ ...identity, appId:'AK_other' } }, { identity:{ ...identity, companyId:'another' } },
    { identity:{ ...identity, userId:'0' } }, { kind:'other' }, { parentId:'root' }, { kind:'groupUsers' },
    { kind:'users', parentId:'0' }, { kind:'departments', parentId:'..' }, { kind:'groupUsers', parentId:'a/b' },
  ]) await assert.rejects(directory.listAccessDirectory({ identity, kind:'myGroups', ...options }), { code:'WPS_DIRECTORY_FORBIDDEN' });
  await assert.rejects(directory.listAccessDirectory({ identity, kind:'groups', cursor:'\n' }), { code:'WPS_DIRECTORY_CURSOR_INVALID' });
  await assert.rejects(directory.listAccessDirectory({ identity, kind:'groups', signal:AbortSignal.abort() }), { code:'WPS_DIRECTORY_ABORTED' });
  assert.equal(calls, 0);
});

test('admin directory rejects the wrong enterprise before requesting a token and explains the case-sensitive ID', async () => {
  let calls = 0;
  const access = createWpsProjectDirectory({ provider:provider(() => { calls++; }) });
  const session = { clientId:'local', wpsIdentity:{ ...identity, companyId:companyId.toUpperCase() } };
  await assert.rejects(access.browse(session, new URLSearchParams({ kind:'departments' }), undefined, () => {}),
    error => error.status === 403 && error.code === 'WPS_DIRECTORY_FORBIDDEN' && /企业 ID.*大小写/.test(error.message));
  assert.equal(calls, 0);
});

test('only administrator browsing receives trusted scope diagnostics, never arbitrary upstream errors', async () => {
  const session = { clientId:'local', wpsIdentity:identity };
  const access = createWpsProjectDirectory({ provider:provider(async url => {
    if (url.endsWith('/oauth2/token')) return token();
    const field = url.includes('/groups') ? 'msg' : 'message';
    return Response.json({ code:400000003, [field]:'PermissionDenied invalid_scope private-trace ' + appSecret }, {status:403});
  }) });
  for (const kind of ['departments', 'users', 'groups']) {
    const scope = kind === 'groups' ? 'kso.group.read' : 'kso.contact.read';
    await assert.rejects(access.browse(session, new URLSearchParams({ kind }), undefined, () => {}),
      error => error.status === 403 && error.message.includes(scope) && error.message.includes('400000003')
        && !/private|invalid_scope|synthetic/.test(error.message));
  }
  await assert.rejects(access.prepare({ appId, owner:contactIdentity, groups:[{ groupId:'group' }], members:[] }, identity),
    error => error.status === 403 && !/kso\.|private|synthetic/.test(error.message));
  const injected = createWpsProjectDirectory({ provider:{ listAccessDirectory:async () => {
    throw Object.assign(Error('private'), { code:'WPS_DIRECTORY_FORBIDDEN' });
  }} });
  await assert.rejects(injected.browse(session, new URLSearchParams({ kind:'groups' }), undefined, () => {}),
    error => error.status === 403 && !error.message.includes('private'));
});

test('access directory fails closed on mismatched or malformed provider pages without returning provider messages', async () => {
  for (const [kind, response, code = 'WPS_DIRECTORY_UNAVAILABLE'] of [
    ['groups', () => Response.json({ code:403000001, msg:'private' }, { status:403 }), 'WPS_DIRECTORY_FORBIDDEN'],
    ['myGroups', () => page([], 'repeat')],
    ['myGroups', () => page(Array(51).fill({}))],
    ['myGroups', () => Response.json({ code:403000001, msg:'private', data:{ items:[] } })],
    ['departments', () => page([{ id:'AD_other', parent_id:'AD_elsewhere', name:'private' }])],
    ['groupUsers', () => page([{ item_type:'normal', group_id:'AG_other' }])],
    ['groupUsers', () => page([{ item_type:'normal', group_id:'AG_team', item_id:'one',
      user_info:{ id:'two', company_id:companyId, user_name:'private', status:'active' } }])],
  ]) {
    const directory = provider(async url => url.endsWith('/oauth2/token') ? token() : response());
    await assert.rejects(directory.listAccessDirectory({ identity, kind, parentId:kind === 'groupUsers' ? 'AG_team' : undefined, cursor:'repeat' }),
      error => error.code === code && !String(error).includes('private'));
  }
});

test('contact directory browses the configured department subtree by signed cursor and exposes only scoped contacts', async () => {
  const cursor = 'opaque+part/1=', signedPaths = [];
  const avatarUrl = 'https://example.wps.cn/avatar.png';
  const member = (id, dept_id, user_name, status = 'active') => ({ user_id: id, dept_id, user_info: {
    id, user_name, status, avatar: id === 'AU_child' || id === 'AU_hidden' ? avatarUrl : 'private-photo',
    email: 'hidden@example.invalid', employee_id: 'private-worker-number',
  } });
  const directory = provider(async (requestUrl, request) => {
    const url = new URL(requestUrl), headers = new Headers(request.headers);
    if (url.pathname === '/oauth2/token') return token();
    signedPaths.push(url.pathname);
    assert.equal(url.origin, 'https://openapi.wps.cn');
    assert.equal(request.method, 'GET');
    assert.equal(request.redirect, 'error');
    assert.equal(headers.get('authorization'), 'Bearer temporary-app-token');
    assert.equal(headers.get('x-kso-authorization'), kso1Signature({ appId, appSecret, method: 'GET', requestUri: url.pathname + url.search,
      contentType: headers.get('content-type'), ksoDate: headers.get('x-kso-date') }));
    if (url.pathname === '/v7/depts/AD_root/children') return page([item('AD_child', '内部')]);
    assert.equal(url.pathname, '/v7/depts/AD_root/members');
    const query = Object.fromEntries(url.searchParams);
    assert.deepEqual(query, { status: 'active', recursive: 'true', with_user_detail: 'true', page_size: '50',
      ...(url.searchParams.has('page_token') ? { page_token: cursor } : {}) });
    if (query.page_token) return page([member('AU_second', rootDepartmentId, '同名成员')], '');
    return page([
      member('AU_first', rootDepartmentId, '同名成员'), member('AU_child', 'AD_child', '下级部门成员'),
      member('AU_first', 'AD_child', '下级重复记录'), member('AU_hidden', 'AD_sibling', '外部部门'),
      member('AU_disabled', rootDepartmentId, '停用成员', 'disabled'), { user_id: 'AU_without_details', dept_id: rootDepartmentId },
    ], cursor);
  });
  assert.deepEqual(await directory.listContacts({ identity }), { contacts: [
    { id: personKey('AU_first'), name: '同名成员' }, { id: personKey('AU_child'), name: '下级部门成员', avatarUrl },
  ], nextCursor: cursor });
  assert.deepEqual(await directory.listContacts({ identity, cursor }), { contacts: [{ id: personKey('AU_second'), name: '同名成员' }] });
  assert.deepEqual(signedPaths, ['/v7/depts/AD_root/members', '/v7/depts/AD_root/children', '/v7/depts/AD_root/members']);
});

test('contact directory rejects foreign identity, invalid cursor, or canceled requests before fetching', async () => {
  let calls = 0;
  const directory = provider(() => { calls++; throw Error('must not fetch'); });
  for (const foreign of [{ ...identity, appId: 'AK_foreign' }, { ...identity, companyId: 'other-company' }]) {
    await assert.rejects(directory.listContacts({ identity: foreign }), { code: 'WPS_DIRECTORY_FORBIDDEN' });
  }
  for (const cursor of ['', 'x'.repeat(257), 'line\nbreak', null]) {
    await assert.rejects(directory.listContacts({ identity, cursor }), { code: 'WPS_DIRECTORY_CURSOR_INVALID' });
  }
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(directory.listContacts({ identity, signal: abort.signal }), { code: 'WPS_DIRECTORY_ABORTED' });
  assert.equal(calls, 0);
});

test('contact directory rejects malformed records, excessive pages, and stale upstream cursors', async () => {
  const valid = { user_id: 'AU_first', dept_id: rootDepartmentId, user_info: { id: 'AU_first', status: 'active', user_name: '测试成员' } };
  for (const bad of [
    () => page([{ ...valid, user_info: { ...valid.user_info, id: 'AU_wrong' } }]),
    () => page(Array(51).fill(valid)),
    () => page([valid], 'repeat'),
    () => page([valid], '\u0000invalid'),
    () => Response.json({ code: 403, msg: 'private grant data' }, { status: 403 }),
  ]) {
    const directory = provider(async url => url.endsWith('/oauth2/token') ? token() : bad());
    await assert.rejects(directory.listContacts({ identity, cursor: 'repeat' }), error => error.code === 'WPS_DIRECTORY_UNAVAILABLE'
      && !String(error).includes('private grant data'));
  }
});

test('related organizations preserve signed pagination after filtering unavailable companies', async () => {
  const cursor = 'partner+page/1=', requests = [];
  const directory = provider(async (requestUrl, request) => {
    const url = new URL(requestUrl), headers = new Headers(request.headers);
    if (url.pathname === '/oauth2/token') return token();
    requests.push(url.pathname + url.search);
    assert.equal(url.origin, 'https://openapi.wps.cn');
    assert.equal(request.method, 'GET');
    assert.equal(headers.get('authorization'), 'Bearer temporary-app-token');
    assert.equal(headers.get('x-kso-authorization'), kso1Signature({ appId, appSecret, method: 'GET', requestUri: url.pathname + url.search,
      contentType: headers.get('content-type'), ksoDate: headers.get('x-kso-date') }));
    const partner = (id, company_status, company_name) => ({ id, company_id: '200001', company_name,
      company_logo: 'https://example.invalid/private-logo', company_status });
    if (!url.searchParams.has('page_token')) return Response.json({ code: 0, data: {
      partners: [partner('10001', 'disabled', '已停用企业'), partner('10002', 'deleted', '已删除企业')], next_page_token: cursor,
    } });
    return Response.json({ code: 0, data: { partners: [partner('9007199254740993', 'active', ' 合作公司 A ')], next_page_token: '' } });
  });
  assert.deepEqual(await directory.listPartners({ identity }), { partners: [], nextCursor: cursor });
  assert.deepEqual(await directory.listPartners({ identity, cursor }), { partners: [{ id: '9007199254740993', name: '合作公司 A' }] });
  assert.deepEqual(requests, ['/v7/partners?page_size=50', '/v7/partners?page_size=50&page_token=partner%2Bpage%2F1%3D']);
});

test('related organization departments and members use the partner relationship and keep member identities separate', async () => {
  const requests = [];
  const directory = provider(async requestUrl => {
    const url = new URL(requestUrl);
    if (url.pathname === '/oauth2/token') return token();
    requests.push(url.pathname + url.search);
    const next = url.searchParams.has('page_token') ? '' : 'next';
    if (url.pathname.endsWith('/children')) return Response.json({ code: 0, data: {
      depts: [{ dept_id: next ? '30001' : '30002', dept_name: next ? '设计部' : '产品部' }], next_page_token: next,
    } });
    return Response.json({ code: 0, data: {
      users: [{ user_id: next ? 'AU_target' : 'AU_second', user_name: next ? ' 林小明 ' : '林小明', user_avatar: 'https://example.invalid/avatar' }],
      next_page_token: next,
    } });
  });
  assert.deepEqual(await directory.listPartnerDepartments({ identity, partnerId: '10001' }), {
    departments: [{ id: '30001', name: '设计部' }], nextCursor: 'next',
  });
  assert.deepEqual(await directory.listPartnerDepartments({ identity, partnerId: '10001', cursor: 'next' }), {
    departments: [{ id: '30002', name: '产品部' }],
  });
  const first = await directory.listPartnerContacts({ identity, partnerId: '10001', departmentId: '30001' });
  const repeated = await directory.listPartnerContacts({ identity, partnerId: '10001' });
  const second = await directory.listPartnerContacts({ identity, partnerId: '10001', departmentId: '30001', cursor: first.nextCursor });
  const other = await directory.listPartnerContacts({ identity, partnerId: '10002' });
  assert.deepEqual(first, { contacts: [{ id: first.contacts[0].id, name: '林小明' }], nextCursor: 'next' });
  assert.deepEqual(repeated, first);
  assert.deepEqual(second, { contacts: [{ id: second.contacts[0].id, name: '林小明' }] });
  assert.match(first.contacts[0].id, /^wps-partner:[a-f0-9]{64}$/);
  assert.notEqual(first.contacts[0].id, personKey('AU_target'));
  assert.notEqual(first.contacts[0].id, second.contacts[0].id);
  assert.notEqual(first.contacts[0].id, other.contacts[0].id);
  assert.deepEqual(requests, [
    '/v7/partners/10001/depts/0/children?page_size=50',
    '/v7/partners/10001/depts/0/children?page_size=50&page_token=next',
    '/v7/partners/10001/depts/30001/members?page_size=50',
    '/v7/partners/10001/depts/0/members?page_size=50',
    '/v7/partners/10001/depts/30001/members?page_size=50&page_token=next',
    '/v7/partners/10002/depts/0/members?page_size=50',
  ]);
});

test('related organization directory validates its scope, cancels in flight, and strips upstream permission errors', async () => {
  let fetched = 0;
  const directory = provider(async () => { fetched++; throw Error('must not fetch'); });
  for (const method of ['listPartners', 'listPartnerDepartments', 'listPartnerContacts']) {
    for (const foreign of [{ ...identity, appId: 'AK_foreign' }, { ...identity, companyId: 'other-company' }]) {
      await assert.rejects(directory[method]({ identity: foreign, partnerId: '10001' }), { code: 'WPS_DIRECTORY_FORBIDDEN' });
    }
    for (const cursor of ['', 'x'.repeat(257), 'line\nbreak', null]) {
      await assert.rejects(directory[method]({ identity, partnerId: '10001', cursor }), { code: 'WPS_DIRECTORY_CURSOR_INVALID' });
    }
  }
  for (const path of [{ partnerId: '0' }, { partnerId: '10001/../10002' }, { partnerId: '10001', departmentId: '../30001' }]) {
    await assert.rejects(directory.listPartnerContacts({ identity, ...path }), { code: 'WPS_DIRECTORY_FORBIDDEN' });
  }
  assert.equal(fetched, 0);
  const restricted = provider(async url => url.endsWith('/oauth2/token') ? token()
    : Response.json({ code: 403000001, msg: 'private relationship data' }, { status: 403 }));
  await assert.rejects(restricted.listPartnerContacts({ identity, partnerId: '10001' }),
    error => error.code === 'WPS_DIRECTORY_FORBIDDEN' && !String(error).includes('private relationship data'));
  const abort = new AbortController();
  let upstreamSignal;
  const cancelled = provider(async (url, request) => {
    if (url.endsWith('/oauth2/token')) return token();
    upstreamSignal = request.signal;
    abort.abort();
    return new Promise(() => {});
  });
  await assert.rejects(cancelled.listPartnerDepartments({ identity, partnerId: '10001', signal: abort.signal }),
    { code: 'WPS_DIRECTORY_ABORTED' });
  assert.equal(upstreamSignal?.aborted, true);
});

test('related organization directory rejects oversized pages, malformed responses and stalled upstream cursors', async () => {
  const good = { user_id: '40001', user_name: '测试成员', user_avatar: 'https://example.invalid/avatar' };
  for (const data of [{ items: [good] }, { users: Array(51).fill(good) }, { users: [{ ...good, user_name: '\n' }] },
    { users: [good], next_page_token: 'repeat' }, { users: [good], next_page_token: '\u0000invalid' }]) {
    const directory = provider(async url => url.endsWith('/oauth2/token') ? token() : Response.json({ code: 0, data }));
    await assert.rejects(directory.listPartnerContacts({ identity, partnerId: '10001', cursor: 'repeat' }),
      { code: 'WPS_DIRECTORY_UNAVAILABLE' });
  }
});

test('construction and callers enforce an explicit application and enterprise before fetching', async () => {
  let calls = 0;
  const fetchImpl = () => { calls++; throw Error('should not fetch'); };
  assert.throws(() => provider(fetchImpl, { rootDepartmentId: '0' }), /配置/);
  assert.throws(() => provider(fetchImpl, { companyId: undefined }), /配置/);
  const directory = provider(fetchImpl);
  for (const options of [
    { identity: { ...identity, appId: 'AK_other' } },
    { identity: { ...identity, companyId: 'someone-else' } },
    { identity, contactIdentity: { ...contactIdentity, companyId: 'someone-else' } },
    { identity, contactIdentity: { ...contactIdentity, appId: 'AK_other' } },
    { identity, contactIdentity: { ...contactIdentity, userId: '..' } },
    { identity, contactIdentity: null },
  ]) await assert.rejects(directory.listDepartments(options), { code: 'WPS_DIRECTORY_FORBIDDEN' });
  assert.equal(calls, 0);
});

test('manual pagination signs the exact URI, shares cached tenant credentials, and strips private provider data', async () => {
  let now = Date.parse('2026-11-23T10:00:00Z'), tokenRequests = 0, pages = 0;
  const directory = provider(async (urlValue, request) => {
    const url = new URL(urlValue), headers = new Headers(request.headers);
    assert.equal(url.origin, 'https://openapi.wps.cn');
    assert.equal(request.redirect, 'error');
    if (url.pathname === '/oauth2/token') {
      tokenRequests++;
      assert.equal(request.method, 'POST');
      assert.deepEqual(Object.fromEntries(new URLSearchParams(request.body)), {
        grant_type: 'client_credentials', client_id: appId, client_secret: appSecret,
      });
      return token(`app-token-${tokenRequests}`, 10);
    }
    pages++;
    assert.equal(url.pathname, '/v7/depts/AD_root/children');
    assert.equal(url.searchParams.get('recursive'), 'true');
    assert.equal(url.searchParams.get('page_size'), '100');
    assert.equal(request.method, 'GET');
    assert.equal(headers.get('authorization'), `Bearer app-token-${tokenRequests}`);
    assert.equal(headers.get('x-kso-date'), new Date(now).toUTCString());
    assert.equal(headers.get('x-kso-authorization'), kso1Signature({
      appId, appSecret, method: 'GET', requestUri: url.pathname + url.search,
      contentType: headers.get('content-type'), ksoDate: headers.get('x-kso-date'),
    }));
    if (!url.searchParams.has('page_token')) return page([item('a', '同名部门', '/北区/同名部门')], 'a+b= /');
    assert.equal(url.searchParams.get('page_token'), 'a+b= /');
    return page([item('b', '同名部门', '/南区/同名部门')]);
  }, { now: () => now });
  const expected = { available: true, departments: [
    { id: key('a'), name: '同名部门', path: '/北区/同名部门' },
    { id: key('b'), name: '同名部门', path: '/南区/同名部门' },
  ] };
  assert.deepEqual(await directory.listDepartments({ identity }), expected);
  assert.deepEqual(await directory.listDepartments({ identity }), expected);
  assert.equal(tokenRequests, 1);
  now += 11_000;
  assert.deepEqual(await directory.listDepartments({ identity }), expected);
  assert.equal(tokenRequests, 2);
  assert.equal(pages, 6);
});

test('automatic affiliations are limited to the configured directory scope', async () => {
  const paths = [];
  const directory = provider(async (urlValue) => {
    const url = new URL(urlValue);
    paths.push(url.pathname);
    if (url.pathname === '/oauth2/token') return token();
    if (url.pathname === '/v7/depts/AD_root/children') return page([item('inside', '内部', '/目录/内部')]);
    assert.equal(url.pathname, '/v7/users/AU_target/depts');
    return page([item('outside', '不可见', '/外部'), item('inside', '内部', '/目录/内部'), item(rootDepartmentId, '目录', '/目录')]);
  });
  assert.deepEqual(await directory.listDepartments({ identity, contactIdentity }), { available: true, departments: [
    { id: key('inside'), name: '内部', path: '/目录/内部' },
    { id: key(rootDepartmentId), name: '目录', path: '/目录' },
  ] });
  assert.deepEqual(paths, ['/oauth2/token', '/v7/depts/AD_root/children', '/v7/users/AU_target/depts']);
});

test('pagination bounds reject repeated cursors and more than ten pages without returning incomplete data', async () => {
  for (const repeat of [true, false]) {
    let count = 0;
    const directory = provider(async url => url.endsWith('/oauth2/token') ? token()
      : page([item(String(++count), '部门')], repeat ? 'duplicate' : `page-${count}`));
    await assert.rejects(directory.listDepartments({ identity }), { code: 'WPS_DIRECTORY_UNAVAILABLE' });
    assert.equal(count, repeat ? 2 : 10);
  }
});

test('bad responses, untrusted redirects, and upstream errors disclose no credential or response contents', async () => {
  for (const bad of [
    () => Response.json({ code: 5, msg: appSecret }),
    () => Response.redirect('https://example.invalid/', 302),
    () => new Response(appSecret, { headers: { 'content-type': 'text/plain' } }),
    () => new Response('{}",', { headers: { 'content-type': 'application/json', 'content-length': '600000' } }),
    () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(300_000));
        controller.enqueue(new Uint8Array(300_000));
        controller.close();
      },
    }), { headers: { 'content-type': 'application/json' } }),
    () => Response.json({ code: 0, data: { items: [{ id: 'a', name: '\u0000', secret: appSecret }] } }),
  ]) {
    const directory = provider(async url => url.endsWith('/oauth2/token') ? token() : bad());
    await assert.rejects(directory.listDepartments({ identity }), error =>
      error.code === 'WPS_DIRECTORY_UNAVAILABLE' && !String(error).includes(appSecret) && !String(error).includes('app-token'));
  }
});

test('abort and timeout are bounded even when the transport never settles', async () => {
  let requests = 0;
  const directory = provider(() => { requests++; return new Promise(() => {}); }, { timeoutMs: 20 });
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(directory.listDepartments({ identity, signal: aborted.signal }), { code: 'WPS_DIRECTORY_ABORTED' });
  assert.equal(requests, 0);
  await assert.rejects(directory.listDepartments({ identity }), { code: 'WPS_DIRECTORY_UNAVAILABLE' });
  assert.equal(requests, 1);
});

test('concurrent lookups share one app token request and cancellation does not invalidate the token for the other caller', async () => {
  let startToken, finishToken, tokens = 0, directoryCalls = 0;
  const started = new Promise(resolve => { startToken = resolve; });
  const response = new Promise(resolve => { finishToken = resolve; });
  const directory = provider(async url => {
    if (url.endsWith('/oauth2/token')) { tokens++; startToken(); return response; }
    directoryCalls++;
    return page([item('one', '部门')]);
  });
  const caller = new AbortController();
  const first = directory.listDepartments({ identity, signal: caller.signal });
  const second = directory.listDepartments({ identity });
  await started;
  caller.abort(Error('private cancellation details'));
  await assert.rejects(first, { code: 'WPS_DIRECTORY_ABORTED' });
  finishToken(token());
  assert.deepEqual(await second, { available: true, departments: [{ id: key('one'), name: '部门' }] });
  assert.equal(tokens, 1);
  assert.equal(directoryCalls, 1);
});

test('one expired upstream credential is replaced without retrying unrelated errors', async () => {
  let tokens = 0;
  const used = [];
  const directory = provider(async (url, request) => {
    if (url.endsWith('/oauth2/token')) return token(`credential-${++tokens}`);
    used.push(new Headers(request.headers).get('authorization'));
    return used.length === 1 ? Response.json({ code: 401000001 }, { status: 401 }) : page([]);
  });
  assert.deepEqual(await directory.listDepartments({ identity }), { available: true, departments: [] });
  assert.deepEqual(used, ['Bearer credential-1', 'Bearer credential-2']);
  assert.equal(tokens, 2);
});

test('an automatic lookup uses only the contact identity checked at invocation', async () => {
  const contact = { ...contactIdentity };
  const directory = provider(async url => {
    if (url.endsWith('/oauth2/token')) return token();
    if (url.includes('/depts/AD_root/children')) {
      contact.userId = 'AU_unverified';
      return page([]);
    }
    assert.equal(new URL(url).pathname, '/v7/users/AU_target/depts');
    return page([]);
  });
  assert.deepEqual(await directory.listDepartments({ identity, contactIdentity: contact }), { available: true, departments: [] });
});

test('people lookup returns only requested values for visible members of the configured department scope', async () => {
  const requests = [];
  const inScope = { id: 'inside', name: '数据组' };
  const outside = { id: 'outside', name: '外部' };
  const directory = provider(async (rawUrl, request) => {
    const url = new URL(rawUrl);
    requests.push(url.pathname);
    if (url.pathname === '/oauth2/token') return token();
    if (url.pathname === '/v7/depts/AD_root/children') return page([inScope]);
    assert.equal(url.pathname, '/v7/users/batch_read');
    assert.equal(request.method, 'POST');
    const headers = new Headers(request.headers);
    assert.equal(headers.get('x-kso-authorization'), kso1Signature({
      appId, appSecret, method: 'POST', requestUri: '/v7/users/batch_read', contentType: 'application/json',
      ksoDate: headers.get('x-kso-date'), body: request.body,
    }));
    const body = JSON.parse(request.body);
    assert.deepEqual(body.status, ['active', 'notactive', 'disabled']);
    assert.equal(body.with_dept, true);
    if (body.user_ids.length === 1) {
      assert.deepEqual(body.user_ids, ['AU_manager']);
      return page([{ id: 'AU_manager', user_name: '测试主管', depts: [inScope] }]);
    }
    assert.deepEqual(body.user_ids, ['AU_target', 'AU_outside']);
    return page([
      { id: 'AU_target', user_name: '测试成员', def_dept_id: 'outside', depts: [outside, inScope], employee_id: '0007', leader_id: 'AU_manager', email: 'unverified@example.invalid' },
      { id: 'AU_outside', depts: [outside], employee_id: 'not-visible', leader_id: 'AU_outside_manager' },
    ]);
  });
  assert.deepEqual(await directory.readPersonInfo({ identity, requests: [
    { id: 'target', contactIdentity, parts: ['department', 'manager', 'email', 'employeeId'] },
    { id: 'outside', contactIdentity: { ...contactIdentity, userId: 'AU_outside' }, parts: ['employeeId'] },
  ] }), { people: [{ id: 'target', values: { department: '数据组', manager: '测试主管', employeeId: '0007' } }] });
  assert.deepEqual(requests, ['/oauth2/token', '/v7/depts/AD_root/children', '/v7/users/batch_read', '/v7/users/batch_read']);
});

test('explicit enterprise mailbox configuration uses the verified mailbox address for the selected user', async () => {
  const directory = provider(async (rawUrl) => {
    const { pathname } = new URL(rawUrl);
    if (pathname === '/oauth2/token') return token();
    if (pathname === '/v7/depts/AD_root/children') return page([]);
    if (pathname === '/v7/users/batch_read') return page([{ id: 'AU_target', depts: [{ id: rootDepartmentId, name: '研发' }], email: 'profile@example.invalid' }]);
    assert.equal(pathname, '/v7/user_mailboxes/AU_target');
    return Response.json({ code: 0, data: { email_address: 'enterprise@example.invalid', email_type: 'user', is_primary: true } });
  }, { readEnterpriseMailbox: true });
  assert.deepEqual(await directory.readPersonInfo({ identity, requests: [{ id: 'target', contactIdentity, parts: ['email'] }] }), {
    people: [{ id: 'target', values: { email: 'enterprise@example.invalid' } }],
  });
});

test('an entirely invisible WPS user batch resolves to an empty directory projection', async () => {
  const directory = provider(async rawUrl => {
    const { pathname } = new URL(rawUrl);
    if (pathname === '/oauth2/token') return token();
    if (pathname === '/v7/depts/AD_root/children') return page([]);
    assert.equal(pathname, '/v7/users/batch_read');
    return Response.json({ code: 403 }, { status: 403 });
  });
  const requests = [{ id: 'outside', contactIdentity, parts: ['department', 'manager', 'email', 'employeeId'] }];
  assert.deepEqual(await directory.readPersonInfo({ identity, requests }), { people: [] });
});

function scopedProvider(ids, respond) {
  const calls = [];
  const directory = provider(async (url, init) => {
    const { pathname, searchParams } = new URL(url);
    calls.push(pathname);
    if (pathname === '/oauth2/token') return token();
    if (pathname === '/v7/contacts/permissions_scope') return page([
      { scope:'org', permission_type:'visit', dept_ids:ids, user_ids:['private-user'] },
      { scope:'partner', permission_type:'visit', dept_ids:['private-partner'] },
    ]);
    if (pathname === '/v7/depts/batch_read') {
      const { dept_ids } = JSON.parse(init.body);
      assert.ok(dept_ids.length <= 50);
      return page(dept_ids.reverse().map(id => item(id, '部门' + id)));
    }
    return respond(pathname, searchParams);
  }, { rootDepartmentId:'@wps:org' });
  return { directory, calls };
}

test('application scope supplies project roots, children, selectable people, department fields and person info', async () => {
  const { directory, calls } = scopedProvider(['B','A','B'], (path, query) => {
    if (path === '/v7/depts/A/children') return page([{ ...item('sub','视觉'), parent_id:'A' }]);
    if (path === '/v7/depts/B/children') return page([]);
    if (path === '/v7/depts/sub/members') return page([
      { dept_id:'sub', user_id:'one', user_info:{ id:'one', status:'active', user_name:'测试用户' } },
      { dept_id:'other', user_id:'two', user_info:{ id:'two', status:'active', user_name:'范围外' } },
    ]);
    if (path === '/v7/users/AU_target/depts') return page([item('B','B'),item('other','范围外')]);
    if (path === '/v7/users/batch_read') return page([{ id:'AU_target', depts:[item('sub','视觉'),item('other','范围外')] }]);
    throw Error('unexpected '+path+'?'+query);
  });
  const access = createWpsProjectDirectory({ provider:directory });
  const session = { clientId:'admin', wpsIdentity:identity };
  const browse = (kind, parent) => access.browse(session, new URLSearchParams({ kind,
    ...(parent ? { parentId:parent.handle } : {}) }), undefined, () => {});
  const { items } = await browse('departments');
  assert.deepEqual(items.map(item=>item.name), ['部门A','部门B']);
  assert.deepEqual((await browse('users')).items, []);
  const child = (await browse('departments', items[0])).items[0];
  assert.equal(child.name, '视觉');
  const people = (await browse('users', child)).items;
  assert.deepEqual(people.map(p=>p.name), ['测试用户']);
  assert.deepEqual(access.selections(session, null, [{ companyId,userId:'one' }], identity).memberNames,
    [{ companyId,userId:'one',name:'测试用户' }]);
  const catalogue = await directory.listDepartments({identity});
  assert.deepEqual(catalogue.departments.map(d=>d.id).sort(), [key('A'),key('B'),key('sub')].sort());
  assert.deepEqual((await directory.listDepartments({identity,contactIdentity})).departments, [{ id:key('B'),name:'部门B' }]);
  assert.deepEqual(await directory.readPersonInfo({identity,requests:[{id:'cell',contactIdentity,parts:['department']}]}),
    { people:[{id:'cell',values:{department:'视觉'}}] });
  assert.ok(!calls.some(path=>path.includes('root') || path.includes('wps') || path.includes('private')));
});

test('enterprise contacts page within one authorized root, advance to the next, and invalidate on scope change', async () => {
  const ids = ['A','B'];
  const member = (dept_id, user_id) => ({ dept_id, user_id, user_info:{id:user_id,status:'active',user_name:user_id} });
  const { directory } = scopedProvider(ids, (path, query) => {
    if (path === '/v7/depts/A/members') {
      if (query.has('page_token')) {
        assert.equal(query.get('page_token'), 'private-upstream');
        return page([member('A','second')]);
      }
      return page([member('A','first')], 'private-upstream');
    }
    if (path === '/v7/depts/B/members') {
      assert.ok(!query.has('page_token'));
      return page([member('B','third')]);
    }
    throw Error('out of scope');
  });
  const list = cursor => directory.listContacts({ identity, cursor });
  const first = await list();
  assert.doesNotMatch(JSON.stringify(first), /private/);
  const second = await list(first.nextCursor);
  const third = await list(second.nextCursor);
  assert.deepEqual([first,second,third].map(p=>p.contacts[0].name), ['first','second','third']);
  assert.equal(third.nextCursor, undefined);
  ids.pop();
  await assert.rejects(list(second.nextCursor), {code:'WPS_DIRECTORY_CURSOR_INVALID'});
});

test('one contact search batch reuses a department tree only inside its own root and request', async () => {
  const roots = ['A','B'];
  const member = (dept_id, user_id) => ({dept_id, user_id, user_info:{id:user_id,status:'active',user_name:user_id}});
  const { directory, calls } = scopedProvider(roots, (path, query) => {
    if (path === '/v7/depts/A/children') return page([item('subA','设计')]);
    if (path === '/v7/depts/B/children') return page([item('subB','研发')]);
    if (path === '/v7/depts/A/members') return query.has('page_token')
      ? page([member('subA','two')]) : page([member('subA','one')], 'more');
    if (path === '/v7/depts/B/members') return page([member('subA','unrelated'),member('subB','three')]);
    throw Error('Unexpected path ' + path);
  });
  const batch = {};
  const first = await directory.listContacts({identity}, batch);
  const second = await directory.listContacts({identity,cursor:first.nextCursor}, batch);
  const third = await directory.listContacts({identity,cursor:second.nextCursor}, batch);
  assert.deepEqual([first,second,third].flatMap(result => result.contacts.map(person => person.name)), ['one','two','three']);
  assert.equal(calls.filter(path => path.endsWith('/permissions_scope')).length, 1);
  assert.deepEqual(calls.filter(path => path.endsWith('/children')), ['/v7/depts/A/children','/v7/depts/B/children']);
  roots.pop();
  await assert.rejects(directory.listContacts({identity,cursor:second.nextCursor}, {}), {code:'WPS_DIRECTORY_CURSOR_INVALID'});
});

test('authorized departments use bounded batches, opaque paging and reject arbitrary cursors', async () => {
  const { directory, calls } = scopedProvider(Array.from({length:51}, (_,i)=>'d'+i));
  const get = cursor => directory.listAccessDirectory({ identity,kind:'departments',cursor });
  const first = await get();
  assert.equal(first.items.length, 50);
  assert.equal(calls.filter(path=>path.endsWith('batch_read')).length, 2);
  const last = await get(first.nextCursor);
  assert.equal(last.nextCursor, undefined);
  assert.equal(new Set([...first.items,...last.items].map(item=>item.id)).size, 51);
  await assert.rejects(get('fake'), {code:'WPS_DIRECTORY_CURSOR_INVALID'});
});

test('department membership follows current WPS parent IDs up to authorized roots, never names or invisible branches', async () => {
  const calls=[];
  const directory=provider(async (address,init)=>{
    const {pathname}=new URL(address);
    calls.push(pathname);
    if(pathname==='/oauth2/token')return token();
    if(pathname==='/v7/contacts/permissions_scope')return page([{scope:'org',permission_type:'visit',dept_ids:['A','B']}]);
    if(pathname==='/v7/users/AU_actor/depts')return page([
      {id:'child',parent_id:'middle'}, {id:'B',parent_id:'enterprise'},
      {id:'other',parent_id:'outside',abs_path:'/A/middle',name:'child'},
    ]);
    if(pathname==='/v7/depts/batch_read'){
      assert.deepEqual(JSON.parse(init.body).dept_ids.sort(),['middle','outside']);
      return page([{id:'middle',parent_id:'A'}]);
    }
    throw Error('unexpected '+pathname);
  },{rootDepartmentId:'@wps:org'});
  assert.deepEqual(await directory.departmentMemberships({identity}),new Set(['A','B','middle','child']));
  assert.equal(calls.length,4);
  for(const extra of [{userId:'../other'},{companyId:'foreign'},{appId:'other'}]){
    await assert.rejects(directory.departmentMemberships({identity:{...identity,...extra}}),{code:'WPS_DIRECTORY_FORBIDDEN'});
  }
  assert.equal(calls.length,4);
});

test('department membership fills omitted parent IDs from WPS records and skips unverified branches',async()=>{
  const batches=[];
  const directory=provider(async (address,init)=>{
    if(address.endsWith('/oauth2/token'))return token();
    if(address.endsWith('/depts'))return page([{id:'direct'},{id:'hidden',abs_path:'/'+rootDepartmentId},{id:'partial'}]);
    assert.ok(address.endsWith('/depts/batch_read'));
    batches.push(JSON.parse(init.body).dept_ids);
    return batches.length===1?page([{id:'direct',parent_id:'middle'},{id:'partial'}]):page([{id:'middle',parent_id:rootDepartmentId}]);
  });
  assert.deepEqual(await directory.departmentMemberships({identity}),new Set(['direct','middle',rootDepartmentId]));
  assert.deepEqual(batches,[['direct','hidden','partial'],['middle']]);
});

test('an invisible ancestor cannot grant a role or mask a separate verified department',async()=>{
  const directory=provider(async address=>{
    if(address.endsWith('/oauth2/token'))return token();
    if(address.endsWith('/depts'))return page([{id:'direct',parent_id:rootDepartmentId},{id:'external',parent_id:'hidden'}]);
    return Response.json({code:403000001},{status:403});
  });
  assert.deepEqual(await directory.departmentMemberships({identity}),new Set([rootDepartmentId,'direct']));
});

test('department verification rejects cycles, unsolicited ancestors and foreign membership',async()=>{
  for(const item of [{id:'other',parent_id:rootDepartmentId},{id:'middle',parent_id:'child'},
    {id:'middle',parent_id:rootDepartmentId,company_id:'other'}]){
    const directory=provider(async address=>{
      if(address.endsWith('/oauth2/token'))return token();
      if(address.endsWith('/depts'))return page([{id:'child',parent_id:'middle'}]);
      return page([item]);
    });
    await assert.rejects(directory.departmentMemberships({identity}),{code:'WPS_DIRECTORY_UNAVAILABLE'});
  }
});

test('department checks renew independently from groups and revoke access on unverified membership', async () => {
  let now=0, checks=0, member=true;
  const provider={
    listAccessDirectory:async()=>({items:[{id:'same',name:'同名用户组'}]}),
    departmentMemberships:async()=>{
      checks++;
      if(!member)throw Error('private');
      return new Set(['same']);
    },
  };
  const access=createWpsProjectDirectory({provider,now:()=>now});
  const group={companyId,groupId:'same',role:'reader'},dept={...group,kind:'department',role:'editor'};
  const policy={appId,owner:contactIdentity,members:[],groups:[group,dept]};
  await access.prepare({...policy,groups:[group]},identity);
  assert.equal(access.role(policy,identity),'reader');
  await Promise.all([access.prepare(policy,identity),access.prepare(policy,identity)]);
  assert.equal(checks,1);
  assert.equal(access.role(policy,identity),'editor');
  member=false;
  now+=30000;
  await access.prepare(policy,identity,{renew:true});
  assert.equal(access.role(policy,identity),'reader');
  const departmentOnly={...policy,groups:[dept]};
  assert.equal(access.role(departmentOnly,identity),null);
  await assert.rejects(access.prepare(departmentOnly,identity),{code:'WPS_DIRECTORY_UNAVAILABLE'});
  now+=61000;
  assert.equal(access.role(policy,identity),null);
});
