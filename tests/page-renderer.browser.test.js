import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { readFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir, networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPageRenderer, captureWithChromium, pngDimensions, RENDER_LIMITS } from '../server/page-renderer.js';
import { createApp } from '../server/app.js';
import { launchChromium } from '../server/render-cdp.js';
import { renderFixture } from './helpers/render-fixture.js';
import { pngPixels } from './helpers/png-pixels.js';

// Optional real-browser acceptance suite; no browser is downloaded by the app or tests.
// WENSHU_TEST_BROWSER_PATH=/absolute/path/to/chromium node --test tests/page-renderer.browser.test.js
const executable = process.env.WENSHU_TEST_BROWSER_PATH;
const live = (name, fn) => test(name, { skip: !executable, timeout: 60000 }, fn);
const publicRoot = fileURLToPath(new URL('../public/', import.meta.url));
const asset = `a_${'a'.repeat(32)}`, token = 's'.repeat(43);

live('the HTTPS app can render a page through its isolated Chromium screenshot API', async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'luojian-render-https-'));
  let app;
  t.after(async () => {
    try { await app?.close(); }
    finally { await rm(dataDir, { recursive: true, force: true }); }
  });
  app = await createApp({ dataDir, tls: {}, renderOptions: { browserPath: executable } });
  const ca = await readFile(app.caPath);
  const post = async (route, value, token) => {
    const body = JSON.stringify(value);
    return new Promise((resolve, reject) => {
      https.request(`https://127.0.0.1:${app.port}${route}`, {
        ca, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body),
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      }, async response => {
        try { resolve({ code: response.statusCode, result: JSON.parse(Buffer.concat(await response.toArray())) }); }
        catch (error) { reject(error); }
      }).on('error', reject).end(body);
    });
  };
  const project = renderFixture();
  const created = await post('/api/projects', {
    name: project.name, pages: project.pages, documents: project.documents, accessMode: 'open', nickname: 'HTTPS fixture',
  });
  assert.equal(created.code, 201, JSON.stringify(created.result));
  const screenshot = await post(`/api/v1/projects/${created.result.project.id}/render/screenshot`,
    { target: { kind: 'page', id: 'notes' } }, created.result.token);
  assert.equal(screenshot.code, 200, JSON.stringify(screenshot.result));
  assert.equal(screenshot.result.layout.ready, true);
  assert.ok(pngDimensions(Buffer.from(screenshot.result.image.data, 'base64')).width > 500);
});

async function harness(t, { host = '127.0.0.1', media: mediaOverride, missingStyles = false } = {}) {
  const requests = [], foreignRequests = [];
  const media = mediaOverride ?? await readFile(path.join(publicRoot, 'assets/knowledge-overview.png'));
  const foreign = http.createServer((req, res) => { foreignRequests.push(req.url); res.end('must not be requested'); });
  await new Promise(resolve => foreign.listen(0, '127.0.0.1', resolve));
  const server = http.createServer(async (req, res) => {
    requests.push({ url: req.url, cookie: req.headers.cookie });
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (missingStyles && pathname === '/wiki.css') { res.writeHead(404); res.end(); return; }
    if (pathname === `/api/projects/render_fixture/assets/${asset}`) {
      if (req.headers.cookie !== `lw_media_render_fixture=${token}`) { res.writeHead(401); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': media.length }); res.end(media); return;
    }
    if (pathname === '/assets/redirect.png') { res.writeHead(302, { Location: '/api/forbidden' }); res.end(); return; }
    try {
      const file = path.resolve(publicRoot, `.${pathname}`);
      if (!file.startsWith(publicRoot) || pathname.startsWith('/api/')) throw new Error('forbidden');
      const data = await readFile(file);
      const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml' }[path.extname(file)] ?? 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime, 'Content-Length': data.length }); res.end(data);
    } catch { res.writeHead(404); res.end(); }
  });
  let renderer;
  t.after(async () => {
    await renderer?.close();
    await Promise.all([server, foreign].filter(s=>s.listening).map(server => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); })));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, host, resolve); });
  const baseUrl = `http://${host.includes(':') ? `[${host}]` : host}:${server.address().port}`;
  renderer = createPageRenderer({ baseUrl, browserPath: executable, noSandbox: process.env.WENSHU_RENDER_NO_SANDBOX === '1' });
  return { renderer, requests, foreignRequests, baseUrl, foreignUrl: `http://127.0.0.1:${foreign.address().port}` };
}

