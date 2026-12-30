import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {projectMediaPath} from '../server/project-paths.js';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../server/app.js';
import { createProjectImportTransport } from '../public/project-import.js';

const limits = { ordinaryMs:200, largeMs:3000, largeAboveBytes:1024 };
const password = 'slow-transfer-test';
const mp4 = Buffer.concat([Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex'), Buffer.alloc(2048)]);
const binaryFormType = 'application/vnd.wenshu.smart-form-submission';
const formTarget = { resourceId:'files', tableId:'table', viewId:'form' };
const formResources = [{ id:'files', name:'收集附件', type:'smartTable', smartTable:{ version:1,
  activeTableId:'table', tables:[{ id:'table', title:'附件', fields:[{ id:'file', title:'附件', type:'attachment' }],
    records:[], views:[{ id:'form', title:'表单', type:'form' }],
  }],
} }];

async function setup(t, { resources, timeouts = limits } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'wenshu-transfer-deadline-'));
  let app;
  t.after(async () => { await app?.close(); await rm(directory, { recursive:true, force:true }); });
  app = await createApp({ dataDir:directory, requestBodyTimeouts:timeouts });
  const origin = `http://127.0.0.1:${app.port}`;
  const post = (route, value, token) => fetch(origin + route, { method:'POST',
    headers:{ 'Content-Type':'application/json', ...(token ? { Authorization:'Bearer ' + token } : {}) },
    body:JSON.stringify(value),
  });
  const response = await post('/api/projects', { name:'慢速传输验收', password, ...(resources ? { resources } : {}) });
  assert.equal(response.status, 201);
  const { project, token } = await response.json();
  const base = '/api/projects/' + project.id;
  return { app, directory, origin, project, token, post, base };
}

async function sendSlow(origin, route, body, headers, { stall = false, afterThirdChunk, intervalMs = 65 } = {}) {
  let request;
  const result = new Promise((resolve, reject) => {
    request = http.request(origin + route, { method:'POST', agent:false, headers:{ ...headers, 'Content-Length':body.length } }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => {
        request.destroy();
        resolve({ status:response.statusCode, data:Buffer.concat(chunks).toString() });
      });
      response.on('error', reject);
    });
    request.on('error', reject);
    request.setTimeout(4000, () => request.destroy(Error('Timed out waiting for HTTP response')));
  });
  const write = async () => {
    const count = 7;
    for (let index = 0; index < count && !request.destroyed; index++) {
      const chunk = body.subarray(Math.floor(body.length * index / count), Math.floor(body.length * (index + 1) / count));
      request.write(chunk);
      if (stall) return;
      if (index === 2) await afterThirdChunk?.();
      if (index + 1 < count) await delay(intervalMs);
    }
    if (!request.destroyed) request.end();
  };
  const writer = write();
  try { return await result; }
  finally { request.destroy(); await writer; }
}

async function openForm(f) {
  const published = await f.post(f.base + '/smart-form-publication', { action:'publish', audience:'anyone',
    ...formTarget, questionIds:['file'],
  }, f.token);
  assert.equal(published.status, 200, await published.clone().text());
  const route = '/api/smart-forms/' + f.project.id + '/' + (await published.json()).shareId;
  const form = await fetch(f.origin + route).then(response => response.json());
  const metadata = Buffer.from(JSON.stringify({ requestId:'delayed_form', schemaRevision:form.schemaRevision, values:{},
    files:[{ questionId:'file', name:'form.mp4', mime:'video/mp4', size:mp4.length }],
  }));
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(metadata.length);
  return { route:route + '/submissions', body:Buffer.concat([prefix, metadata, mp4]) };
}

test('a regular JSON request retains a short receive deadline', async t => {
  const f = await setup(t);
  const body = Buffer.from(JSON.stringify({ name:'普通请求', password }));
  // Keep the upload in progress without racing a write at 195 ms
  // against the 200 ms socket close on Windows. Still require an HTTP 408.
  const result = await sendSlow(f.origin, '/api/projects', body, { 'Content-Type':'application/json' },
    { intervalMs:Math.floor(limits.ordinaryMs * 0.65) });
  assert.equal(result.status, 408);
  assert.equal(JSON.parse(result.data).code, 'REQUEST_BODY_TIMEOUT');
});

