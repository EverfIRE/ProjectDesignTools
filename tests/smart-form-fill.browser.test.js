import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import test from 'node:test';
import { connectCDP, launchChromium } from '../server/render-cdp.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
const target = '/api/smart-forms/p_sample/sf_sample';
const firstRevision = '1'.repeat(64);
const nextRevision = '2'.repeat(64);
const text = '合成输入';
const formQuestions = [
  { id: 'topic', title: '事项', description: '待处理的事项', type: 'text', required: true },
  { id: 'notes', title: '详细说明', type: 'longText', required: false },
  { id: '1-number', title: '数量', type: 'number', required: false },
  { id: 'email', title: '邮箱', type: 'email', required: false },
  { id: 'day', title: '日期', type: 'date', required: false },
  { id: 'arrival', title: '到达', type: 'date', showTime: true, required: false },
  { id: 'time', title: '时间', type: 'time', required: false },
  { id: 'flag', title: '是否紧急', type: 'checkbox', required: true },
  { id: 'assignee', title: '负责小组', type: 'select', required: true, options: ['A组', 'B组'] },
  { id: 'labels', title: '标签', type: 'multiSelect', required: true, options: ['红', '绿'] },
];

async function setup(t, respond) {
  const assets = new Map([['/smart-form.html', 'text/html'], ['/smart-form-fill.css', 'text/css'], ['/theme.css', 'text/css'],
    ['/smart-document-record-link-picker.css', 'text/css'], ['/smart-document-record-link-list-settings.css', 'text/css'],
    ['/smart-document-barcode.css', 'text/css'],
    ['/smart-document-date-picker.css', 'text/css'], ['/smart-document-time-picker.css', 'text/css'],
    ['/smart-document-rating.css', 'text/css'], ['/smart-document-signature.css', 'text/css'], ['/favicon.svg', 'image/svg+xml']]);
  const requests = [];
  const server = http.createServer(async (req, res) => {
    try {
      requests.push({ method: req.method, url: req.url, authorization: req.headers.authorization, cache: req.headers['cache-control'] });
      const type = assets.get(req.url) ?? (/^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.js$/iu.test(req.url) ? 'text/javascript' : '');
      if (type) {
        const content = await readFile(new URL(`../public${req.url}`, import.meta.url));
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(content);
        return;
      }
      await respond(req, res);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await new Promise(resolve => server.close(resolve)); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, options) => cdp.send(method, options, sessionId);
  const run = async (expression, userGesture = false) => {
    const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture });
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
    return response.result.value;
  };
  async function waitFor(expression) {
    for (let retry = 0; retry < 120; retry++) {
      if (await run(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(`Timed out waiting for ${expression}`);
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 720, deviceScaleFactor: 1, mobile: false });
  const open = route => send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/smart-form.html${route}` });
  return { run, waitFor, open, requests };
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(data));
}


test('published date and time questions use field pickers, range feedback and exact submitted values', {
  skip: !executable, timeout: 60000,
}, async t => {
  const submissions = [];
  const { run, waitFor, open } = await setup(t, async (req, res) => {
    if (req.url === target && req.method === 'GET') {
      json(res, 200, { title:'日期登记', schemaRevision:firstRevision, questions:[
        { id:'day', title:'检查日期', type:'date', required:true, showTime:false, markRestDays:true },
        { id:'arrival', title:'到场时间', type:'date', required:true, showTime:true,
          dateRange:{ kind:'between', min:'2026-11-24T16:00:00', max:'2026-11-24T17:00:00' } },
        { id:'clock', title:'下班时刻', type:'time', required:true, timeFormat:'hh:mm:ss AM/PM',
          timeRange:{ kind:'onOrAfter', value:'17:00:00' } },
      ] });
    } else if (req.url === `${target}/submissions`) {
      let body = '';
      for await (const part of req) body += part;
      submissions.push(JSON.parse(body));
      json(res, 201, { submitted:true });
    } else json(res, 404, {});
  });
  await open('#p_sample/sf_sample');
  await waitFor("!document.querySelector('form').hidden");
  await run(`(() => {
    window.input = name => document.querySelector('input[name=' + name + ']');
    window.fill = (name, value) => { input(name).value = value; input(name).dispatchEvent(new Event('input', {bubbles:true})); };
    window.picker = (name, type) => input(name).parentElement.querySelector('[data-' + type + '-picker-open]').click();
    window.click = query => document.querySelector(query).click();
    fill('day','2026-11-24');
    fill('arrival','2026-11-25T16:08:43');
    fill('clock','10:37:49');
  })()`);
  assert.deepEqual(await run(`[input('arrival').validity.customError,input('clock').validity.customError]`), [true,true]);
  await run(`document.querySelector('form').requestSubmit()`);
  assert.equal(submissions.length, 0);
  await run(`picker('day','date')`);
  assert.deepEqual(await run(`(() => {
    const panel = document.querySelector('[data-date-picker]');
    const rect = panel.getBoundingClientRect();
    return [Boolean(panel.querySelector('[data-rest-day=weekend]')), Boolean(panel.querySelector('[data-date-clock]')),
      rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight];
  })()`), [true,false,true]);
  await run(`click('[data-date-picker-cancel]'); picker('arrival','date');`);
  assert.equal(await run(`document.querySelector('[data-date-clock]').textContent`), '16:08');
  await run(`click('[data-date-day="2026-11-24"]'); click('[data-date-picker-apply]');`);
  assert.equal(await run(`input('arrival').validity.valid`), true);

  await run(`picker('clock','time'); click('[data-time-picker-part=hour] [data-time-picker-option="5"]');
    click('[data-time-picker-part=period] [data-time-picker-option="1"]'); click('[data-time-picker-confirm]');`);
  assert.equal(await run(`input('clock').value`), '18:37:49');
  assert.equal(await run(`input('clock').validity.valid`), true);
  await run(`document.querySelector('form').requestSubmit()`);
  await waitFor(`document.querySelector('form').hidden`);
  assert.equal(submissions.length, 1);
  assert.deepEqual(submissions[0].values, { day:'2026-11-24', arrival:'2026-11-24T16:08:43', clock:'18:37:49' });
});

test('a published rating distinguishes zero from blank and preserves an answer when the maximum is lowered', {
  skip: !executable, timeout: 60000,
}, async t => {
  const submissions = [];
  let first = true;
  const { run, waitFor, open } = await setup(t, async (req, res) => {
    if (req.url === target && req.method === 'GET') {
      json(res, 200, { title:'问卷', schemaRevision:first ? firstRevision : nextRevision,
        questions:[{ id:'score', title:'服务评分', type:'rating', required:true, ratingMaximum:first ? 4 : 2 }] });
    } else if (req.url === `${target}/submissions`) {
      let body = '';
      for await (const chunk of req) body += chunk;
      submissions.push(JSON.parse(body));
      if (first) {
        first = false;
        json(res, 409, { code:'FORM_SCHEMA_CHANGED', message:'表单题目已更新' });
      } else json(res, 200, { submitted:true });
    } else res.writeHead(404).end();
  });
  await open('#p_sample/sf_sample');
  await waitFor(`document.querySelectorAll('[data-rating-star]').length === 4`);
  const submit = () => run(`document.querySelector('form').requestSubmit()`);
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const read = () => run(`document.querySelector('[data-rating-value]').value`);
  await submit();
  assert.match(await run(`document.querySelector('[data-form-status]').textContent`), /服务评分/u);
  assert.equal(submissions.length, 0);
  await run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key:'End', bubbles:true, cancelable:true }))`);
  assert.equal(await read(), '4');
  await click('[data-rating-star="4"]');
  assert.equal(await read(), '0');
  await click('[data-form-rating-clear]');
  assert.equal(await read(), '');
  await click('[data-rating-star="4"]');
  await submit();
  await waitFor(`!document.querySelector('[data-form-refresh]').hidden`);
  await click('[data-form-refresh]');
  await waitFor(`document.querySelectorAll('[data-rating-star]').length === 2`);
  assert.equal(await read(), '');
  assert.match(await run(`document.querySelector('[data-form-old-answers] dl').textContent`), /服务评分.*4 星/u);
  await click('[data-rating-star="2"]');
  await click('[data-rating-star="2"]');
  await submit();
  await waitFor(`document.querySelector('h1').textContent === '提交成功'`);
  assert.deepEqual(submissions.map(({ schemaRevision, values }) => [schemaRevision, values]),
    [[firstRevision, { score:4 }], [nextRevision, { score:0 }]]);
});

