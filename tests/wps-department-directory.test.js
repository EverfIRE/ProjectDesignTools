import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createWpsDepartmentDirectory } from '../server/wps-department-directory.js';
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
