import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
const api = await import('../server/wps-oauth-client.js');
const config = { appId: 'AK123456', appSecret: 'sk098765', redirectUri: 'https://wenshu.example.test/auth/wps/callback' };
const state = 'state_0123456789abcdefghijk';
const json = (value, init = {}) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' }, ...init });
const tokens = { access_token: 'access-secret', refresh_token: 'refresh-secret', expires_in: 7200, refresh_expires_in: '31536000', token_type: 'bearer' };
const identity = { code: 0, data: { id: 'user_001', company_id: 'company_001', user_name: '真实昵称', avatar: 'https://wps-home.wpscdn.cn/avatar.png' } };

test('authorization URL requests only the official minimum scope and client construction never fetches', () => {
  assert.equal(typeof api.createWpsOAuthClient, 'function');
  const client = api.createWpsOAuthClient({ ...config, fetchImpl() { assert.fail('construction must not perform a request'); } });
  assert.equal(client.appId, config.appId); assert.equal(client.redirectUri, config.redirectUri);
  assert.equal(Object.isFrozen(client), true); assert.equal(Object.hasOwn(client, 'appSecret'), false);
  const url = new URL(client.authorizationUrl(state));
  assert.equal(url.origin, 'https://openapi.wps.cn'); assert.equal(url.pathname, '/oauth2/auth');
  assert.equal(url.searchParams.get('client_id'), 'AK123456');
  assert.equal(url.searchParams.get('redirect_uri'), config.redirectUri);
  assert.equal(url.searchParams.get('scope'), 'kso.user_base.read');
  assert.equal(url.searchParams.get('response_type'), 'code'); assert.equal(url.searchParams.get('state'), state);
  assert.equal(url.searchParams.has('client_secret'), false);
  for (const bad of ['', 'short', 'x\r\nheader', '<script>', 'a'.repeat(257), null]) assert.throws(() => client.authorizationUrl(bad), error => error.code === 'WPS_STATE_INVALID');
});

test('separate cloud file authorization requests the four delegated scopes using WPS comma syntax', () => {
  const client = api.createWpsOAuthClient({ ...config, fetchImpl() { assert.fail('authorization URL must not make a request'); } });
  const url = new URL(client.cloudFilesAuthorizationUrl(state));
  assert.equal(url.origin, 'https://openapi.wps.cn');
  assert.equal(url.pathname, '/oauth2/auth');
  assert.equal(url.searchParams.get('scope'), 'kso.user_base.read,kso.file.read,kso.file.search,kso.doclib.read');
  assert.equal(url.searchParams.get('redirect_uri'), config.redirectUri);
  assert.equal(url.searchParams.get('state'), state);
  assert.equal(url.searchParams.has('client_secret'), false);
  assert.throws(() => client.cloudFilesAuthorizationUrl('short'), { code: 'WPS_STATE_INVALID' });
});

test('Wiki consent requests only the identity and documented Wiki scopes', () => {
  const client = api.createWpsOAuthClient({ ...config, fetchImpl() { assert.fail('unexpected request'); } });
  const target = new URL(client.cloudWikiAuthorizationUrl(state));
  assert.equal(target.origin, 'https://openapi.wps.cn');
  assert.equal(target.pathname, '/oauth2/auth');
  assert.equal(target.searchParams.get('scope'), 'kso.user_base.read,kso.wiki.readwrite');
  assert.equal(target.searchParams.get('state'), state);
  assert.equal(target.searchParams.get('redirect_uri'), config.redirectUri);
  assert.equal(target.searchParams.has('client_secret'), false);
  assert.equal(new URL(client.authorizationUrl(state)).searchParams.get('scope'), 'kso.user_base.read');
});

test('KSO-1 uses the official empty-body and JSON-body known vectors', () => {
  assert.equal(typeof api.kso1Signature, 'function');
  const shared = { ...config, contentType: 'application/json', ksoDate: 'Mon, 02 Jan 2006 15:04:05 GMT' };
  assert.equal(api.kso1Signature({ ...shared, method: 'GET', requestUri: '/v7/test?key=value', body: '' }), 'KSO-1 AK123456:ce8df66877175e5198c8ea1362ffddf82e4941c6f25a4ca205a1ad09d0faaf03');
  assert.equal(api.kso1Signature({ ...shared, method: 'POST', requestUri: '/v7/test/body', body: '{"key": "value"}' }), 'KSO-1 AK123456:c46e6c988130818ecba2484d51ac685948fbbef6814602c7874d6bfc41dc17b3');
});

