import test from 'node:test';
import assert from 'node:assert/strict';
import { checkWpsDirectory } from '../server/wps-department-directory.js';
import { kso1Signature } from '../server/wps-oauth-client.js';

const appId = 'AK_DirectoryTest', appSecret = 'synthetic-secret', token = 'synthetic-token';
const company = { id:'AC_TenantAb', name:'示例企业' }, root = { id:'AD_RootAb', name:'组织根部门' };
const tokenPath = '/oauth2/token', principalPath = '/v7/service_principals/current';
const companyPath = '/v7/companies/current', rootPath = '/v7/depts/root', groupsPath = '/v7/groups';
const ok = data => Response.json({ code:0, data });
const forbidden = () => Response.json({
  code:400000003,
  message:'kso: PermissionDenied access_token verify err: invalid_scope private-trace ' + token + ' ' + appSecret,
}, { status:403 });

async function probe(options = {}, override = () => undefined) {
  const calls = [];
  async function fetchImpl(address, init) {
    const url = new URL(address);
    calls.push({ url, init });
    const path = url.pathname;
    const replacement = override(path, url, init);
    if (replacement) return replacement;
    if (path === tokenPath) return Response.json({ access_token:token, token_type:'Bearer', expires_in:7200 });
    if (path === principalPath) return ok({ company_id:company.id, app_id:appId, status:'active', id:'private-principal' });
    if (path === companyPath) return ok({ ...company, owner_id:'private-owner' });
    if (path === rootPath) return ok({ ...root, leaders:[{ user_id:'private-leader' }] });
    if (path === groupsPath || /^\/v7\/depts\/[\w-]+\/(children|members)$/.test(path)) return ok({ items:[] });
    return Response.json({ code:404, message:'private-unexpected-route' }, { status:404 });
  }
  const result = await checkWpsDirectory({ appId, appSecret, ...options, fetchImpl });
  // Check the requests here rather than in the mock. A provider error handler
  // must not be able to swallow an assertion about an unsafe request.
  for (const { url, init } of calls) {
    assert.equal(url.origin, 'https://openapi.wps.cn');
    assert.doesNotMatch(url.href, /synthetic-|client_secret|access_token/);
    assert.equal(init.redirect, 'error');
    const headers = new Headers(init.headers);
    assert.equal(headers.has('cookie'), false);
    if (url.pathname === tokenPath) {
      assert.equal(init.method, 'POST');
      assert.deepEqual(Object.fromEntries(new URLSearchParams(init.body)), {
        grant_type:'client_credentials', client_id:appId, client_secret:appSecret,
      });
      continue;
    }
    const batch = url.pathname === '/v7/depts/batch_read';
    assert.equal(init.method, batch ? 'POST' : 'GET');
    if (!batch) assert.ok(!init.body);
    assert.equal(headers.get('authorization'), 'Bearer ' + token);
    assert.equal(headers.get('x-kso-authorization'), kso1Signature({
      appId, appSecret, method:init.method, requestUri:url.pathname + url.search, body:init.body,
      contentType:headers.get('content-type'), ksoDate:headers.get('x-kso-date'),
    }));
  }
  assert.doesNotMatch(JSON.stringify(result), /synthetic-|private-|access_token|PermissionDenied|invalid_scope|KSO-1 /i);
  assert.ok(result.checks.length > 0);
  for (const item of result.checks) {
    assert.equal(typeof item.ok, 'boolean');
    assert.ok(typeof item.label === 'string' && item.label.trim());
    assert.ok(typeof item.message === 'string' && item.message.trim());
  }
  const failures = result.checks.filter(item => !item.ok);
  return { result, failures, paths:calls.map(({ url }) => url.pathname) };
}

test('WPS directory check discovers the company and root using only the app credentials and accepts empty lists', async () => {
  const { result, paths, failures } = await probe();
  assert.deepEqual(failures, []);
  assert.deepEqual(result.company, company);
  assert.deepEqual(result.root, root);
  assert.deepEqual(paths.sort(), [tokenPath, principalPath, companyPath, rootPath, groupsPath,
    '/v7/depts/' + root.id + '/children', '/v7/depts/' + root.id + '/members'].sort());
});

test('WPS directory check tests both children and members at the configured subdepartment', async () => {
  const rootDepartmentId = 'AD_SubTeam';
  const { paths, failures } = await probe({ companyId:company.id, rootDepartmentId });
  assert.deepEqual(failures, []);
  for (const part of ['children', 'members']) {
    assert.ok(paths.includes('/v7/depts/' + rootDepartmentId + '/' + part));
    assert.ok(!paths.includes('/v7/depts/' + root.id + '/' + part));
  }
});

test('an invalid scope on contact and group endpoints preserves the principal company and identifies both permissions', async () => {
  const { result, failures, paths } = await probe({}, path => {
    if (path !== tokenPath && path !== principalPath) return forbidden();
  });
  assert.equal(result.company?.id, company.id);
  assert.ok(paths.includes(groupsPath));
  assert.ok(failures.some(item => item.message.includes('kso.contact.read')));
  assert.ok(failures.some(item => item.message.includes('kso.group.read')));
});

test('group-only scope denial does not fail department detection or imply missing contact scope', async () => {
  const { result, failures } = await probe({}, path => path === groupsPath ? forbidden() : undefined);
  assert.deepEqual(result.company, company);
  assert.deepEqual(result.root, root);
  assert.ok(failures.some(item => item.message.includes('kso.group.read')));
  assert.ok(!failures.some(item => item.message.includes('kso.contact.read')));
});

