import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, realpath, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createPageRenderer, discoverBrowser, normalizeRenderRequest, normalizeRenderBaseUrl,
  createRenderNetworkPolicy, referencedAssetIds, screenshotBounds, pngDimensions, RENDER_LIMITS } from '../server/page-renderer.js';
import { renderFixture } from './helpers/render-fixture.js';

const available = async () => ({ available: true, executable: '/test/browser', name: 'test', source: 'configured' });
const request = () => ({ project: renderFixture(), target: { kind: 'page', id: 'notes' } });
const tick = () => new Promise(resolve => setImmediate(resolve));
const asset = `a_${'a'.repeat(32)}`, otherAsset = `a_${'b'.repeat(32)}`;

test('render inputs are copied, restricted to actual entities, and bounded before queuing', () => {
  const input = request(), normalized = normalizeRenderRequest(input);
  input.project.pages[0].title = 'later edit';
  assert.equal(normalized.project.pages[0].title, '项目资料布局');
  assert.deepEqual(normalized.viewport, { width: 1280, height: 900, deviceScaleFactor: 1 });
  for (const change of [
    { target: { kind: 'url', id: 'https://example.com' } }, { url: 'http://127.0.0.1/admin' }, { expression: 'alert(1)' },
    { target: { kind: 'home', id: 'notes' } }, { target: { kind: 'page', id: 'missing' } }, { target: null }, { format: 'jpeg' }, { format: null },
    { viewport: { width: 0 } }, { viewport: { width: 1921 } }, { viewport: { height: 1441 } },
    { viewport: { width: 500.5 } }, { viewport: { deviceScaleFactor: 3 } }, { viewport: { deviceScaleFactor: 1.5 } },
    { viewport: { isMobile: true } }, { viewport: null }, { viewport: { width: null } },
    { sessionToken: 'invalid' }, { fullPage: 'true' }, { fullPage: null }, { signal: {} },
  ]) assert.throws(() => normalizeRenderRequest({ ...request(), ...change }), error => [400, 404].includes(error.status));
  const archived = request(); archived.project.pages[0].archived = true;
  assert.throws(() => normalizeRenderRequest(archived), error => error.code === 'RENDER_TARGET_NOT_FOUND');
});

test('the renderer origin cannot be a remote server, credentials, or another route', () => {
  assert.equal(normalizeRenderBaseUrl('http://localhost:3000/'), 'http://127.0.0.1:3000');
  assert.equal(normalizeRenderBaseUrl('http://127.0.0.2:3000'), 'http://127.0.0.2:3000');
  assert.equal(normalizeRenderBaseUrl('http://[::1]:3000'), 'http://[::1]:3000');
  for (const url of ['https://example.com', 'http://169.254.169.254', 'file:///tmp/a', 'http://user:pass@127.0.0.1',
    'http://127.0.0.1/other', 'http://127.0.0.1/?token=secret', 'http://127.0.0.1/#x', 'http://0.0.0.0', 'http://[::]']) {
    assert.throws(() => normalizeRenderBaseUrl(url), error => error.code === 'RENDER_ORIGIN_UNAVAILABLE');
  }
});

test('fixed LAN origins must match numeric local interfaces, including canonical IPv6', () => {
  const interfaces = { ethernet: [{ address: '192.0.2.12' }, { address: '2001:0db8:0000:0000:0000:0000:0000:0007' }] };
  assert.equal(normalizeRenderBaseUrl('http://192.0.2.12:3210', { interfaces }), 'http://192.0.2.12:3210');
  assert.equal(normalizeRenderBaseUrl('http://[2001:db8::7]:3210', { interfaces }), 'http://[2001:db8::7]:3210');
  for (const url of ['http://192.0.2.13', 'http://[2001:db8::8]', 'http://machine.local', 'http://example.com', 'http://169.254.169.254']) {
    assert.throws(() => normalizeRenderBaseUrl(url, { interfaces }), error => error.code === 'RENDER_ORIGIN_UNAVAILABLE');
  }
});