test('code exchange posts URL-encoded credentials and validates the actual top-level OAuth response', async () => {
  let calls = 0;
  const client = api.createWpsOAuthClient({ ...config, appSecret: 'secret&=+%中文', fetchImpl: async (url, request) => {
    calls++; assert.equal(url, 'https://openapi.wps.cn/oauth2/token');
    assert.equal(request.method, 'POST'); assert.equal(request.redirect, 'error');
    assert.equal(new Headers(request.headers).get('content-type'), 'application/x-www-form-urlencoded');
    const form = new URLSearchParams(request.body); assert.equal(form.get('grant_type'), 'authorization_code');
    assert.equal(form.get('client_secret'), 'secret&=+%中文'); assert.equal(form.get('code'), 'one-use&+code');
    assert.equal(form.get('redirect_uri'), config.redirectUri); assert.equal(form.get('client_id'), config.appId);
    return json(tokens);
  } });
  assert.deepEqual(await client.exchangeCode('one-use&+code'), { accessToken: 'access-secret', refreshToken: 'refresh-secret', expiresIn: 7200, refreshExpiresIn: 31536000, tokenType: 'bearer' });
  assert.equal(calls, 1);
});

test('current user is fetched with a server bearer token and exact KSO-1 signature', async () => {
  const client = api.createWpsOAuthClient({ ...config, fetchImpl: async (url, request) => {
    assert.equal(url, 'https://openapi.wps.cn/v7/users/current'); assert.equal(request.method, 'GET'); assert.equal(request.redirect, 'error');
    assert.equal(request.body, undefined);
    const headers = new Headers(request.headers); assert.equal(headers.get('authorization'), 'Bearer access-secret');
    assert.equal(headers.get('content-type'), 'application/json'); assert.match(headers.get('x-kso-date'), / GMT$/);
    assert.equal(headers.get('x-kso-authorization'), api.kso1Signature({ ...config, method: 'GET', requestUri: '/v7/users/current', contentType: 'application/json', ksoDate: headers.get('x-kso-date'), body: '' }));
    return json(identity);
  } });
  assert.deepEqual(await client.fetchUser('access-secret'), { id: 'user_001', companyId: 'company_001', name: '真实昵称', avatar: 'https://wps-home.wpscdn.cn/avatar.png' });
});

test('provider rejection, invalid status and corrupt identity never become an authenticated user', async () => {
  for (const value of [{ data: identity.data }, { code: '0', data: identity.data }, { code: 403000001, data: identity.data }, { code: 0, data: { ...identity.data, id: '' } }, { code: 0, data: { ...identity.data, company_id: '' } }, { code: 0, data: { ...identity.data, user_name: null } }]) {
    const client = api.createWpsOAuthClient({ ...config, fetchImpl: async () => json(value) });
    await assert.rejects(client.fetchUser('access-secret'), error => /^WPS_/.test(error.code));
  }
  for (const value of [{ code: 0, data: tokens }, { ...tokens, access_token: '' }, { ...tokens, expires_in: 0 }, { ...tokens, token_type: 'unknown' }, { ...tokens, refresh_expires_in: '1x' }]) {
    const client = api.createWpsOAuthClient({ ...config, fetchImpl: async () => json(value) });
    await assert.rejects(client.exchangeCode('code-secret'), error => /^WPS_/.test(error.code));
  }
});

test('unusable optional OAuth pictures do not prevent a verified identity from signing in', async () => {
  for (const avatar of [null, 'javascript:alert(1)', 'https://arbitrary.invalid/avatar.png', 'http://wpscdn.cn:8080/avatar.png']) {
    const client = api.createWpsOAuthClient({ ...config, fetchImpl:async () => json({ code:0,data:{...identity.data,avatar} }) });
    assert.deepEqual(await client.fetchUser('access-secret'), { id:'user_001',companyId:'company_001',name:'真实昵称' });
  }
});