test('published attachment questions enforce the workbook upload limit before submit', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, waitFor, open, requests } = await setup(t, async (req, res) => {
    if (req.url !== target || req.method !== 'GET') return res.writeHead(404).end();
    json(res, 200, { title:'附件登记', schemaRevision:firstRevision,
      questions:[{ id:'files', title:'采购资料', type:'attachment', required:true, cameraOnly:false }] });
  });
  await open('#p_sample/sf_sample/sft_sample');
  await waitFor('document.querySelector("[data-form-attachment=files] input[type=file]")');
  await run(`
    window.chooseWorkbook = size => {
      const input = document.querySelector('[data-form-attachment=files] input[type=file]');
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(size)], '采购资料.xlsx',
        { type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      input.files = data.files;
      input.dispatchEvent(new Event('change', { bubbles:true }));
    };
    chooseWorkbook(12_000_001);
  `);
  assert.match(await run('document.querySelector("[data-form-attachment=files] [role=status]").textContent'), /不能超过 12 MB/u);
  assert.equal(await run('document.querySelectorAll("[data-form-attachment=files] li").length'), 0);
  await run('chooseWorkbook(12_000_000)');
  assert.equal(await run('document.querySelector("[data-form-attachment=files] [role=status]").hidden'), true);
  assert.match(await run('document.querySelector("[data-form-attachment=files] li").textContent'), /采购资料\.xlsx/u);
  assert.ok(requests.every(request => request.method === 'GET'));
});