live('actual Chromium returns reader pixels, Mermaid, and matching block rectangles from a frozen revision', async t => {
  const h = await harness(t), project = renderFixture();
  const pending = h.renderer.capture({ project, target: { kind: 'page', id: 'notes' } });
  project.pages[0].title = 'Later mutation must not enter the first snapshot';
  const first = await pending;
  assert.equal(first.layout.revision, 7);
  assert.equal(first.layout.coordinateSystem, 'document-css-pixels');
  assert.equal(first.layout.fonts, 'ready');
  assert.equal(first.layout.ready, true);
  assert.deepEqual(first.warnings, []);
  assert.ok(first.png.length > 10000);
  assert.deepEqual(pngDimensions(first.png), { width: first.layout.screenshot.width, height: first.layout.screenshot.height });
  const body = first.layout.elements.find(element => element.blockId === 'body');
  const diagram = first.layout.elements.find(element => element.blockId === 'diagram');
  assert.ok(body.rect.width > 0 && body.rect.height > 0);
  assert.ok(Math.abs(body.rect.y - diagram.rect.y) < 2);
  assert.ok(diagram.rect.x >= body.rect.x + body.rect.width);
  assert.ok(first.layout.elements.some(element => element.text.includes('项目资料布局')));
  assert.ok(first.layout.elements.every(element => !element.text.includes('Later mutation')));
  assert.ok(h.requests.some(request => request.url.includes('/vendor/mermaid/chunks/')));
  assert.ok(h.requests.every(request => !request.cookie), 'the project token is not sent to static modules');

  project.revision = 8;
  project.pages[0].blocks[0].span = 12; project.pages[0].blocks[1].span = 12;
  const second = await h.renderer.capture({ project, target: { kind: 'page', id: 'notes' } });
  const moved = second.layout.elements.find(element => element.blockId === 'body');
  assert.equal(second.layout.revision, 8); assert.ok(moved.rect.width > body.rect.width * 1.8);
  assert.equal(first.png.equals(second.png), false);
  assert.equal((await h.renderer.status()).active, 0);
});

live('actual browser reads only authorized project media and never follows external or API redirects', async t => {
  const h = await harness(t), project = renderFixture();
  project.pages[0].blocks = [
    { id: 'own', type: 'image', span: 6, url: `/api/projects/${project.id}/assets/${asset}` },
    { id: 'foreign', type: 'image', span: 6, url: `/api/projects/foreign/assets/${asset}` },
    { id: 'external', type: 'image', span: 6, url: `${h.foreignUrl}/probe.png` },
    { id: 'redirect', type: 'image', span: 6, url: '/assets/redirect.png' },
    { id: 'literal', type: 'markdown', span: 12, content: '<script>fetch("/api/forbidden")</script>\n\nLiteral ${globalThis.secret} `code`.' },
  ];
  const captured = await h.renderer.capture({ project, target: { kind: 'page', id: 'notes' }, sessionToken: token });
  assert.equal(captured.layout.assets.find(asset => asset.blockId === 'own').status, 'ready');
  for (const id of ['foreign', 'external', 'redirect']) assert.notEqual(captured.layout.assets.find(asset => asset.blockId === id).status, 'ready');
  assert.ok(captured.warnings.some(warning => warning.code === 'ASSET_BLOCKED'));
  assert.ok(captured.warnings.some(warning => warning.code === 'RESOURCE_BLOCKED'));
  assert.equal(h.foreignRequests.length, 0);
  assert.equal(h.requests.filter(request => request.url === '/api/forbidden' || request.url.startsWith('/api/projects/foreign')).length, 0);
  assert.ok(h.requests.filter(request => request.cookie).every(request => request.url === `/api/projects/${project.id}/assets/${asset}`));
});

