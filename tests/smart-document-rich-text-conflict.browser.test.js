import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { createResource } from '../public/core/resources.js';
import { applySmartDocumentOperations } from '../public/core/smart-document.js';
import { plainSmartRichText } from '../public/core/smart-document-rich-text.js';
import { createPage } from '../public/core/wiki.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
const rich = text => ({ format: 'wenshu-rich-text', nodes: [text] });

test('a shared rich-text autosave conflict keeps both the durable cell and the editable draft', { skip: !executable, timeout: 60000 }, async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-rich-text-conflict-'));
  let app, browser, cdp;
  t.after(async () => {
    cdp?.close();
    try { await browser?.dispose(); }
    finally { await app?.close(); await rm(dataDir, { recursive: true, force: true }); }
  });
  app = await createApp({ dataDir });
  const origin = `http://127.0.0.1:${app.port}`;
  const password = 'rich-autosave-editor';
  const resource = createResource('smartTable', { id: 'rich_resource', name: '富文本冲突测试' });
  const tableId = resource.smartTable.tables[0].id;
  const address = { tableId, recordId: 'shared_record', fieldId: 'notes' };
  resource.smartTable = applySmartDocumentOperations(resource.smartTable, [
    { type: 'field:add', tableId, field: { id: address.fieldId, type: 'richText', title: '正文' } },
    { type: 'record:add', tableId, record: { id: address.recordId, values: { field_1: '合成记录', notes: rich('原始正文') } } },
  ]);
  const page = createPage('共享记录', { id: 'rich_page', kind: 'smartTable', resourceId: resource.id, blocks: [] });
  async function request(route, status, { token, body } = {}) {
    const response = await fetch(origin + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = await response.json();
    assert.equal(response.status, status, JSON.stringify(payload));
    return payload;
  }
  const { project, token } = await request('/api/projects', 201, {
    body: { name: '共享富文本验证', nickname: '编辑者 B', password, pages: [page], resources: [resource] },
  });
  const api = `/api/v1/projects/${project.id}`;

  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  }
  async function wait(condition) {
    const until = Date.now() + 12000;
    do {
      if (await evaluate(`Boolean(${condition})`)) return;
      await new Promise(resolve => setTimeout(resolve, 30));
    } while (Date.now() < until);
    const status = await evaluate(`document.querySelector('[data-rich-text-save-status]')?.textContent ?? document.querySelector('[data-smart-status]')?.textContent`);
    assert.fail(`Waiting for ${condition}. Current editor status: ${status}`);
  }
  const trigger = '#typed-smart-document-editor [data-cell-record=shared_record][data-cell-field=notes]';
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${origin}/?project=${project.id}#/page/${page.id}` });
  await wait('document.querySelector("#first-nickname input")');
  await evaluate(`{
    const profile = document.querySelector('#first-nickname');
    profile.elements.nickname.value = '编辑者 A';
    profile.requestSubmit();
  }`);
  await wait('document.querySelector("#join-form")');
  await evaluate(`(() => {
    const form = document.querySelector('#join-form');
    form.elements.role.value = 'editor';
    form.elements.role.dispatchEvent(new Event('change', { bubbles: true }));
    form.elements.password.value = ${JSON.stringify(password)};
    form.requestSubmit();
  })()`);
  await wait(`window.WenShu?.state().projectId === ${JSON.stringify(project.id)} && WenShu.state().writable
    && document.querySelector(${JSON.stringify(trigger)}) && !document.querySelector('#wiki-modal').open`);
  await evaluate(`document.querySelector(${JSON.stringify(trigger)}).parentElement.querySelector('[data-rich-text-open]').click()`);
  await wait('document.querySelector("[data-smart-rich-text-dialog][open]")');
  await evaluate(`window.conflictDialog = document.querySelector('[data-smart-rich-text-dialog][open]')`);
  const content = `conflictDialog.querySelector('[data-rich-text-content]')`;
  assert.equal(await evaluate(`${content}.textContent`), '原始正文');

  const storedResource = project.resources.find(item => item.id === resource.id);
  const update = applySmartDocumentOperations(storedResource.smartTable, [{
    type: 'record:update', tableId, recordId: address.recordId, values: { notes: rich('编辑者 B 的服务器版本') },
  }], { actor: '编辑者 B' });
  const remote = await request(`${api}/operations`, 200, { token, body: {
    expectedRevision: project.revision, requestId: 'editor_b_rich_text',
    ops: [{ kind: 'resource:update', resourceId: resource.id, patch: { smartTable: update }, expected: { smartTable: storedResource.smartTable } }],
  } });
  await wait(`WenShu.state().revision >= ${remote.project.revision}`);
  assert.equal(await evaluate(`conflictDialog === document.querySelector('[data-smart-rich-text-dialog][open]')`), true,
    'a server update must not remount the idle open editor');
  assert.equal(await evaluate(`${content}.textContent`), '原始正文');

  await evaluate(`(() => {
    const body = ${content};
    body.focus();
    const range = document.createRange();
    range.selectNodeContents(body);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);
  })()`);
  await send('Input.insertText', { text: '编辑者 A 的冲突草稿' });
  const failure = `conflictDialog.querySelector('[data-rich-text-save-status]')?.textContent`;
  await wait(`/保存失败/.test(${failure})`);
  assert.match(await evaluate(failure), /冲突|已.*修改|已.*更新/);
  assert.equal(await evaluate(`conflictDialog.open && ${content}.isContentEditable`), true);
  await send('Input.insertText', { text: '，继续编辑' });
  await wait(`conflictDialog.querySelector('[data-rich-text-export-draft]:not([hidden])')`);
  await evaluate(`(() => {
    const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = blob => { window.conflictExport = blob; return createObjectURL(blob); };
    conflictDialog.querySelector('[data-rich-text-export-draft]').click();
  })()`);
  await wait('window.conflictExport');
  const draft = await evaluate('conflictExport.text().then(JSON.parse)');
  assert.equal(draft.format, 'wenshu-smart-draft');
  const { value, ...draftAddress } = draft.drafts['rich-text'];
  assert.deepEqual(draftAddress, address);
  assert.equal(plainSmartRichText(value), '编辑者 A 的冲突草稿，继续编辑');
  assert.equal(await evaluate('conflictDialog.open'), true);
  const saved = (await request(api, 200, { token })).project;
  assert.equal(saved.revision, remote.project.revision);
  assert.deepEqual(saved.resources.find(item => item.id === resource.id).smartTable.tables[0].records[0].values.notes,
    rich('编辑者 B 的服务器版本'));
});