test('large uploads accept a progressing body beyond the ordinary deadline and reclaim a stalled upload', async t => {
  const f = await setup(t);
  const headers = { 'Content-Type':'video/mp4', Authorization:'Bearer ' + f.token };
  const route = '/api/v1/projects/' + f.project.id + '/assets';
  const saved = await sendSlow(f.origin, route + '?name=slow.mp4', mp4, headers);
  assert.equal(saved.status, 201, saved.data);
  const stopped = await sendSlow(f.origin, route + '?name=stopped.mp4', mp4, headers, { stall:true });
  assert.equal(stopped.status, 408, stopped.data);
  const media = projectMediaPath(f.directory, f.project.id);
  for (let attempt = 0; attempt < 100 && (await readdir(media)).some(name => name.endsWith('.tmp')); attempt++) await delay(10);
  const files = await readdir(media);
  assert.equal(files.filter(name => name.endsWith('.bin')).length, 1);
  assert.ok(!files.some(name => name.endsWith('.tmp')));
});

test('streamed standalone forms and ZIP preflight accept a progressing body beyond the ordinary deadline', async t => {
  const f = await setup(t, { resources:formResources });
  const form = await openForm(f);
  const submission = await sendSlow(f.origin, form.route, form.body, { 'Content-Type':binaryFormType });
  assert.equal(submission.status, 200, submission.data);
  const exported = await fetch(f.origin + f.base + '/export', { headers:{ Authorization:'Bearer ' + f.token } });
  assert.equal(exported.status, 200);
  const zip = Buffer.from(await exported.arrayBuffer());
  const imported = await sendSlow(f.origin, '/api/project-imports', zip, { 'Content-Type':'application/zip' });
  assert.equal(imported.status, 201, imported.data);
  assert.equal(JSON.parse(imported.data).summary.mediaBytes, mp4.length);
});

test('revoking an independent form while an attachment is arriving prevents it from being published', async t => {
  const f = await setup(t, { resources:formResources });
  const form = await openForm(f);
  const staging = path.join(f.directory, 'assets', '.form-staging');
  const result = await sendSlow(f.origin, form.route, form.body, { 'Content-Type':binaryFormType }, {
    async afterThirdChunk() {
      assert.equal((await readdir(staging)).length, 1);
      const disabled = await f.post(f.base + '/smart-form-publication', { action:'disable', ...formTarget }, f.token);
      assert.equal(disabled.status, 200);
    },
  });
  assert.equal(result.status, 404, result.data);
  assert.deepEqual(await readdir(staging), []);
  const response = await fetch(f.origin + f.base + '/assets', { headers:{ Authorization:'Bearer ' + f.token } });
  assert.deepEqual((await response.json()).assets, []);
});

test('shutdown aborts an active incomplete media request immediately', async t => {
  const f = await setup(t, { timeouts:{ ...limits, ordinaryMs:3000, largeMs:10_000 } });
  const request = http.request(f.origin + f.base + '/assets?name=shutdown.mp4', { method:'POST', agent:false, headers:{
    Authorization:'Bearer ' + f.token, 'Content-Type':'video/mp4', 'Content-Length':mp4.length,
  } });
  t.after(() => request.destroy());
  request.on('error', () => {});
  request.write(mp4.subarray(0, 128));
  const media = projectMediaPath(f.directory, f.project.id);
  const files = () => readdir(media).catch(error => error.code === 'ENOENT' ? [] : Promise.reject(error));
  for (let attempt = 0; attempt < 100 && !(await files()).length; attempt++) await delay(10);
  assert.ok((await files()).some(name => name.endsWith('.tmp')));
  await Promise.race([f.app.close(), delay(1500).then(() => assert.fail('Shutdown waited for the stalled request deadline'))]);
  assert.deepEqual(await files(), []);
});

test('an import of a large ZIP gets time for both transfer and preflight', async () => {
  let observed;
  class XMLHttpRequestFixture {
    upload = {};
    open() {}
    setRequestHeader() {}
    send() {
      observed = this.timeout;
      this.status = 201;
      this.responseText = '{}';
      this.onload();
    }
  }
  const transport = createProjectImportTransport({ XMLHttpRequestImpl:XMLHttpRequestFixture });
  await transport.upload({ size:6_000_000_000 });
  assert.ok(observed >= 75 * 60 * 1000, observed);
});