test('redirects, HTTP failures, non-JSON and oversized responses are bounded and sanitized', async () => {
  const responses = [
    [() => new Response(null, { status: 302, headers: { location: 'https://evil.test/?token=access-secret' } }), 'WPS_REDIRECT'],
    [() => json({ msg: 'access-secret code-secret sk098765' }, { status: 401 }), 'WPS_HTTP_ERROR'],
    [() => new Response('not json access-secret', { headers: { 'content-type': 'application/json' } }), 'WPS_RESPONSE_INVALID'],
    [() => new Response('<html>access-secret</html>', { headers: { 'content-type': 'text/html' } }), 'WPS_RESPONSE_INVALID'],
    [() => new Response('x'.repeat(65537), { headers: { 'content-type': 'application/json' } }), 'WPS_RESPONSE_TOO_LARGE'],
    [() => json(tokens, { headers: { 'content-type': 'application/json', 'content-length': '99999999' } }), 'WPS_RESPONSE_TOO_LARGE'],
  ];
  for (const [make, code] of responses) {
    const client = api.createWpsOAuthClient({ ...config, fetchImpl: async () => make() });
    await assert.rejects(client.exchangeCode('code-secret'), error => error.code === code && !/access-secret|code-secret|sk098765|evil\.test/.test(String(error)));
  }
  const client = api.createWpsOAuthClient({ ...config, fetchImpl: async () => { throw Error('network access-secret code-secret sk098765'); } });
  await assert.rejects(client.exchangeCode('code-secret'), error => error.code === 'WPS_NETWORK_ERROR' && !/access-secret|code-secret|sk098765/.test(String(error)));
});

test('one deadline covers both an unresponsive fetch and a stalled response stream', async () => {
  for (const fetchImpl of [() => new Promise(() => {}), async () => new Response(new ReadableStream({ start() {} }), { headers: { 'content-type': 'application/json' } })]) {
    const client = api.createWpsOAuthClient({ ...config, timeoutMs: 20, fetchImpl });
    await assert.rejects(client.exchangeCode('code-secret'), error => error.code === 'WPS_TIMEOUT');
  }
});

test('bad configuration, code and bearer inputs fail locally without issuing requests or exposing secrets', async () => {
  for (const patch of [{ appId: '' }, { appSecret: '' }, { redirectUri: 'javascript:secret' }, { redirectUri: 'https://user:secret@example.test/' }, { redirectUri: 'https://example.test/#token' }, { timeoutMs: 0 }]) assert.throws(() => api.createWpsOAuthClient({ ...config, ...patch }), error => error.code === 'WPS_CONFIG_INVALID');
  const client = api.createWpsOAuthClient({ ...config, fetchImpl() { assert.fail('invalid input must not issue a request'); } });
  for (const value of ['', '\r\nsecret', 'a'.repeat(20000), null]) {
    await assert.rejects(client.exchangeCode(value), error => error.code === 'WPS_CODE_INVALID');
    await assert.rejects(client.fetchUser(value), error => error.code === 'WPS_TOKEN_INVALID');
  }
});

test('native fetch against a loopback fixture encodes the form and never follows a credential redirect', async t => {
  let mode = 'success', redirectedHits = 0, submitted;
  const server = http.createServer(async (request, response) => {
    if (request.url === '/credential-redirect') { redirectedHits++; response.end(); return; }
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    submitted = new URLSearchParams(Buffer.concat(chunks).toString());
    if (mode === 'stall') return;
    if (mode === 'redirect') { response.writeHead(302, { location: '/credential-redirect' }); response.end(); return; }
    response.setHeader('content-type', 'application/json');
    response.end(mode === 'large' ? 'x'.repeat(65537) : JSON.stringify(request.url === '/oauth2/token' ? tokens : identity));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const client = api.createWpsOAuthClient({ ...config, timeoutMs: 150, fetchImpl: (url, init) => {
    const official = new URL(url); assert.equal(official.origin, 'https://openapi.wps.cn');
    return fetch(origin + official.pathname, init);
  } });
  assert.equal((await client.exchangeCode('encoded&code+')).accessToken, 'access-secret');
  assert.equal(submitted.get('code'), 'encoded&code+'); assert.equal(submitted.get('client_secret'), config.appSecret);
  assert.equal((await client.fetchUser('access-secret')).id, 'user_001');
  mode = 'redirect'; await assert.rejects(client.exchangeCode('code-secret'), error => error.code === 'WPS_NETWORK_ERROR');
  assert.equal(redirectedHits, 0);
  mode = 'large'; await assert.rejects(client.exchangeCode('code-secret'), error => error.code === 'WPS_RESPONSE_TOO_LARGE');
  mode = 'stall'; await assert.rejects(client.exchangeCode('code-secret'), error => error.code === 'WPS_TIMEOUT');
});

test('provider avatar links are upgraded to HTTPS without changing user or signature', async () => {
  for (const avatar of ['http://wpscdn.cn/avatar.png','//wps-home.wpscdn.cn/pic?size=128','https://wps.cn/face?sign=private']) {
    const client = api.createWpsOAuthClient({ ...config, fetchImpl:async () => json({code:0,data:{...identity.data,avatar}}) });
    assert.equal((await client.fetchUser('access-secret')).avatar, avatar.replace(/^(?:http:)?\/\//,'https://'));
  }
});
