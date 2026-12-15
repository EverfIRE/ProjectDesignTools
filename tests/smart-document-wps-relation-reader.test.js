import assert from 'node:assert/strict';
import test from 'node:test';
import { createSmartDocument } from '../public/core/smart-document.js';
import { smartWpsRelationSourceId } from '../public/core/smart-document-wps-source.js';
import { createWpsRelationReader } from '../public/smart-document-wps-relation-reader.js';

const first = { driveId:'drive', fileId:'first' }, second = { driveId:'drive', fileId:'second' };
const idFor = entry => smartWpsRelationSourceId(entry);
const source = (wpsSource, title = wpsSource.fileId) => ({
  id:idFor(wpsSource), wpsSource, title, document:createSmartDocument({ title }),
});
const saved = (...entries) => ({ tables:[{ fields:entries.map(wpsSource => ({
  type:'recordLink', recordLinkSettings:{ sourceResourceId:idFor(wpsSource), wpsSource },
})) }] });
const makeSession = request => ({
  project:{ id:'project' }, workspace:{ workspaceId:'workspace' }, isShared:true, writable:true, ready:true, request,
  room:{ authProvider:'wps', token:'project-capability', clientId:'client', wpsIdentity:{ appId:'app', companyId:'enterprise', userId:'author' } },
});
const delayRequest = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

test('WPS reader scopes requests and keeps selected drafts alongside verified saved sources', async t => {
  let confirmed = saved(first), changed = 0;
  const calls = [];
  const session = makeSession(async (url, body, options) => {
    calls.push([url, body, options.method]);
    assert.equal(options.token, session.room.token);
    if (url.endsWith('/status')) return { available:true, authorized:true };
    if (body) return { source:source(body.entries[0]) };
    return { items:[] };
  });
  assert.equal(createWpsRelationReader({ session:{ ...session, isShared:false }, getSavedDocument:() => confirmed }), undefined);
  const reader = createWpsRelationReader({ session, getSavedDocument:() => confirmed, onChange:() => changed++ });
  t.after(() => reader.destroy());
  assert.equal(reader.hasSavedSources(), true);
  assert.deepEqual(await reader.status(), { available:true, authorized:true });
  await reader.refresh();
  await reader.list({ view:'folder', driveId:'drive', parentId:'0', query:'合成' });
  const selected = await reader.select([second]);
  assert.equal(reader.resolve(idFor(second), second), selected.source.document);
  assert.equal(reader.resolve(idFor(second), first), undefined);
  assert.deepEqual(reader.listCached().map(({ id }) => id).sort(), [idFor(first), idFor(second)].sort());
  assert.deepEqual(calls.slice(0, 4), [
    ['/api/projects/project/wps-cloud-relations/status', undefined, 'GET'],
    ['/api/projects/project/wps-cloud-relations/read', { entries:[first] }, 'POST'],
    ['/api/projects/project/wps-cloud-relations?view=folder&query=%E5%90%88%E6%88%90&driveId=drive&parentId=0', undefined, 'GET'],
    ['/api/projects/project/wps-cloud-relations/select', { entries:[second] }, 'POST'],
  ]);
  confirmed = saved(second);
  await reader.refresh();
  assert.equal(reader.resolve(idFor(first), first), undefined);
  assert.equal(reader.resolve(idFor(second), second).tables[0].title, 'second');
  assert.ok(changed > 0);
});

test('late reads after an account switch or role loss cannot return prior rows', async t => {
  let confirmed = saved(first), request;
  const firstReply = delayRequest();
  const session = makeSession(async (url, body, { signal }) => {
    if (url.endsWith('/select')) return { source:source(body.entries[0]) };
    request = signal;
    return firstReply.promise;
  });
  const reader = createWpsRelationReader({ session, getSavedDocument:() => confirmed });
  t.after(() => reader.destroy());
  await reader.select([second]);
  const pending = reader.refresh();
  session.writable = false;
  confirmed = saved();
  await reader.refresh();
  assert.equal(reader.resolve(idFor(second), second), undefined);
  assert.equal(request.aborted, true);
  firstReply.resolve({ source:source(first) });
  await pending;
  assert.deepEqual(reader.listCached(), []);
  await assert.rejects(reader.select([second]), /编辑/u);
  session.room.wpsIdentity.userId = 'another';
  await assert.rejects(reader.status(), /账号|会话/u);
});

test('a reauthorization response clears both saved and draft caches', async t => {
  let unauthorized = false;
  const sourceUrl = 'https://365.kdocs.cn/l/synthetic-source';
  const session = makeSession(async (url, body) => {
    if (url.endsWith('/status')) return { available:true, authorized:!unauthorized };
    if (unauthorized) throw Object.assign(Error('需要授权'), { status:401, code:'WPS_CLOUD_REAUTHORIZE' });
    const entry = body.entries[0];
    return { source:{ ...source(entry), url:entry.fileId === first.fileId
      ? sourceUrl + '?transient=1' : 'https://example.invalid/l/unsafe' } };
  });
  const reader = createWpsRelationReader({ session, getSavedDocument:() => saved(first) });
  t.after(() => reader.destroy());
  await reader.refresh();
  await reader.select([second]);
  assert.equal(reader.info(idFor(first)).url, sourceUrl);
  assert.equal(reader.info(idFor(second)).url, undefined);
  unauthorized = true;
  assert.equal((await reader.status()).authorized, false);
  assert.deepEqual(reader.listCached(), []);
  assert.equal(reader.info(idFor(first)), undefined);
  await reader.refresh(true);
  await assert.rejects(reader.select([second]), { code:'WPS_CLOUD_REAUTHORIZE' });
  assert.equal(reader.resolve(idFor(first), first), undefined);
});