live('an offline smart-table snapshot shows authors, addresses, formulas, tenure, duplicate markers and reminders', async t => {
  const h = await harness(t), project = renderFixture();
  const author = { id: 'source_a', name: '创建同事', avatarUrl: `${h.foreignUrl}/portrait.png` };
  project.pages[0].blocks = [{ id: 'authors', type: 'smartTable', span: 12, smartTable: {
    version: 1, activeTableId: 'table', tables: [{ id: 'table', title: '人员留痕',
      fields: [{ id: 'created', title: '创建人', type: 'createdBy' }, { id: 'modified', title: '最后修改人', type: 'updatedBy' },
        { id: 'site', title: '地址', type: 'address' }, { id: 'score', title: '金额', type: 'number' },
        { id: 'total', title: '条件合计', type: 'formula', formula: '=SUMIFS([#score],[#score],">0")*2' },
        { id: 'start', title: '入职日期', type: 'date' }, { id: 'tenure', title: '工龄', type: 'tenure', tenureSettings: { dateFieldId: 'start' } },
        { id: 'deadline', title: '到期日', type: 'date' }, { id: 'owner', title: '负责人', type: 'contact' },
        { id: 'reminder', title: '到期提醒', type: 'automation', automationSettings: {
          trigger: 'dueDate', triggerFieldId: 'deadline', contactFieldId: 'owner', executeTime: 32400,
        } }],
      records: [{ id: 'row', values: { site: { districts: ['示例省', '示例市', '示例区'], detail: '测试楼' }, score: 21,
        start: '2019-02-12', deadline: '2000-01-01', owner: [{ id: 'test_owner', name: '测试联系人' }] }, createdBy: author, updatedBy: '原有姓名' }],
      views: [{ id: 'grid', title: '表格', type: 'grid', options: {
        fieldGroups: [{ id: 'accounting', title: '财务汇总', fieldIds: ['score', 'total'] }],
      } }],
    }],
  } }];
  project.pages[0].blocks.push({ id: 'duplicates', type: 'smartTable', span: 12, smartTable: {
    version: 1, activeTableId: 'duplicates', tables: [{ id: 'duplicates', title: '重复检测',
      fields: [{ id: 'name', title: '名称', type: 'text' },
        { id: 'mark', title: '标记', type: 'duplicateMark', duplicateMarkSettings: { sourceFieldId: 'name', mode: 'all' } }],
      records: [{ id: 'first', values: { name: '同名记录' } }, { id: 'second', values: { name: '同名记录' } },
        { id: 'distinct', values: { name: '独有记录' } }],
      views: [{ id: 'grid', title: '表格', type: 'grid' }],
    }],
  } });
  const captured = await h.renderer.capture({ project, target: { kind: 'page', id: 'notes' } });
  const block = captured.layout.elements.find(element => element.blockId === 'authors');
  assert.match(block.text, /创建同事.*原有姓名/s);
  assert.match(block.text, /示例省示例市示例区 测试楼/);
  assert.match(block.text, /财务汇总.*金额.*条件合计/s);
  assert.match(block.text, /条件合计.*42/s);
  assert.match(block.text, /工龄.*\d+年\d+个月/s);
  assert.match(block.text, /到期提醒.*已过期/s);
  const duplicates = captured.layout.elements.find(element => element.blockId === 'duplicates');
  assert.equal(duplicates.textTruncated, false);
  assert.equal((duplicates.text.match(/!\s*重复/g) ?? []).length, 2, duplicates.text);
  assert.deepEqual(captured.layout.assets.filter(asset => asset.blockId === block.blockId), []);
  assert.deepEqual(captured.warnings, []);
  assert.equal(h.foreignRequests.length, 0);
  assert.equal(h.requests.some(request => request.url.startsWith('/vendor/address-regions/')), false);
});

