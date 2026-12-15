import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { connectCDP, launchChromium } from '../server/render-cdp.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('attachment batch opens from plugins and the column menu, appends records and resumes stopped uploads', {
  skip: !executable, timeout: 60000,
}, async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-batch-attachment-browser-'));
  let app, browser, cdp;
  t.after(async () => {
    try {
      cdp?.close();
      await browser?.dispose();
    } finally {
      try { await app?.close(); }
      finally { await rm(dataDir, { recursive: true, force: true }); }
    }
  });
  app = await createApp({ dataDir });
  const baseURL = 'http://127.0.0.1:' + app.port;
  const response = await fetch(baseURL + '/api/projects', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '批量附件验证', password: 'attachment-batch-editor', readerPassword: 'attachment-batch-reader', nickname: '编辑者',
      resources: [{ id: 'files', type: 'smartTable', name: '资料', smartTable: {
        version: 1, activeTableId: 't', tables: [{
          id: 'archive', title: '归档表', fields: [
            { id: 'name', title: '标题', type: 'text' },
            { id: 'file', title: '归档文件', type: 'attachment' },
          ], records: [], views: [{ id: 'archiveGrid', title: '表格', type: 'grid', options: {} }],
        }, { id: 't', title: '资料表', fields: [
          { id: 'title', title: '标题', type: 'text', required: true, defaultValue: '待归档' },
          { id: 'media', title: '附件', type: 'attachment' },
          { id: 'camera', title: '拍摄附件', type: 'attachment', attachmentSettings: { display: 'thumbnail', cameraOnly: true } },
        ], records: [{ id: 'a', values: { title: '已有记录' } }], views: [{ id: 'grid', title: '表格', type: 'grid', options: {} }] }, {
          id: 'new', title: '新表', fields: [{ id: 'title', title: '标题', type: 'text' }],
          records: [], views: [{ id: 'newGrid', title: '表格', type: 'grid', options: {} }],
        }],
      } }],
      pages: [{ id: 'docs', kind: 'smartTable', title: '附件专页', resourceId: 'files', blocks: [], createdAt: '2026-11-22T00:00:00.000Z', updatedAt: '2026-11-22T00:00:00.000Z' }],
    }),
  });
  const project = await response.json();
  assert.equal(response.status, 201, JSON.stringify(project));
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  async function evaluate(body) {
    const result = await send('Runtime.evaluate', { expression: '(async()=>{' + body + '})()', returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function wait(condition) {
    for (let attempt = 0; attempt < 160; attempt++) {
      if (await evaluate('return Boolean(' + condition + ')')) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail('页面未产生预期状态 ' + condition);
  }
  const click = selector => evaluate('q(' + JSON.stringify(selector) + ').click()');
  const menuEntry = '[data-menu-choice=attachment-batch]';
  const dialog = '[data-attachment-batch][open]';
  const records = 'document.querySelectorAll("[data-record-row]").length';
  async function openBatch(fieldId) {
    await evaluate(`q('[data-action=field-menu][data-field-id=${fieldId}]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));`);
    await wait(`q(${JSON.stringify(menuEntry)})`);
    await click(menuEntry);
    await wait(`q(${JSON.stringify(dialog)})`);
  }
  async function durableTable(id) {
    const response = await fetch(`${baseURL}/api/projects/${project.project.id}`, { headers: { Authorization: `Bearer ${project.token}` } });
    assert.equal(response.status, 200);
    const result = await response.json();
    return result.project.resources.find(item => item.id === 'files').smartTable.tables.find(table => table.id === id);
  }
  const durableRecords = async () => (await durableTable('t')).records;

  await send('Page.navigate', { url: baseURL + '/?project=' + project.project.id + '#/page/docs' });
  await wait('document.querySelector("#join-form")');
  await evaluate(`
    Object.defineProperty(crypto, 'randomUUID', { value: undefined });
    const form = document.querySelector('#join-form');
    form.elements.role.value = 'editor'; form.elements.role.dispatchEvent(new Event('change',{bubbles:true}));
    form.elements.password.value = 'attachment-batch-editor'; form.elements.nickname.value = '批量验证'; form.requestSubmit();
    window.q = selector => document.querySelector(selector);
    window.files = (...names) => {
      const result = new DataTransfer();
      for (const name of names) result.items.add(new File(name === '空文件.txt' ? [] : ['测试 ' + name], name, { type: name.endsWith('.txt') ? 'text/plain' : 'image/svg+xml' }));
      return result;
    };
    window.realFetch = window.fetch;
    window.started = new Set();
    window.aborted = new Set();
    window.cancelledUploadStarted = false;
    window.failedUploadAttempts = 0;
    window.fetch = async (url, options) => {
      const target = decodeURIComponent(String(url));
      if (target.endsWith('取消前.txt')) window.cancelledUploadStarted = true;
      if (target.endsWith('连接失败.txt')) {
        window.failedUploadAttempts++;
        throw new TypeError('连接暂时不可用');
      }
      if (target.endsWith('重试.txt') && !window.committedUpload) {
        const result = await realFetch(url, options);
        if (result.status !== 201) return result;
        window.committedUpload = (await result.json()).asset;
        throw new TypeError('上传响应丢失');
      }
      const waiting = ['停止首件.txt', '停止后续.txt', '撤权结束.txt'].find(name => target.endsWith(name));
      if (waiting && !started.has(waiting)) {
        started.add(waiting);
        return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => {
          aborted.add(waiting); reject(options.signal.reason);
        }, { once: true }));
      }
      return realFetch(url, options);
    };
  `);
  await wait('q("[data-record-row=a]") && WenShu.state().writable');
  assert.equal(await evaluate('return typeof crypto.randomUUID'), 'undefined');
  const initial = await durableRecords();

  const plugins = '.sd-toolbar [data-action=plugins]';
  async function openFromPlugins() {
    await click(plugins);
    await wait('q("[role=menu][aria-label=插件] [data-menu-choice=attachment-batch]")');
    await click(menuEntry);
    await wait(`q(${JSON.stringify(dialog)})`);
  }
  await click(plugins);
  await click('[data-menu-choice=custom-print]');
  await wait('q(".sd-print-template-manager")');
  await click('[data-panel-form] footer [data-action=panel-cancel]');
  await click(plugins);
  await wait('q("[role=menu][aria-label=插件] [data-menu-choice=attachment-batch]")');
  assert.equal(await evaluate(`return q('${plugins}').getAttribute('aria-expanded')`), 'true');
  await click(menuEntry);
  await wait(`q(${JSON.stringify(dialog)})`);
  assert.equal(await evaluate('return q("[data-attachment-batch-target]").selectedOptions[0].textContent'), '资料表 - 附件');
  assert.deepEqual(await evaluate('return [...q("[data-attachment-batch-target]").options].map(option => option.textContent)'),
    ['归档表 - 归档文件', '资料表 - 附件', '资料表 - 拍摄附件', '创建新的图片和附件字段']);
  const confirm = '[data-attachment-batch-confirm]';
  const target = '[data-attachment-batch-target]';
  const createColumn = () => evaluate(`const select=q('${target}');select.value='create';select.dispatchEvent(new Event('change',{bubbles:true}));`);
  assert.equal(await evaluate(`return q('${confirm}').disabled`), true);
  await evaluate(`q('[data-attachment-batch-drop]').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:files('取消前.txt')}));`);
  await click('[data-attachment-batch-close]');
  assert.equal((await durableRecords()).length, 1);
  assert.equal(await evaluate('return ' + records), 1, 'closing before confirmation discards the queue');
  assert.equal(await evaluate('return cancelledUploadStarted'), false);
  await openFromPlugins();
  await evaluate(`q('[data-attachment-batch-drop]').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:files('移出队列.txt')}));`);
  await evaluate(`
    const input = q('[data-attachment-batch-files]');
    const transfer = files('首件.txt', '无效.svg', '重试.txt', '连接失败.txt', '空文件.txt');
    transfer.items.add(new File([new Uint8Array(12_000_001)], '过大的旧表.xls', { type:'application/vnd.ms-excel' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles:true }));
  `);
  assert.equal(await evaluate('return ' + records), 1, 'local selection only stages files');
  assert.match(await evaluate('return q("[data-attachment-batch-list]").textContent'), /移出队列.*首件.*重试/s);
  await click('[data-attachment-batch-remove]');
  assert.doesNotMatch(await evaluate('return q("[data-attachment-batch-list]").textContent'), /移出队列/);
  assert.equal(await evaluate('return q("[data-attachment-batch-target]").disabled'), false);
  await click(confirm);
  await wait('!q("[data-attachment-batch][aria-busy=true]") && ' + records + ' === 2');
  assert.match(await evaluate('return q("[data-attachment-batch-list]").textContent'), /无效\.svg.*不支持.*重试\.txt.*上传响应丢失/s);
  assert.match(await evaluate('return q("[data-attachment-batch-list]").textContent'), /过大的旧表\.xls\s*单个附件不能超过 12 MB/u);
  assert.equal((await durableRecords()).length, 1, 'records stay in the editor draft until Save');
  await wait('q("[aria-label=\\"重试 重试.txt\\"]:enabled:not([hidden])")');
  await click('[aria-label="重试 重试.txt"]');
  await wait(records + ' === 3 && !q("[data-attachment-batch][aria-busy=true]")');
  assert.equal(await evaluate('return failedUploadAttempts'), 1, 'single-file retry leaves other failures untouched');
  assert.match(await evaluate('return q("[data-attachment-batch-status]").textContent'), /成功 2 个.*失败 4 个/);
  const retryEmpty = '[aria-label="重试 空文件.txt"]';
  await wait(`q(${JSON.stringify(retryEmpty + ':enabled:not([hidden])')})`);
  await click(retryEmpty);
  await wait(`document.activeElement === q(${JSON.stringify(retryEmpty)})`);
  assert.equal(await evaluate('return failedUploadAttempts'), 1);
  await click('[data-attachment-batch-retry]');
  await wait('failedUploadAttempts === 2 && !q("[data-attachment-batch][aria-busy=true]")');
  assert.equal(await evaluate('return ' + records), 3, 'retrying the remaining failures does not add duplicate records');
  const firstUpload = await evaluate('return window.committedUpload');
  const library = await fetch(`${baseURL}/api/projects/${project.project.id}/assets`, {
    headers: { Authorization: `Bearer ${project.token}` },
  });
  assert.equal(library.status, 200);
  assert.deepEqual((await library.json()).assets.filter(asset => asset.name === '重试.txt'), [firstUpload]);
  await click('[data-attachment-batch-continue]');
  await evaluate(`q('[data-attachment-batch-drop]').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:files('停止首件.txt')}));`);
  await click(confirm);
  await wait('started.has("停止首件.txt")');
  assert.equal(await evaluate('return q("[data-attachment-batch-close]").textContent'), '停止上传');
  await click('[data-attachment-batch-close]');
  await wait('aborted.has("停止首件.txt") && q("[data-attachment-batch][open][aria-busy=false]")');
  assert.equal(await evaluate('return ' + records), 3, 'stopping the first upload appends no record');
  assert.match(await evaluate('return q("[data-attachment-batch-status]").textContent'), /已停止.*0 条/);
  await click('[data-attachment-batch-retry]');
  await wait(records + ' === 4 && !q("[data-attachment-batch][aria-busy=true]")');
  await click('[data-attachment-batch-continue]');
  await evaluate(`q('[data-attachment-batch-drop]').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:files('停止前.txt','停止后续.txt')}));`);
  await click(confirm);
  await wait('started.has("停止后续.txt")');
  assert.equal(await evaluate('return ' + records), 4, 'rows are staged while more files are in flight');
  await click('[data-attachment-batch-close]');
  await wait('aborted.has("停止后续.txt") && q("[data-attachment-batch][open][aria-busy=false]") && ' + records + ' === 5');
  assert.match(await evaluate('return q("[data-attachment-batch-status]").textContent'), /已停止.*1 条/);
  assert.match(await evaluate('return q("[data-attachment-batch-list]").textContent'), /停止前\.txt.*已添加到草稿.*停止后续\.txt.*已停止/s);
  await click('[data-attachment-batch-retry]');
  await wait(records + ' === 6 && !q("[data-attachment-batch][aria-busy=true]")');
  await click('[data-attachment-batch-close]');
  assert.equal(await evaluate(`return document.activeElement === q('${plugins}')`), true);
  await openBatch('media');
  await evaluate(`q('[data-attachment-batch-drop]').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:files('续传.txt')}));`);
  await click(confirm);
  await wait(records + ' === 7 && !q("[data-attachment-batch][aria-busy=true]")');
  await click('[data-attachment-batch-close]');
  await click('[data-action=undo]');
  await wait(records + ' === 6');
  await click('[data-action=redo]');
  await wait(records + ' === 7');
  await click('[data-action=save]');
  await wait('q("[data-smart-status]")?.textContent.includes("已保存")');
  const saved = await durableRecords();
  assert.deepEqual(saved[0], initial[0]);
  assert.equal(saved[2].values.media[0].url, firstUpload.url);
  assert.deepEqual(saved.slice(1).map(row => [row.values.title, row.values.media.map(file => file.name)]), [
    ['待归档', ['首件.txt']], ['待归档', ['重试.txt']], ['待归档', ['停止首件.txt']],
    ['待归档', ['停止前.txt']], ['待归档', ['停止后续.txt']], ['待归档', ['续传.txt']],
  ]);
  await evaluate('location.hash="/home"');
  await wait('!q("[data-record-row=a]")');
  await evaluate('location.hash="/page/docs"');
  await wait(records + ' === 7');
  assert.deepEqual(await evaluate('return [...document.querySelectorAll("[data-cell-field=media]")].map(input=>JSON.parse(input.value || "[]").map(file=>file.name))'), [
    [], ['首件.txt'], ['重试.txt'], ['停止首件.txt'], ['停止前.txt'], ['停止后续.txt'], ['续传.txt'],
  ]);
  await click('[data-action=switch-table][data-table-id=new]');
  await wait('q("[data-action=switch-table][data-table-id=new][aria-current=true]")');
  await openFromPlugins();
  assert.equal(await evaluate(`return q('${target}').value`), '');
  await evaluate(`q('[data-attachment-batch-drop]').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:files('新表首件.txt')}));`);
  assert.equal(await evaluate(`return q('${confirm}').disabled`), true);
  await createColumn();
  assert.equal(await evaluate(`return q('${target}').selectedOptions[0].textContent`), '新表 - 图片和附件');
  await click(confirm);
  await wait(records + ' === 1 && !q("[data-attachment-batch][aria-busy=true]")');
  await click('[data-attachment-batch-close]');
  await click('[data-action=save]');
  await wait('q("[data-smart-status]")?.textContent.includes("已保存")');
  const newTable = await durableTable('new'), newField = newTable.fields.at(-1);
  assert.equal(newField.type, 'attachment');
  assert.deepEqual(newTable.records.map(row => row.values[newField.id][0].name), ['新表首件.txt']);
  assert.deepEqual(await durableRecords(), saved);
  await click('[data-action=switch-table][data-table-id=t]');
  await wait(records + ' === 7');
  await openBatch('media');
  await evaluate(`q('[data-attachment-batch-drop]').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:files('撤权前.txt','撤权结束.txt')}));`);
  await click(confirm);
  await wait('started.has("撤权结束.txt")');
  const revision = await evaluate('return WenShu.state().revision');
  const revoked = await fetch(`${baseURL}/api/projects/${project.project.id}/access`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${project.token}` },
    body: JSON.stringify({ expectedRevision: revision, accessMode: 'public-read', password: 'attachment-batch-rotated' }),
  });
  assert.equal(revoked.status, 200, await revoked.text());
  await wait('aborted.has("撤权结束.txt") && !WenShu.state().writable && !q("[data-attachment-batch]")');
  assert.equal(await evaluate(`return q('${plugins}')`), null);
  assert.equal(await evaluate('return ' + records), 7, 'revocation closes the batch without appending the already uploaded file');

  const staged = await evaluate(`
    const { mountSmartDocumentEditor } = await import('/smart-document-editor.js');
    const scope = document.createElement('div');
    document.body.append(scope);
    window.q = selector => scope.querySelector(selector);
    window.localUploads = [];
    window.cloudAvailable = true;
    const entries = [
      { kind: 'file', driveId: 'mine', fileId: 'sheet', name: '进度.xlsx' },
      { kind: 'file', driveId: 'mine', fileId: 'report', name: '说明.docx' },
    ];
    window.batchEditor = mountSmartDocumentEditor(scope, {
      document: { version: 1, activeTableId: 'empty', tables: [{
        id: 'empty', title: '新数据表', fields: [{ id: 'title', title: '标题', type: 'text' }],
        records: [], views: [{ id: 'grid', title: '表格', type: 'grid', options: {} }],
      }] },
      uploadAttachment: async file => {
        localUploads.push(file.name);
        return { url: 'local-asset:a_0123456789abcdef0123456789abcdef', name: file.name };
      },
      wpsCloudFiles: {
        status: async () => ({ available: true, authorized: true }),
        list: async () => ({ items: entries }),
        select: async selected => ({ files: selected.map(({ driveId, fileId }) => ({
          name: entries.find(file => file.fileId === fileId).name, url: 'https://www.kdocs.cn/l/' + fileId,
          wpsSource: { driveId, fileId },
        })) }),
        assertSelectionAccess() { if (!cloudAvailable) throw Error('账号已改变'); },
      },
    });
    return batchEditor.getDocument().tables[0].fields.length;
  `);
  assert.equal(staged, 1);
  await openFromPlugins();
  assert.equal(await evaluate(`return q('${target}').value`), '');
  await createColumn();
  assert.equal(await evaluate(`return q('${target}').selectedOptions[0].textContent`), '新数据表 - 图片和附件');
  await click('[data-attachment-batch-close]');
  assert.equal(await evaluate('return batchEditor.getDocument().tables[0].fields.at(-1).type'), 'attachment');
  await click('[data-action=undo]');
  assert.equal(await evaluate('return batchEditor.getDocument().tables[0].fields.length'), 1);
  await click('[data-action=redo]');
  await openFromPlugins();
  const pickCloudFiles = async () => {
    await click('[data-attachment-batch-cloud]');
    await wait('q("[data-wps-cloud-key]")');
    await evaluate('for (const item of q("[data-wps-cloud-entries]").querySelectorAll("[data-wps-cloud-key]")) item.click();');
    await click('[data-wps-cloud-confirm]');
    await wait('!q("[data-attachment-wps-cloud-picker]")');
  };
  await pickCloudFiles();
  await pickCloudFiles();
  assert.equal(await evaluate('return q("[data-attachment-batch-list]").children.length'), 2);
  assert.equal(await evaluate('return batchEditor.getDocument().tables[0].records.length'), 0);
  await evaluate(`q('[data-attachment-batch-drop]').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:files('本地.txt')}));`);
  assert.deepEqual(await evaluate('return localUploads'), []);
  await click(confirm);
  await wait('batchEditor.getDocument().tables[0].records.length === 3');
  assert.deepEqual(await evaluate(`
    const table = batchEditor.getDocument().tables[0], field = table.fields.at(-1);
    return table.records.map(row => row.values[field.id][0]);
  `), [
    { name: '进度.xlsx', url: 'https://www.kdocs.cn/l/sheet', wpsSource: { driveId: 'mine', fileId: 'sheet' } },
    { name: '说明.docx', url: 'https://www.kdocs.cn/l/report', wpsSource: { driveId: 'mine', fileId: 'report' } },
    { name: '本地.txt', url: 'local-asset:a_0123456789abcdef0123456789abcdef' },
  ]);
  assert.deepEqual(await evaluate('return localUploads'), ['本地.txt']);
  await click('[data-attachment-batch-close]');
  await openFromPlugins();
  await pickCloudFiles();
  await evaluate('cloudAvailable=false;batchEditor.refreshAttachmentAccess();');
  assert.equal(await evaluate('return q("[data-attachment-batch]")'), null);
  assert.equal(await evaluate('return batchEditor.getDocument().tables[0].records.length'), 3);
  await evaluate('batchEditor.destroy();');

  const localId = await evaluate(`
    const { createLocalProjectRepository } = await import('/local-projects.js');
    const repo = await createLocalProjectRepository({ workspaceId:WenShu.state().workspaceId });
    try { return (await repo.importBundle({ project:${JSON.stringify(project.project)}, assets:[] })).id; }
    finally { repo.close(); }
  `);
  await send('Page.navigate', { url:baseURL + '/?local=' + encodeURIComponent(localId) + '#/page/docs' });
  await wait(`window.WenShu?.state().projectId === ${JSON.stringify(localId)} && WenShu.state().writable && document.querySelector('[data-record-row=a]')`);
  await evaluate(`
    window.q = selector => document.querySelector(selector);
    const { ProjectSession } = await import('/session.js');
    const putLocalAsset = ProjectSession.prototype.putLocalAsset;
    ProjectSession.prototype.putLocalAsset = async function(value, options) {
      const stored = await putLocalAsset.call(this, value, options);
      if (stored.name === '本机重试.txt' && !window.firstLocalUpload) {
        window.firstLocalUpload = stored;
        throw Error('本机写入回执丢失');
      }
      return stored;
    };
    const { createLocalProjectRepository } = await import('/local-projects.js');
    window.readRetryProject = async () => {
      const repo = await createLocalProjectRepository({ workspaceId:WenShu.state().workspaceId });
      try {
        const bundle = await repo.exportBundle(${JSON.stringify(localId)});
        const table = bundle.project.resources.find(resource => resource.id === 'files').smartTable.tables.find(table => table.id === 't');
        return { revision:bundle.recordVersion, urls:table.records.flatMap(row => (row.values.media || []).map(item => item.url)),
          assets:await Promise.all(bundle.assets.map(async media => [media.url, await media.blob.text()])) };
      } finally { repo.close(); }
    };
  `);
  await openBatch('media');
  await evaluate(`
    const transfer = new DataTransfer();
    transfer.items.add(new File(['本机附件字节'], '本机重试.txt', { type:'text/plain' }));
    const input = q('[data-attachment-batch-files]');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles:true }));
  `);
  await click(confirm);
  const retryLocal = '[aria-label="重试 本机重试.txt"]:enabled:not([hidden])';
  await wait(`q(${JSON.stringify(retryLocal)})`);
  assert.match(await evaluate(`return q('[data-attachment-batch-list]').textContent`), /本机写入回执丢失/);
  assert.equal(await evaluate('return ' + records), 1);
  const firstLocalUpload = await evaluate('return firstLocalUpload');
  const firstLocalProject = await evaluate('return await readRetryProject()');
  await click(retryLocal);
  await wait(records + ' === 2 && !q("[data-attachment-batch][aria-busy=true]")');
  const [replayedUrl] = await evaluate(`return [...q('[data-record-row=a]').parentElement.querySelectorAll('[data-cell-field=media]')]
    .flatMap(input => JSON.parse(input.value || '[]').map(item => item.url));`);
  assert.equal(replayedUrl, firstLocalUpload.url, 'retry references the already committed local asset');
  assert.deepEqual(await evaluate('return await readRetryProject()'), firstLocalProject, 'retry adds no media and does not bump the saved version');
  assert.deepEqual(firstLocalProject.assets, [[firstLocalUpload.url, '本机附件字节']]);
  const rejected = await evaluate(`
    const { createLocalProjectRepository } = await import('/local-projects.js');
    const repo = await createLocalProjectRepository({ workspaceId:WenShu.state().workspaceId });
    const { id, name, mime } = firstLocalUpload;
    try {
      await repo.putAsset(${JSON.stringify(localId)}, { id, name, mime,
        blob:new Blob(['不同附件字节'], { type:mime }) }, { idempotent:true });
    } catch(error) { return error.code; }
    finally { repo.close(); }
  `);
  assert.equal(rejected, 'LOCAL_ASSET_UPLOAD_CONFLICT');
  assert.deepEqual(await evaluate('return await readRetryProject()'), firstLocalProject, 'a conflicting retry leaves the original asset intact');
  await click('[data-attachment-batch-close]');
  await click('[data-action=save]');
  await wait('q("[data-smart-status]")?.textContent.includes("已保存")');
  const persisted = await evaluate('return await readRetryProject()');
  assert.deepEqual(persisted.urls, [firstLocalUpload.url]);
  assert.deepEqual(persisted.assets, firstLocalProject.assets);
  await send('Page.reload');
  await wait(`[...document.querySelectorAll('[data-cell-field=media]')].some(input =>
    JSON.parse(input.value || '[]').some(item => item.url === ${JSON.stringify(firstLocalUpload.url)}))`);
});