test('a selected source is not replaced by an older pending read for the same file', async t => {
  const stale = delayRequest();
  const session = makeSession(async url => url.endsWith('/read') ? stale.promise : { source:source(first, 'new') });
  const reader = createWpsRelationReader({ session, getSavedDocument:() => saved(first) });
  t.after(() => reader.destroy());
  const pending = reader.refresh();
  await reader.select([first]);
  stale.resolve({ source:source(first, 'old') });
  await pending;
  assert.equal(reader.listCached()[0].title, 'new');
});

test('manual refresh is scoped to a single authorized source and clears revoked data', async t => {
  const calls = [];
  const updatedAt = '2026-12-01T09:28:00.000Z';
  let name = '原始标题', refused = false;
  const session = makeSession(async (url, { entries, refresh }) => {
    calls.push([url.split('/').at(-1), entries, refresh]);
    if (refused) throw Object.assign(Error('来源已撤权'), { status:403 });
    return { source:{ ...source(entries[0], name), updatedAt } };
  });
  const reader = createWpsRelationReader({ session, getSavedDocument:() => saved(first) });
  t.after(() => reader.destroy());
  await reader.refresh();
  await reader.select([second]);
  name = '最新标题';
  await reader.refreshSource(idFor(first));
  assert.equal(reader.info(idFor(first)).title, name);
  assert.equal(reader.info(idFor(first)).readAt, updatedAt);
  assert.equal(reader.info(idFor(second)).title, '原始标题');
  await reader.refreshSource(idFor(second));
  assert.deepEqual(calls.slice(2), [['read', [first], true], ['select', [second], undefined]]);
  refused = true;
  await assert.rejects(reader.refreshSource(idFor(first)), /来源已撤权/u);
  assert.equal(reader.info(idFor(first)), undefined);
  assert.equal(reader.resolve(idFor(first), first), undefined);
  assert.ok(reader.resolve(idFor(second), second));
});

test('returning to an open table immediately refreshes saved WPS sources for that account', async t => {
  const windowImpl = new EventTarget(), document = new EventTarget();
  windowImpl.document = document;
  let title = '原名', requests = 0;
  const session = makeSession(async (url, { entries, refresh }) => {
    assert.match(url, /\/read$/);
    assert.equal(refresh, undefined);
    requests++;
    return { source:source(entries[0], title) };
  });
  session.writable = false;
  const reader = createWpsRelationReader({ session, windowImpl, getSavedDocument:() => saved(first) });
  t.after(() => reader.destroy());
  await reader.refresh();
  assert.equal(reader.info(idFor(first)).title, '原名');

  document.visibilityState = 'hidden';
  document.dispatchEvent(new Event('visibilitychange'));
  windowImpl.dispatchEvent(new Event('focus'));
  assert.equal(requests, 1);

  title = '来源新名';
  document.visibilityState = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
  windowImpl.dispatchEvent(new Event('focus'));
  await reader.refresh();
  assert.equal(requests, 2, 'visibility and focus coalesce into one read');
  assert.equal(reader.resolve(idFor(first), first).tables[0].title, title);

  reader.destroy();
  windowImpl.dispatchEvent(new Event('focus'));
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(requests, 2);
});

test('readers can authorize through the established popup and immediately reload saved sources', async t => {
  const paths = [];
  const session = makeSession(async (url, body) => {
    paths.push(url);
    if (url.endsWith('/status')) return { available:true, authorized:true };
    return { source:source(body.entries[0]) };
  });
  session.writable = false;
  const reader = createWpsRelationReader({ session, getSavedDocument:() => saved(first) });
  t.after(() => reader.destroy());
  const listeners = new Map();
  const popup = { closed:false, close() { this.closed = true; } };
  const windowImpl = {
    location:{ origin:'https://fixture.invalid' },
    open(path) { assert.equal(path, '/api/auth/wps/cloud-relations/start'); return popup; },
    addEventListener(type, listener) { listeners.set(type, listener); },
    removeEventListener(type) { listeners.delete(type); },
  };
  const pending = reader.authorize({ windowImpl, timeoutMs:1000 });
  listeners.get('message')({ origin:windowImpl.location.origin, source:{}, data:{ type:'wenshu-wps-cloud-relations-complete', ok:true } });
  assert.deepEqual(paths, []);
  listeners.get('message')({ origin:windowImpl.location.origin, source:popup, data:{ type:'wenshu-wps-cloud-relations-complete', ok:true } });
  assert.deepEqual(await pending, { available:true, authorized:true });
  assert.deepEqual(paths, ['/api/projects/project/wps-cloud-relations/status', '/api/projects/project/wps-cloud-relations/read']);
  assert.ok(popup.closed);
  assert.equal(reader.resolve(idFor(first), first).tables[0].title, 'first');
  assert.equal(reader.resolve('missing', {}), undefined);
  await assert.rejects(reader.list({ view:'recent' }), /编辑/u);
});