live('an offline smart-table snapshot calculates running totals while keeping the view record order', async t => {
  const h = await harness(t), project = renderFixture();
  project.pages[0].blocks = [{ id: 'balance', type: 'smartTable', span: 12, smartTable: {
    version: 1, activeTableId: 't', tables: [{ id: 't', title: '到货', fields: [
      { id: 'title', title: '事项', type: 'text' }, { id: 'stamp', title: '日期', type: 'date' },
      { id: 'quantity', title: '数量', type: 'number' }, { id: 'sum', title: '累计', type: 'accumulation',
        accumulationSettings: { valueFieldId: 'quantity', indexFieldId: 'stamp' } },
    ], records: [
      { id: 'later', values: { title: '第二批', stamp: '2026-01-03', quantity: 200 } },
      { id: 'earlier', values: { title: '第一批', stamp: '2026-01-01', quantity: 50 } },
    ], views: [{ id: 'grid', title: '到货', type: 'grid' }] }],
  } }];
  const result = await h.renderer.capture({ project, target: { kind: 'page', id: 'notes' } });
  const balance = result.layout.elements.find(element => element.blockId === 'balance');
  assert.equal(balance.textTruncated, false);
  assert.match(balance.text, /第二批2026[-/]01[-/]03200250\.00\s*2第一批2026[-/]01[-/]015050\.00/);
  assert.deepEqual(result.warnings, []);
});

live('an offline smart-table snapshot resolves project-scoped external relation labels', async t => {
  const h = await harness(t), project = renderFixture();
  const smartTable = (fields, values) => ({ version: 1, activeTableId: 'same_table', tables: [{
    id: 'same_table', title: '数据表', fields: [{ id: 'title', title: '标题', type: 'text' }, ...fields],
    records: [{ id: 'same_row', values }], views: [{ id: 'grid', title: '总表', type: 'grid' }],
  }] });
  project.resources = [{ id: 'external_notes', name: '来源资料', type: 'smartTable',
    smartTable: smartTable([], { title: '外部来源标签' }),
  }];
  project.pages[0].blocks = [{ id: 'linked', type: 'smartTable', span: 12, smartTable: smartTable([
    { id: 'related', title: '跨文件', type: 'recordLink', recordLinkSettings: { sourceResourceId: 'external_notes', tableId: 'same_table', multiple: true } },
  ], { title: '本表标签', related: ['same_row'] }) }];
  const result = await h.renderer.capture({ project, target: { kind: 'page', id: 'notes' } });
  const linked = result.layout.elements.find(element => element.blockId === 'linked');
  assert.match(linked.text, /\n\s*1本表标签外部来源标签\s*\n/);
  assert.doesNotMatch(linked.text, /"title":"外部来源标签"|关联记录不可用/);
  assert.deepEqual(result.warnings, []);
});

live('an offline smart-table snapshot displays each ID card extraction without showing an input', async t => {
  const h = await harness(t), project = renderFixture();
  const derived = [ ['province', '省份'], ['birthDate', '出生日期'], ['age', '年龄'], ['sex', '性别'] ];
  project.pages[0].blocks = [{ id: 'person', type: 'smartTable', span: 12, smartTable: {
    version: 1, activeTableId: 'staff', tables: [{ id: 'staff', title: '员工资料', fields: [
      { id: 'title', title: '姓名', type: 'text' }, { id: 'card', title: '身份证号', type: 'idCard' },
      ...derived.map(([part, title]) => ({ id: part, title, type: 'idCardExtract', idCardExtractSettings: { sourceFieldId: 'card', part } })),
    ], records: [
      // Province-level code, so this synthetic number cannot identify an actual person.
      { id: 'staff_one', values: { title: '示例成员', card: '11000020000229018X' } },
      { id: 'staff_two', values: { title: '缺少证件' } },
    ], views: [{ id: 'grid', title: '信息', type: 'grid', options: { hiddenFieldIds: ['card'] } }] }],
  } }];
  const result = await h.renderer.capture({ project, target: { kind: 'page', id: 'notes' } });
  const staff = result.layout.elements.find(element => element.blockId === 'person');
  assert.equal(staff.textTruncated, false);
  assert.match(staff.text, /示例成员北京2000-02-29\d+岁女性\s*2缺少证件/);
  assert.deepEqual(result.warnings, []);
});