test('published form outputs require complete answers and keep the latest result separate from submission', {
  skip: !executable, timeout: 60000,
}, async t => {
  const previews = [], submissions = [];
  const old = Promise.withResolvers();
  t.after(() => old.resolve());
  const { run, waitFor, open, requests } = await setup(t, async (req, res) => {
    if (req.url === target && req.method === 'GET') {
      const questions = ['code', 'bin', 'notes'].map(id => ({ id, title: id, type: 'text', required: true }));
      const outputs = [{ id: 'match', title: '匹配货位', type: 'recordLink', inputIds: ['code', 'bin'] }];
      json(res, 200, { title: '查询货位', questions, outputs, schemaRevision: firstRevision });
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk.toString();
    const input = JSON.parse(body);
    if (req.url === `${target}/preview`) {
      previews.push(input);
      if (input.values.code === 'old') await old.promise;
      if (input.values.code === 'error') json(res, 503, { message: '暂时不可用' });
      else json(res, 200, { outputs: { match: [input.values.code === 'old' ? '旧结果' : '<img src="/untrusted">'] } });
    } else if (req.url === `${target}/submissions`) {
      submissions.push(input);
      json(res, 200, { submitted: true });
    } else res.writeHead(404).end();
  });
  await open('#p_sample/sf_sample/sft_sample');
  await waitFor('document.querySelector(\'[name="code"]\')');
  await run(`
    window.fill = (name, value) => {
      const input = document.querySelector('[name="' + name + '"]');
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles:true }));
    };
    window.fillOutput = () => document.querySelector('output[data-form-output="match"]');
    fill('code', 'old'); fill('notes', '只提交，不用于查询');
  `);
  assert.match(await run('fillOutput()?.textContent ?? ""'), /等待填写/u);
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(previews.length, 0);

  await run(`fill('bin', 'A01');`);
  await waitFor(`fillOutput().dataset.state === 'loading'`);
  for (let tries = 0; !previews.length && tries < 60; tries++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(previews.length, 1);
  await run(`fill('code', 'new');`);
  await waitFor(`fillOutput().textContent.includes('untrusted')`);
  old.resolve();
  await run(`fill('notes', '只提交这个新值');`);
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(await run(`fillOutput().textContent`), '<img src="/untrusted">');
  assert.equal(await run(`!!document.querySelector('img[src="/untrusted"]')`), false);
  assert.equal(await run(`document.documentElement.scrollWidth <= innerWidth`), true);
  assert.equal(await run(`document.querySelector('[name="code"]').value`), 'new');
  assert.deepEqual(previews.map(input => [input.schemaRevision, input.values]), [
    [firstRevision, { code: 'old', bin: 'A01' }], [firstRevision, { code: 'new', bin: 'A01' }],
  ]);
  assert.equal(requests.filter(item => item.url === `${target}/preview`).every(item => item.authorization === 'Bearer sft_sample'), true);

  await run(`fill('code', 'error');`);
  await waitFor(`fillOutput().dataset.state === 'error'`);
  assert.equal(await run(`document.querySelector('[data-form-submit]').disabled`), false);
  await run(`fill('code', '');`);
  assert.match(await run(`fillOutput().textContent`), /等待填写/u);
  await run(`fill('code', 'new'); document.querySelector('form').requestSubmit();`);
  await waitFor(`document.querySelector('h1').textContent === '提交成功'`);
  assert.deepEqual(submissions[0].values, { code: 'new', bin: 'A01', notes: '只提交这个新值' });
});

test('published forms retain answers through name-safe schema refresh and retry the same submission', {
  skip: !executable, timeout: 60000,
}, async t => {
  let revision = firstRevision;
  const posts = [];
  const { run, waitFor, open, requests } = await setup(t, async (req, res) => {
    if (req.url === target && req.method === 'GET') {
      const questions = revision === firstRevision ? formQuestions : formQuestions.filter(item => item.id !== 'notes');
      json(res, 200, { title: '<img src="/untrusted">', description: '示例表单', questions, schemaRevision: revision });
    } else if (req.url === `${target}/submissions` && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk.toString();
      posts.push(JSON.parse(body));
      if (posts.length === 1) {
        revision = nextRevision;
        json(res, 409, { error: '表单已更新', message: '表单已更新', code: 'FORM_SCHEMA_CHANGED' });
      } else if (posts.length === 2) json(res, 503, { error: { message: '暂未收到提交结果' } });
      else json(res, 200, { submitted: true });
    } else res.writeHead(404).end();
  });
  await open('#p_sample/sf_sample/sft_sample');
  await waitFor(`!!document.querySelector('[name="topic"]')`);
  assert.equal(await run(`document.querySelector('h1').textContent`), '<img src="/untrusted">');
  assert.equal(await run(`!!document.querySelector('img[src="/untrusted"]')`), false);
  assert.equal(await run('document.documentElement.scrollWidth <= innerWidth'), true);
  await run(`
    window.q = selector => document.querySelector(selector);
    window.fill = (name, value) => { const node = q('[name="' + name + '"]'); node.value = value; node.dispatchEvent(new Event('input',{bubbles:true})); };
    fill('topic', ${JSON.stringify(text)}); fill('notes', '需要保留'); fill('1-number', '0'); fill('email', 'a@example.com');
    fill('day', '2026-11-26'); fill('arrival', '2026-11-26T09:20:01'); fill('time', '09:20:01');
    q('[name="flag"][value="false"]').click(); fill('assignee','A组');
    q('form').requestSubmit();
  `);
  assert.equal(posts.length, 0, 'required multichoice needs at least one answer');
  await run(`q('[name="labels"][value="绿"]').click(); q('form').requestSubmit();`);
  await waitFor(`q('[data-form-refresh]') && !q('[data-form-refresh]').hidden`);
  assert.equal(await run(`q('[name="notes"]').value`), '需要保留');
  assert.match(posts[0].requestId, /^formreq_[a-f0-9]{32}$/);
  assert.deepEqual(posts[0].values, { topic: text, notes: '需要保留', '1-number': 0, email: 'a@example.com', day: '2026-11-26',
    arrival: '2026-11-26T09:20:01', time: '09:20:01', flag: false, assignee: 'A组', labels: ['绿'] });
  assert.equal(posts[0].schemaRevision, firstRevision);

  await run(`q('[data-form-refresh]').click()`);
  await waitFor(`!q('[name="notes"]') && !q('[data-form-submit]').disabled`);
  assert.equal(await run(`q('[name="topic"]').value`), text);
  assert.match(await run(`q('[data-form-old-answers]').textContent`), /详细说明.*需要保留/s);
  assert.equal(posts.length, 1, 'refresh does not submit carried answers');
  await run(`q('form').requestSubmit(); q('form').requestSubmit()`);
  await waitFor(`q('[data-form-submit]').textContent === '重试提交' && !q('[data-form-submit]').disabled`);
  assert.equal(posts.length, 2);
  assert.equal(posts[1].schemaRevision, nextRevision);
  assert.notEqual(posts[1].requestId, posts[0].requestId);
  assert.equal(Object.hasOwn(posts[1].values, 'notes'), false);
  assert.equal(await run(`q('[data-form-questions]').disabled`), true);
  await run(`q('[data-form-submit]').click(); q('[data-form-submit]').click()`);
  await waitFor(`q('h1').textContent === '提交成功'`);
  assert.deepEqual(posts[2], posts[1]);
  assert.equal(posts.length, 3);
  assert.equal(requests.filter(req => req.authorization).every(req => req.authorization === 'Bearer sft_sample' && req.url.startsWith(target) && req.cache === 'no-store'), true);
  assert.equal(requests.filter(req => req.authorization).length, 5);
  assert.equal(requests.some(req => /sft_sample/.test(req.url)), false);
});

test('a published form rechecks WPS sign-in and asks before retrying a rejected submission', {
  skip: !executable, timeout: 60000,
}, async t => {
  let loggedIn = false;
  const posts = [];
  const { run, waitFor, open, requests } = await setup(t, async (req, res) => {
    if (req.url === target && req.method === 'GET') {
      if (loggedIn) json(res, 200, { title: '测试表单', questions: [formQuestions[0]], schemaRevision: firstRevision });
      else json(res, 401, { error: '请登录', message: '请登录', code: 'WPS_LOGIN_REQUIRED' });
    } else if (req.url.startsWith('/api/auth/wps/start?')) {
      loggedIn = true;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<script>opener.postMessage({type:'wenshu-wps-auth-complete',ok:true},location.origin)</script>`);
    } else if (req.url === '/api/auth/wps/status') {
      json(res, 200, { available: true, authenticated: true, identity: { appId:'app', companyId:'company', userId:'user', name:'合成账号' } });
    } else if (req.url === `${target}/submissions` && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk.toString();
      posts.push(JSON.parse(body));
      if (posts.length === 1) {
        loggedIn = false;
        json(res, 401, { error: '请重新登录 WPS', message: '请重新登录 WPS', code: 'WPS_LOGIN_REQUIRED' });
      } else json(res, 200, { submitted:true });
    } else res.writeHead(404).end();
  });
  await open('#p_sample/sf_sample');
  await waitFor(`document.querySelector('[data-form-login]') && !document.querySelector('[data-form-login]').hidden`);
  await run(`window.q = selector => document.querySelector(selector); q('[data-form-login]').click();`, true);
  await waitFor(`!!q('[name="topic"]')`);
  await run(`q('[name="topic"]').value = '不通过账号发送的合成输入'; q('form').requestSubmit();`);
  await waitFor(`!q('[data-form-login]').hidden`);
  assert.equal(await run(`q('[name="topic"]').value`), '不通过账号发送的合成输入');
  assert.equal(posts.length, 1);
  await run(`q('[data-form-login]').click()`, true);
  await waitFor(`q('[data-form-login]').hidden && !q('[data-form-submit]').disabled`);
  assert.equal(posts.length, 1);
  await run(`q('[data-form-submit]').click()`);
  await waitFor(`q('h1').textContent === '提交成功'`);
  assert.deepEqual(posts[1], posts[0]);
  assert.equal(requests.filter(req => req.url.startsWith('/api/auth/wps/')).length, 4);
  assert.equal(requests.some(req => req.url.startsWith('/api/auth/wps/') && req.authorization), false);
});

test('an idempotency conflict preserves the answers and blocks another submission from the same page', {
  skip: !executable, timeout: 60000,
}, async t => {
  let submissions = 0;
  const { run, waitFor, open, requests } = await setup(t, async (req, res) => {
    if (req.method === 'GET' && req.url === target) {
      json(res, 200, { title: '测试表单', questions: [formQuestions[0]], schemaRevision: firstRevision });
    } else if (req.method === 'POST' && req.url === `${target}/submissions`) {
      req.resume();
      submissions++;
      json(res, 409, { error: '提交发生冲突', message: '提交发生冲突', code: 'IDEMPOTENCY_CONFLICT' });
    } else res.writeHead(404).end();
  });
  await open('#p_sample/sf_sample');
  await waitFor(`!!document.querySelector('[name="topic"]')`);
  await run(`
    window.q = selector => document.querySelector(selector);
    q('[name="topic"]').value = '冲突后的回答'; q('form').requestSubmit();
  `);
  await waitFor(`/冲突/.test(q('[data-form-status]').textContent)`);
  assert.equal(await run(`q('[name="topic"]').value`), '冲突后的回答');
  assert.equal(await run(`q('[data-form-submit]').disabled && q('[data-form-refresh]').hidden`), true);
  await run(`q('form').requestSubmit();`);
  assert.equal(submissions, 1);
  assert.equal(requests.some(req => req.authorization), false);
});

test('an expired project ticket directs the reader back to the project', { skip: !executable, timeout: 60000 }, async t => {
  const { run, waitFor, open, requests } = await setup(t, (req, res) => {
    if (req.method === 'GET' && req.url === target) {
      json(res, 401, { error:'填写授权失效，请从所属项目重新打开表单', code:'FORM_TICKET_REQUIRED' });
    } else res.writeHead(404).end();
  });
  await open('#p_sample/sf_sample/sft_sample');
  await waitFor(`!document.querySelector('[data-form-status]')?.textContent.includes('正在加载') && document.querySelector('[data-form-status]')`);
  assert.match(await run(`document.querySelector('[data-form-status]').textContent`), /从所属项目重新打开表单/);
  assert.equal(await run(`document.querySelector('[data-form-login]').hidden`), true);
  assert.equal(await run(`document.querySelector('[data-form-refresh]').hidden`), true);
  assert.equal(requests.some(req => req.url.startsWith('/api/auth/wps/')), false);
});

test('a published barcode decodes a local QR image and submits the original text', { skip: !executable, timeout: 60000 }, async t => {
  let submission;
  const code = '000123';
  const { run, waitFor, open } = await setup(t, async (req, res) => {
    if (req.method === 'GET' && req.url === target) {
      json(res, 200, { title: '扫码出库', questions: [{ id: 'barcode', title: '物料编码', type: 'barcode', required: true }], schemaRevision: firstRevision });
    } else if (req.method === 'POST' && req.url === `${target}/submissions`) {
      let body = '';
      for await (const chunk of req) body += chunk.toString();
      submission = JSON.parse(body);
      json(res, 200, { submitted: true });
    } else res.writeHead(404).end();
  });
  await open('#p_sample/sf_sample');
  await waitFor(`!!document.querySelector('[name="barcode"]')`);
  await run(`(async () => {
    const { BarcodeFormat, EncodeHintType, QRCodeWriter } = await import('/vendor/zxing/zxing.js');
    const hints = new Map([[EncodeHintType.CHARACTER_SET, 'UTF-8']]);
    const qr = new QRCodeWriter().encode(${JSON.stringify(code)}, BarcodeFormat.QR_CODE, 200, 200, hints);
    const canvas = document.createElement('canvas');
    canvas.width = qr.getWidth();
    canvas.height = qr.getHeight();
    const context = canvas.getContext('2d');
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = 'black';
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) if (qr.get(x, y)) context.fillRect(x, y, 1, 1);
    }
    const image = await new Promise(resolve => canvas.toBlob(resolve));
    document.querySelector('[data-barcode-scan]').click();
    const chooser = document.querySelector('[data-barcode-image]');
    const transfer = new DataTransfer();
    transfer.items.add(new File([image], 'barcode.png', { type: 'image/png' }));
    chooser.files = transfer.files;
    chooser.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor(`document.querySelector('[name="barcode"]').value === ${JSON.stringify(code)}`);
  assert.equal(submission, undefined);
  await run(`document.querySelector('[data-form-submit]').click()`);
  await waitFor(`document.querySelector('h1').textContent === '提交成功'`);
  assert.deepEqual(submission.values, { barcode: code });
});

test('published smart forms follow live custom colors without clearing a response', { skip: !executable, timeout:30000 }, async t=>{
  const {run,waitFor,open} = await setup(t, async (req,res)=>{
    if (req.url === target) json(res,200,{title:'现场登记',schemaRevision:firstRevision,questions:formQuestions});
    else json(res,404,{});
  });
  await open('#p_sample/sf_sample');
  await waitFor("document.querySelector('input[name=topic]')");
  const result=await run(`(async()=>{
    const {applyTheme}=await import('/theme-runtime.js');
    const {THEME_PRESETS}=await import('/core/theme.js');
    const dark=THEME_PRESETS.find(item=>item.id==='slate-dark').theme;
    const q=s=>document.querySelector(s),style=s=>getComputedStyle(q(s));
    const field=q('input[name=topic]');
    field.focus();
    field.value='暂存答案';
    field.dispatchEvent(new Event('input',{bubbles:true}));
    applyTheme({...dark,colors:{...dark.colors,headingText:'#ffcccc',input:'#182030',surface:'#142839',primary:'#aaeeff'}},document);
    const current=[field===document.activeElement,field.value,style('.sf-title h1').color,style('.sf-sheet').backgroundColor,style('input[name=topic]').backgroundColor,style('.sf-primary').backgroundColor];
    q('[data-date-picker-open]').click();
    return [...current,style('.sd-date-picker').backgroundColor];
  })()`);
  assert.deepEqual(result,[true,'暂存答案','rgb(255, 204, 204)','rgb(20, 40, 57)','rgb(24, 32, 48)','rgb(170, 238, 255)','rgb(20, 40, 57)']);
});