test('configured WPS enterprise ID matching is case-sensitive and reports the detected company', async () => {
  const { result, failures } = await probe({ companyId:company.id.toLowerCase() });
  assert.equal(result.company?.id, company.id);
  assert.ok(failures.some(item => /企业|公司|company/i.test(item.label + item.message)));
});

test('an invalid department ID is reported without substituting the enterprise root', async () => {
  const rootDepartmentId = root.id.toLowerCase();
  const { failures, paths } = await probe({ companyId:company.id, rootDepartmentId }, path =>
    path.startsWith('/v7/depts/' + rootDepartmentId + '/') ?
      Response.json({ code:400000001, message:'private-invalid-department' }, { status:404 }) : undefined);
  assert.ok(failures.length > 0);
  assert.ok(!paths.some(path => path.startsWith('/v7/depts/' + root.id + '/')));
});

for (const [kind, reject] of [
  ['invalid client', () => Response.json({ error:'invalid_client', error_description:'private-detail ' + appSecret }, { status:401 })],
  ['network failure', () => { throw Error('private-exception ' + token); }],
]) {
  test('WPS directory check stops after ' + kind + ' and returns only safe diagnostics', async () => {
    const { result, failures, paths } = await probe({}, reject);
    assert.deepEqual(paths, [tokenPath]);
    assert.equal(result.company, undefined);
    assert.equal(result.root, undefined);
    assert.equal(failures.length, result.checks.length);
  });
}

test('principal mismatches and disabled installations stop checks before reading the directory', async () => {
  for (const extra of [{ app_id:'another' }, { status:'disabled' }, { company_id:token }]) {
    const { result, failures, paths } = await probe({}, path => path === principalPath ?
      ok({ app_id:appId, company_id:company.id, status:'active', ...extra }) : undefined);
    assert.equal(failures.length, 1);
    assert.equal(result.company, undefined);
    assert.deepEqual(paths, [tokenPath, principalPath]);
  }
});

test('a hidden root does not mask a usable selected department, or report missing scopes as fact', async () => {
  const { result, failures, paths } = await probe({ rootDepartmentId:'AD_Visible' }, path => {
    if (path === companyPath) return ok({ ...company, name:appSecret });
    if (path === rootPath) return Response.json({ code:403000001, msg:'private-root' }, { status:403 });
    if (path === groupsPath) return ok({ items:[{ id:'private-id', name:'private-group' }] });
  });
  assert.equal(result.root, undefined);
  assert.deepEqual(result.company, { id:company.id, name:'' });
  assert.deepEqual(failures.map(item => item.label), ['根部门']);
  assert.match(failures[0].message, /范围/);
  assert.doesNotMatch(failures[0].message, /未生效/);
  assert.ok(paths.includes('/v7/depts/AD_Visible/members'));
  assert.ok(paths.includes(groupsPath));
});

test('automatic scope diagnoses visible departments with the application token and never probes the enterprise root', async () => {
  const { failures, paths, result } = await probe({ rootDepartmentId:'@wps:org' }, (path, url, init) => {
    if (path === '/v7/contacts/permissions_scope' && url.search === '?scopes=org') return ok({ items:[
      { scope:'org', permission_type:'visit', dept_ids:['AD_B','AD_A','AD_A'], user_ids:['private-user'] },
      { scope:'partner', permission_type:'visit', dept_ids:['private-partner'] },
    ] });
    if (path === '/v7/depts/batch_read' && init.body === JSON.stringify({ dept_ids:['AD_A','AD_B'] }))
      return ok({ items:[{ id:'AD_A', name:'成都' }, { id:'AD_B', name:'美术' }] });
    if (path === rootPath) return forbidden();
  });
  assert.deepEqual(failures, []);
  assert.equal(result.root, undefined);
  assert.ok(!paths.includes(rootPath));
  assert.match(result.checks.find(item=>item.label==='通讯录数据范围').message, /2.*成都.*美术/);
  for (const id of ['AD_A','AD_B']) for (const resource of ['children','members'])
    assert.ok(paths.includes('/v7/depts/'+id+'/'+resource));
});

test('no department grants, invalid scope and a rejected department produce distinct diagnostics', async () => {
  for (const [response, expected] of [
    [() => ok({ items:[{ scope:'org', permission_type:'visit', user_ids:['private-user'] }] }), /个人授权/],
    [() => ok({ items:[] }), /未返回可用/],
    [forbidden, /kso.contact.read 未生效/],
  ]) {
    const { paths, failures } = await probe({ rootDepartmentId:'@wps:org' },
      path => path === '/v7/contacts/permissions_scope' ? response() : undefined);
    assert.equal(failures.length, 1);
    assert.match(failures[0].message, expected);
    assert.ok(!paths.some(path=>path.startsWith('/v7/depts/')));
    assert.ok(paths.includes(groupsPath));
  }
  const denied = await probe({}, path => path === rootPath
    ? Response.json({ code:403000001 }, { status:403 }) : undefined);
  assert.match(denied.failures[0].message, /企业根部门.*数据范围.*403000001/);
  assert.doesNotMatch(denied.failures[0].message, /未生效/);
});

test('diagnostics honor cancellation, deadlines, unsafe input and rate limits', async () => {
  for (const options of [{ signal:AbortSignal.abort() }, { rootDepartmentId:'../elsewhere' }]) {
    const { paths, failures } = await probe(options);
    assert.deepEqual(paths, []);
    assert.ok(failures.length);
  }
  const stalled = await probe({ timeoutMs:40 }, () => new Promise(() => {}));
  assert.match(stalled.failures[0].message, /超时/);
  const limited = await probe({}, path => path === principalPath ? new Response('private-error', { status:429 }) : undefined);
  assert.match(limited.failures[0].message, /频繁/);
});