test('network policy permits only renderer dependencies and referenced assets of the same project', () => {
  const origin = 'http://127.0.0.1:3000', project = renderFixture();
  project.pages[0].blocks.push({ id: 'image', type: 'image', span: 12, url: `/api/projects/${project.id}/assets/${asset}` });
  const policy = createRenderNetworkPolicy({ origin, project, mainFrameId: 'main' });
  const check = (url, resourceType, extra = {}) => policy({ request: { url: new URL(url, origin).href, method: 'GET' }, resourceType, frameId: 'main', ...extra });
  assert.equal(check('/favicon.svg','Other').allowed,true,'desktop Chromium reports favicon loads as Other');
  assert.equal(check('/api/workspace','Other').allowed,false);
  assert.equal(check('/vendor/univer/formula-preview.js','Other').allowed,true,'the isolated formula worker is a permitted offline preview dependency');
  assert.equal(check('/vendor/univer/univer.js','Other').allowed,false,'the editable runtime remains outside the snapshot boundary');
  for (const [url, type] of [
    ['/ai-render.html', 'Document'], ['/ai-render.js', 'Script'], ['/wiki-frame.js', 'Script'], ['/wiki-editor-preview.js', 'Script'], ['/wiki.css', 'Stylesheet'], ['/fonts.css', 'Stylesheet'],
    ['/vendor/mermaid/chunks/mermaid.esm.min/chunk-ABC.mjs', 'Script'],
    ['/vendor/echarts/echarts.js', 'Script'], ['/vendor/univer/formula-preview.js', 'Script'],
    ['/assets/fonts/NotoSansSC.ttf', 'Font'],
    ['/core/markdown-math.js', 'Script'], ['/vendor/markdown/math.js', 'Script'],
    ['/vendor/markdown/katex.min.css', 'Stylesheet'], ['/vendor/markdown/fonts/KaTeX_Main-Regular.woff2', 'Font'],
    [`/api/projects/${project.id}/assets/${asset}`, 'Image'], ['/assets/knowledge-overview.png', 'Image'],
  ]) assert.equal(check(url, type).allowed, true, url);
  for (const [url, type] of [
    ['http://192.168.1.1/admin', 'Image'], ['http://169.254.169.254/latest/meta-data/', 'Image'], ['http://127.0.0.1:3001/', 'Image'],
    ['https://example.com/pixel.png', 'Image'], ['file:///etc/passwd', 'Image'], ['ws://127.0.0.1:3000/ws', 'WebSocket'],
    ['/api/projects', 'Fetch'], [`/api/projects/${project.id}`, 'Image'], [`/api/projects/foreign/assets/${asset}`, 'Image'],
    [`/api/projects/${project.id}/assets/${otherAsset}`, 'Image'], [`/api/projects/${project.id}/assets/${asset}?query=1`, 'Image'],
    ['/app.js', 'Script'], ['/wiki.js', 'Script'], ['/ai-render.html', 'Image'], ['/index.html', 'Document'],
    ['/vendor/markdown/marked.esm.js', 'Fetch'], ['/assets/../../server/app.js', 'Script'],
    ['/vendor/markdown/fonts/other.ttf', 'Font'], ['/vendor/markdown/katex.min.css', 'Script'],
    ['/assets/%2e%2e%2fsecret.png', 'Image'], ['http://token@127.0.0.1:3000/ai-render.html', 'Document'],
  ]) assert.equal(check(url, type).allowed, false, url);
  assert.equal(check('/ai-render.html', 'Document', { frameId: 'child' }).allowed, false);
  assert.equal(check('/ai-render.html', 'Document', { redirectedRequestId: 'redirect' }).allowed, false);
  assert.equal(check('/ai-render.js', 'Script', { request: { method: 'POST', url: `${origin}/ai-render.js` } }).allowed, false);
  assert.deepEqual([...referencedAssetIds(project, origin)], [asset]);
});