live('an offline smart-table snapshot displays saved choices from a legacy generated column', async t => {
  const h = await harness(t), project = renderFixture();
  project.pages[0].blocks = [{ id: 'ai_results', type: 'smartTable', span: 12, smartTable: {
    version: 1, activeTableId: 't', tables: [{ id: 't', title: '测试', fields: [
      { id: 'title', title: '主题', type: 'text' }, { id: 'answer', title: 'AI 结果', type: 'aiGenerated',
        aiGeneratedSettings: { outputType: 'multiSelect', prompt: [{ type: 'field', fieldId: 'title' }] } },
    ], records: [{ id: 'item', values: { title: '合成说明', answer: ['学习', '资料整理'] } }], views: [{ id: 'grid', title: '信息', type: 'grid' }] }],
  } }];
  const result = await h.renderer.capture({ project, target: { kind: 'page', id: 'notes' } });
  const block = result.layout.elements.find(element => element.blockId === 'ai_results');
  assert.match(block.text, /合成说明学习资料整理/);
  assert.equal(block.text.includes('AI更新'), false);
  assert.equal(h.requests.some(request => request.url.includes('smart-ai')), false);
  assert.deepEqual(result.warnings, []);
});

live('actual DPR 2 full-page PNG obeys the pixel budget and reports clipped content', async t => {
  const h = await harness(t), project = renderFixture();
  project.pages[0].blocks = [{ id: 'long', type: 'markdown', span: 12,
    content: Array.from({ length: 450 }, (_, index) => `第 ${index + 1} 段：完整页面布局记录保留在 DOM 测量中。`).join('\n\n') }];
  const captured = await h.renderer.capture({ project, target: { kind: 'page', id: 'notes' }, viewport: { width: 640, height: 480, deviceScaleFactor: 2 } });
  const pixels = pngDimensions(captured.png);
  assert.equal(captured.layout.viewport.width, 640);
  assert.equal(captured.layout.screenshot.clipped, true);
  assert.ok(captured.layout.document.height > captured.layout.screenshot.clip.height);
  assert.ok(captured.warnings.some(warning => warning.code === 'SCREENSHOT_CLIPPED'));
  assert.equal(pixels.width, captured.layout.screenshot.clip.width * 2);
  assert.equal(pixels.height, captured.layout.screenshot.clip.height * 2);
  assert.ok(pixels.width * pixels.height <= RENDER_LIMITS.maxPixels);
});

live('an actual browser timeout closes the process and removes its temporary profile', async t => {
  const h = await harness(t), tempRoot = await mkdtemp(path.join(tmpdir(), 'wenshu-real-cleanup-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));
  const renderer = createPageRenderer({ baseUrl: h.baseUrl, browserPath: executable, timeoutMs: 100,
    noSandbox: process.env.WENSHU_RENDER_NO_SANDBOX === '1',
    driver: options => captureWithChromium({ ...options, launch: options => launchChromium({ ...options, tempRoot }) }),
  });
  t.after(() => renderer.close());
  await assert.rejects(renderer.capture({ project: renderFixture(), target: { kind: 'home' } }), error => error.code === 'RENDER_TIMEOUT');
  await renderer.close();
  assert.deepEqual(await readdir(tempRoot), []);
  assert.equal((await renderer.status()).active, 0);
});

live('actual rendering supports a server bound only to an assigned numeric LAN address', async t => {
  let interfaces;
  try { interfaces = networkInterfaces(); } catch { t.skip('OS interface enumeration is unavailable'); return; }
  // A VPN may list its virtual adapter before the machine's LAN interface.
  const candidates=Object.values(interfaces).flat().filter(item=>item?.family==='IPv4'&&!item.internal);
  const address=(candidates.find(item=>/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(item.address))??candidates[0])?.address;
  if (!address) { t.skip('No IPv4 LAN interface is available'); return; }
  const h = await harness(t, { host: address });
  assert.equal((await h.renderer.status()).available, true);
  const captured = await h.renderer.capture({ project: renderFixture(), target: { kind: 'document', id: 'flow' } });
  assert.deepEqual(captured.warnings, []);
  assert.ok(captured.png.length > 10000);
});

live('actual rendering derives the resolver allowance from an alternate fixed loopback bind', async t => {
  // macOS may expose only 127.0.0.1 and ::1 on its loopback interface.
  const h = await harness(t, { host: '127.0.0.2' }).catch(error => {
    if (error.code !== 'EADDRNOTAVAIL') throw error;
    return harness(t, { host: '::1' });
  });
  const captured = await h.renderer.capture({ project: renderFixture(), target: { kind: 'document', id: 'flow' } });
  assert.deepEqual(captured.warnings, []);
  assert.ok(captured.png.length > 10000);
});

live('a missing reader stylesheet is a resource error rather than a successful unstyled screenshot', async t => {
  const h = await harness(t, { missingStyles: true });
  await assert.rejects(h.renderer.capture({ project: renderFixture(), target: { kind: 'page', id: 'notes' } }),
    error => error.status === 502 && error.code === 'RENDER_RESOURCE_FAILED');
});

live('full-page raster edges agree with measured reader rectangles even when scrollbars disappear during capture', async t => {
  // A four-by-one solid red image gives an unambiguous pixel landmark, with no
  // object-fit letterboxing, while still using the real reader's image block.
  const red = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAABCAIAAAB2XpiaAAAADUlEQVR4nGP4z8AARwAd7wP95hFmHQAAAABJRU5ErkJggg==', 'base64');
  const h = await harness(t, { media: red }), project = renderFixture();
  project.pages[0].blocks = [
    { id: 'landmark', type: 'image', span: 12, url: `/api/projects/${project.id}/assets/${asset}` },
    { id: 'long', type: 'markdown', span: 12, content: Array.from({ length: 50 }, (_, index) => `Paragraph ${index + 1}: keep the reader taller than the viewport.`).join('\n\n') },
  ];
  for (const deviceScaleFactor of [1, 2]) {
    const captured = await h.renderer.capture({ project, target: { kind: 'page', id: 'notes' },
      viewport: { width: 1440, height: 1000, deviceScaleFactor }, fullPage: true, sessionToken: token });
    assert.ok(captured.layout.document.height > 1000);
    const rect = captured.layout.assets.find(asset => asset.blockId === 'landmark').rect;
    const pixels = pngPixels(captured.png), row = Math.floor((rect.y + rect.height / 2) * deviceScaleFactor);
    const xs = [];
    for (let x = 0; x < pixels.width; x++) {
      const [r, g, b] = pixels.at(x, row);
      if (r > 240 && g < 15 && b < 15) xs.push(x);
    }
    assert.ok(xs.length > 100, 'the actual image must appear in the screenshot');
    const expectedLeft = rect.x * deviceScaleFactor, expectedRight = (rect.x + rect.width) * deviceScaleFactor - 1;
    assert.ok(Math.abs(xs[0] - expectedLeft) <= 1, `DPR ${deviceScaleFactor}: pixel left ${xs[0]} differs from DOM left ${expectedLeft}`);
    assert.ok(Math.abs(xs.at(-1) - expectedRight) <= 1, `DPR ${deviceScaleFactor}: pixel right ${xs.at(-1)} differs from DOM right ${expectedRight}`);
  }
});