test('the renderer policy admits every first-party static dependency reachable from its entry module', async () => {
  const origin = 'http://127.0.0.1:3000';
  const policy = createRenderNetworkPolicy({ origin, project: renderFixture(), mainFrameId: 'main' });
  const pending = ['/ai-render.js'], visited = new Set(), blocked = [];
  while (pending.length) {
    const pathname = pending.shift();
    if (visited.has(pathname)) continue;
    visited.add(pathname);
    const allowed = policy({ request: { url: origin + pathname, method: 'GET' }, resourceType: 'Script', frameId: 'main' });
    if (!allowed.allowed) blocked.push(pathname);
    // Vendor bundles have their own allowed directory. Inspect our actual module
    // imports/re-exports without executing browser code or launching a browser.
    if (pathname.startsWith('/vendor/')) continue;
    const source = await readFile(new URL(`../public${pathname}`, import.meta.url), 'utf8');
    const imports = /(?:^|[;\r\n])\s*(?:import\b(?!\s*\()|export\b)\s*(?:[^'";]*?\bfrom\s*)?['"]([^'"]+)['"]/g;
    for (const match of source.matchAll(imports)) {
      const dependency = new URL(match[1], origin + pathname);
      assert.equal(dependency.origin, origin, 'snapshot modules must stay on the fixed local origin');
      pending.push(dependency.pathname);
    }
  }
  assert.ok(visited.has('/wiki-editor.js'), 'the traversal must include the actual article renderer');
  assert.deepEqual(blocked, [], 'a blocked transitive import prevents every snapshot from initializing');
});

test('snapshot pages load shared article styles and the policy permits every linked style', async () => {
  const origin = 'http://127.0.0.1:3000';
  const policy = createRenderNetworkPolicy({ origin, project: renderFixture(), mainFrameId: 'main' });
  const html = await readFile(new URL('../public/ai-render.html', import.meta.url), 'utf8');
  const styles = [...html.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*>/g)].map(match => match[1]);
  assert.ok(styles.includes('/component-palette.css'), 'the snapshot must load the same article styles as the reader');
  assert.ok(styles.includes('/component-resize.css'), 'saved component heights require the shared dimension stylesheet in snapshots');
  assert.ok(styles.indexOf('/component-resize.css') > styles.indexOf('/component-palette.css'), 'dimension overrides must follow the base reader styles');
  const smartStyles = await readFile(new URL('../public/smart-document-editor.css', import.meta.url), 'utf8');
  styles.push(...[...smartStyles.matchAll(/@import url\('\.(\/[^']+)'\)/g)].map(match => match[1]));
  for (const pathname of styles) {
    assert.equal(policy({ request: { url: new URL(pathname, origin).href, method: 'GET' }, resourceType: 'Stylesheet', frameId: 'main' }).allowed, true, pathname);
  }
});

test('screenshot bounds preserve the viewport and make full-page truncation explicit', () => {
  const viewport = { width: 1280, height: 900, deviceScaleFactor: 2 };
  const before = { ...viewport }, clip = screenshotBounds({ width: 120000, height: 1000000 }, viewport, true);
  assert.equal(clip.clipped, true);
  assert.ok(clip.pixelWidth * clip.pixelHeight <= RENDER_LIMITS.maxPixels);
  assert.ok(clip.height <= RENDER_LIMITS.maxCaptureDimension);
  assert.deepEqual(viewport, before);
  const screen = screenshotBounds({ width: 1280, height: 10000 }, viewport, false);
  assert.equal(screen.width, 1280); assert.equal(screen.height, 900); assert.equal(screen.clipped, false);
  assert.throws(() => screenshotBounds({ width: Infinity, height: 10 }, viewport, true));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  assert.deepEqual(pngDimensions(png), { width: 1, height: 1 });
  assert.throws(() => pngDimensions(Buffer.from('not a png')), error => error.code === 'RENDER_IMAGE_INVALID');
  assert.throws(() => pngDimensions(png.subarray(0, 33)), error => error.code === 'RENDER_IMAGE_INVALID');
  const inflated = Buffer.from(png); inflated.writeUInt32BE(1000000, 16);
  inflated.writeUInt32BE(1000000, 20);
  assert.throws(() => pngDimensions(inflated), error => error.code === 'RENDER_IMAGE_INVALID');
});

test('browser discovery handles configured paths, executability and absence without launching anything', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'wenshu-discovery-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const executable = path.join(root, process.platform === 'win32' ? 'chrome.exe' : 'chromium');
  await writeFile(executable, 'test only'); await chmod(executable, 0o755);
  const found = await discoverBrowser({ env: { PATH: root }, includeSystemPaths: false });
  assert.equal(found.available, true);
  assert.equal(found.executable, await realpath(executable), 'discovery returns the canonical executable path');
  assert.equal((await discoverBrowser({ browserPath: 'relative/chrome' })).available, false);
  const missing = await discoverBrowser({ browserPath: path.join(root, 'missing'), env: { PATH: root } });
  assert.equal(missing.available, false); assert.equal(missing.code, 'RENDER_BROWSER_UNAVAILABLE');
  if (process.platform !== 'win32') {
    await chmod(executable, 0o644);
    assert.equal((await discoverBrowser({ browserPath: executable })).available, false);
  }
});

test('browser absence is an actionable 503 and does not invoke the capture driver', async t => {
  let called = false;
  const renderer = createPageRenderer({ baseUrl: 'http://127.0.0.1:3000',
    browserResolver: async () => ({ available: false, code: 'RENDER_BROWSER_UNAVAILABLE', message: 'Install Chrome or set WENSHU_BROWSER_PATH' }),
    driver: async () => { called = true; },
  });
  t.after(() => renderer.close());
  assert.equal((await renderer.status()).available, false);
  await assert.rejects(renderer.capture(request()), error => error.status === 503 && error.code === 'RENDER_BROWSER_UNAVAILABLE');
  assert.equal(called, false); assert.equal((await renderer.status()).active, 0);
});

test('status does not advertise availability when the fixed server origin is invalid', async t => {
  const renderer = createPageRenderer({ baseUrl: 'https://example.com', browserResolver: available });
  t.after(() => renderer.close());
  const status = await renderer.status();
  assert.equal(status.available, false); assert.equal(status.code, 'RENDER_ORIGIN_UNAVAILABLE');
  await assert.rejects(renderer.capture(request()), error => error.code === 'RENDER_ORIGIN_UNAVAILABLE');
});

test('render queue is bounded, serial, and keeps independent snapshots while callers edit', async t => {
  const running = [], released = [];
  const renderer = createPageRenderer({ baseUrl: 'http://127.0.0.1:3000', maxQueue: 1, browserResolver: available,
    driver: ({ request: captured, signal }) => new Promise((resolve, reject) => {
      running.push(captured); released.push(resolve);
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  });
  t.after(() => renderer.close());
  const firstInput = request(), first = renderer.capture(firstInput); await tick();
  const secondInput = request(), second = renderer.capture(secondInput);
  firstInput.project.name = 'changed active'; secondInput.project.name = 'changed queued';
  await assert.rejects(renderer.capture(request()), error => error.status === 429 && error.code === 'RENDER_BUSY');
  const status = await renderer.status(); assert.equal(status.active, 1); assert.equal(status.queued, 1);
  assert.equal(running.length, 1); assert.equal(running[0].project.name, '文枢渲染测试');
  released[0]({ layout: { revision: 7 }, warnings: [], png: Buffer.alloc(0) }); await first; await tick();
  assert.equal(running.length, 2); assert.equal(running[1].project.name, '文枢渲染测试');
  released[1]({ layout: { revision: 7 }, warnings: [], png: Buffer.alloc(0) }); await second;
});

test('queued cancellation never starts a browser, active cancellation awaits cleanup before the next job', async t => {
  let calls = 0, cleaned = 0;
  const renderer = createPageRenderer({ baseUrl: 'http://127.0.0.1:3000', browserResolver: available,
    driver: ({ signal }) => new Promise((resolve, reject) => {
      calls++;
      signal.addEventListener('abort', () => setImmediate(() => { cleaned++; reject(signal.reason); }), { once: true });
    }),
  });
  t.after(() => renderer.close());
  const activeAbort = new AbortController(), queuedAbort = new AbortController();
  const first = renderer.capture({ ...request(), signal: activeAbort.signal });
  const firstRejected = assert.rejects(first, error => error.code === 'RENDER_CANCELLED');
  await tick();
  const queued = renderer.capture({ ...request(), signal: queuedAbort.signal });
  const queuedRejected = assert.rejects(queued, error => error.code === 'RENDER_CANCELLED');
  queuedAbort.abort(); await queuedRejected;
  assert.equal(calls, 1); assert.equal((await renderer.status()).queued, 0);
  activeAbort.abort(); await firstRejected; await renderer.close();
  assert.equal(cleaned, 1); assert.equal((await renderer.status()).active, 0);
});

test('deadline and close abort in-flight work, reject queued work, and leave no active jobs', async () => {
  let cleaned = 0;
  const driver = ({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => { cleaned++; reject(signal.reason); }, { once: true });
  });
  const timed = createPageRenderer({ baseUrl: 'http://127.0.0.1:3000', timeoutMs: 20, browserResolver: available, driver });
  await assert.rejects(timed.capture(request()), error => error.status === 504 && error.code === 'RENDER_TIMEOUT');
  await timed.close(); assert.equal(cleaned, 1);
  const closing = createPageRenderer({ baseUrl: 'http://127.0.0.1:3000', browserResolver: available, driver });
  const first = closing.capture(request()), second = closing.capture(request());
  const rejected = [first, second].map(promise => assert.rejects(promise, error => error.code === 'RENDER_CLOSED'));
  await tick(); await closing.close(); await Promise.all(rejected); await closing.close();
  assert.equal((await closing.status()).active, 0); assert.equal((await closing.status()).queued, 0);
  await assert.rejects(closing.capture(request()), error => error.code === 'RENDER_CLOSED');
});

test('active cancellation settles only after its driver finishes cleanup and reports cleanup failures',async t=>{
 for(const fails of [false,true]){
  let release,started,settled=false;
  const ready=new Promise(resolve=>{started=resolve;});
  const controller=new AbortController(),failure=Object.assign(new Error('isolated browser cleanup failed'),{code:'RENDER_CLEANUP_FAILED'});
  const renderer=createPageRenderer({baseUrl:'http://127.0.0.1:3000',browserResolver:available,driver:async({signal})=>{
   started();await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
   await new Promise(resolve=>{release=resolve;});if(fails)throw failure;throw signal.reason;
  }});
  t.after(()=>renderer.close());
  const pending=renderer.capture({...request(),signal:controller.signal}).catch(error=>{settled=true;return error;});
  await ready;controller.abort();await tick();
  try{assert.equal(settled,false,'cancellation must not claim completion while resources remain owned by the driver');}finally{release();}
  const error=await pending;
  assert.equal(error.code,fails?'RENDER_CLEANUP_FAILED':'RENDER_CANCELLED');
  await renderer.close();assert.equal((await renderer.status()).active,0);
 }
});
