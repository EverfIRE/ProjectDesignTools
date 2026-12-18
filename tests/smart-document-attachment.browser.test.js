import { makeAttachmentPdf } from './helpers/pdf-fixture.js';
import {useTestNickname} from './helpers/test-nickname.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readZipEntries, writeZipEntries } from '../public/core/spreadsheet-archive.js';
import { createApp } from '../server/app.js';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { makeLegacyPptFixture } from './helpers/legacy-ppt-fixture.js';
import { makeLegacyDocPreviewFixture } from './helpers/legacy-doc-fixture.js';
import { makeBmpFixture } from './helpers/bmp-fixture.js';
import { makeDxfBlockFixture, makeDxfFixture } from './helpers/dxf-fixture.js';
import { makeOfdFixture } from './helpers/ofd-fixture.js';
import { writeLargeMp4Fixture } from './helpers/large-mp4-fixture.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=';
const pdf = makeAttachmentPdf();
const richFilename = '说明资料.txt';
const richFileText = '富文本附件\n第二行';
const timestamp = '2026-11-22T00:00:00.000Z';
const resource = {
  id: 'files', type: 'smartTable', name: '附件验证', smartTable: {
    version: 1, activeTableId: 't', tables: [{
      id: 't', title: '资料', fields: [
        { id: 'title', title: '标题', type: 'text', required: true },
        { id: 'media', title: '资料附件', type: 'attachment', attachmentSettings: { display: 'list', cameraOnly: false } },
        { id: 'camera', title: '拍摄附件', type: 'attachment', attachmentSettings: { display: 'thumbnail', cameraOnly: true } },
        { id: 'notes', title: '富文本说明', type: 'richText' },
      ],
      records: [{ id: 'a', values: { title: '样例' } }],
      views: [{ id: 'grid', title: '表格', type: 'grid', options: {} }, { id: 'form', title: '表单', type: 'form', options: {} },
        { id: 'filtered', title: '筛选的附件视图', type: 'grid', options: {
          hiddenFieldIds: ['camera'], filters: [{ fieldId: 'title', operator: 'eq', value: '待统一提交的标题' }],
        } },
        { id: 'gallery', title: '画册', type: 'gallery', options: { coverFieldId: 'media' } }],
    }],
  },
};

test('Chrome uses one attachment panel for a nested reader inside an editor dialog', {
  skip: !executable, timeout: 30000,
}, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.navigate', { url: host.url }, sessionId);
  const result = await cdp.send('Runtime.evaluate', {
    expression: `(async () => {
      const { bindSmartAttachmentControls } = await import('/smart-document-attachment-controls.js');
      const { attachmentCellMarkup } = await import('/smart-document-render.js');
      const dialog = document.createElement('dialog'), editor = document.createElement('section'), reader = document.createElement('article');
      document.body.append(dialog); dialog.append(editor); editor.append(reader);
      reader.innerHTML = attachmentCellMarkup({ type: 'attachment', title: '附件' }, [{
        name: '计划.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        url: '/api/projects/p_demo/assets/a_' + '1'.repeat(32),
      }]);
      let reads = 0, disposals = 0;
      const documentPreview = { accepts: () => true, async read() {
        reads++;
        return { element: document.createElement('div'), dispose() { disposals++; } };
      } };
      const outer = bindSmartAttachmentControls(editor, { documentPreview });
      const inner = bindSmartAttachmentControls(reader, { documentPreview });
      try {
        dialog.showModal();
        const opener = reader.querySelector('button[aria-label="查看 计划.docx"]');
        if (!opener) return { panels: 0 };
        opener.click();
        const panels = dialog.querySelectorAll('.sd-attachment-panel');
        const owned = reader.contains(panels[0]);
        await Promise.resolve();
        const close = panels[0].querySelector('[data-attachment-preview-close]');
        close?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        return { panels: panels.length, owned, reads, disposals, focusRestored: document.activeElement === opener };
      } finally { inner.destroy(); outer.destroy(); dialog.close(); dialog.remove(); }
    })()`, returnByValue: true, awaitPromise: true,
  }, sessionId);
  assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
  assert.deepEqual(result.result.value, { panels: 1, owned: true, reads: 1, disposals: 1, focusRestored: true });
});

test('Chrome accepts native file drops only in the current editable grid attachment cell', {
  skip: !executable, timeout: 60000,
}, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'wenshu-grid-drop-'));
  const filename = path.join(directory, 'native-drop.txt');
  await writeFile(filename, '本地文件拖放测试', 'utf8');
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => {
    try { cdp?.close(); await browser?.dispose(); await host.close(); }
    finally { await rm(directory, { recursive: true, force: true }); }
  });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  async function evaluate(body) {
    const result = await send('Runtime.evaluate', { expression: '(async()=>{' + body + '})()', awaitPromise:true, returnByValue:true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function wait(condition) {
    for (let attempt = 0; attempt < 180; attempt++) {
      if (await evaluate('return Boolean(' + condition + ')')) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail('页面未出现预期状态 ' + condition);
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 840, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url:host.url });
  await wait('window.ready');
  await evaluate(`
    sample.tables[0].fields.push({ id:'files', title:'文件', type:'attachment' }, {
      id:'camera', title:'拍摄文件', type:'attachment', attachmentSettings:{ display:'thumbnail', cameraOnly:true },
    });
    window.q = selector => document.querySelector(selector);
    window.fieldInput = (row, field) => q('[data-record-row='+row+'] [data-cell-field='+field+']');
    window.cell = (row, field) => fieldInput(row, field).closest('td');
    window.names = (row, field) => JSON.parse(fieldInput(row, field).value || '[]').map(file => file.name);
    window.sent = [];
    window.release = {};
    await reopen(true, {
      uploadAttachment: async (file, check) => {
        check();
        sent.push(file.name);
        if (file.name === 'retry.txt' && sent.filter(name => name === file.name).length === 1) {
          throw new Error('上传暂时失败');
        }
        if (['native-drop.txt','late.txt','stale.txt'].includes(file.name)) {
          await new Promise(resolve => release[file.name] = resolve);
        }
        check();
        return { name:file.name, mime:file.type || 'text/plain', size:file.size,
          url:'local-asset:a_' + sent.length.toString(16).padStart(32, '0') };
      },
    });
    window.drop = (row, field, name, mime = 'text/plain', contents = ['fixture']) => {
      const target = cell(row, field), transfer = new DataTransfer();
      transfer.items.add(new File(contents, name, { type:mime }));
      const event = new DragEvent('drop', { dataTransfer:transfer, bubbles:true, cancelable:true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const ordinary = fieldInput('b','title');
    ordinary.focus(); ordinary.value='另外一条草稿'; ordinary.dispatchEvent(new Event('input',{bubbles:true}));
    cell('a','files').scrollIntoView({block:'nearest',inline:'center'});
  `);
  const point = await evaluate(`
    const target = cell('a','files'), bounds = target.getBoundingClientRect();
    const x = bounds.left + bounds.width / 2, y = bounds.top + bounds.height / 2;
    return target.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
  `);
  assert.ok(point, 'the actual browser pointer is over the requested attachment cell');
  const data = { files:[filename], items:[], dragOperationsMask:1 };
  await send('Input.dispatchDragEvent', { type:'dragEnter', ...point, data });
  await send('Input.dispatchDragEvent', { type:'dragOver', ...point, data });
  assert.equal(await evaluate("return cell('a','files').hasAttribute('data-attachment-file-drop');"), true);
  await send('Input.dispatchDragEvent', { type:'drop', ...point, data });
  await wait("typeof release['native-drop.txt'] === 'function'");
  assert.equal(await evaluate("return cell('a','files').hasAttribute('data-attachment-file-drop');"), false);
  assert.deepEqual(await evaluate(`
    return { rejected:drop('b','files','blocked.txt'), sent,
      owner:q('[data-record-row=a] [data-attachment-open]').getAttribute('aria-expanded'),
      other:fieldInput('b','title').value };
  `), { rejected:true, sent:['native-drop.txt'], owner:'true', other:'另外一条草稿' });
  await evaluate("release['native-drop.txt']();");
  await wait("names('a','files').length === 1 && !q('.sd-attachment-panel[aria-busy=true]')");
  await evaluate("drop('a','files','same-cell.txt');");
  await wait("names('a','files').length === 2");
  assert.equal(await evaluate("return q('[data-record-row=a] [data-attachment-open]').getAttribute('aria-expanded');"), 'true');
  await evaluate("drop('b','files','other-cell.txt');");
  await wait("names('b','files').length === 1");
  assert.deepEqual(await evaluate("return [names('a','files'),names('b','files'),fieldInput('b','title').value];"),
    [['native-drop.txt','same-cell.txt'],['other-cell.txt'],'另外一条草稿']);
  await evaluate("drop('a','files','empty.txt','text/plain',[]);");
  await wait("q('[data-attachment-status]')?.textContent.includes('empty.txt') && !q('.sd-attachment-panel[aria-busy=true]')");
  assert.deepEqual(await evaluate(`return [sent.includes('empty.txt'), q('[data-attachment-upload-retry]').hidden, names('a','files')];`),
    [false, true, ['native-drop.txt', 'same-cell.txt']], 'empty files prompt for a new selection and never enter the upload retry queue');
  await evaluate(`
    const transfer = new DataTransfer();
    for (const name of ['retry.txt', 'uploaded.txt']) transfer.items.add(new File(['fixture'], name, { type:'text/plain' }));
    cell('a','files').dispatchEvent(new DragEvent('drop', { dataTransfer:transfer, bubbles:true, cancelable:true }));
  `);
  await wait("q('[data-attachment-status]')?.textContent.includes('retry.txt') && !q('.sd-attachment-panel[aria-busy=true]')");
  assert.deepEqual(await evaluate("return names('a','files');"), ['native-drop.txt','same-cell.txt','uploaded.txt']);
  assert.equal(await evaluate("return q('[data-attachment-upload-retry]')?.hidden === false;"), true);
  await evaluate("q('[data-attachment-upload-retry]').click();");
  await wait("names('a','files').includes('retry.txt') && q('[data-attachment-upload-retry]').hidden");
  assert.deepEqual(await evaluate("return names('a','files');"), ['native-drop.txt','same-cell.txt','uploaded.txt','retry.txt']);
  await evaluate("drop('a','camera','blocked.png','image/png');");
  await wait("q('[data-attachment-status]')?.textContent.includes('移动端拍摄')");
  assert.equal(await evaluate("return sent.includes('blocked.png');"), false);
  await evaluate("drop('a','camera','not-photo.txt');");
  await wait("names('a','camera').length === 1");
  await evaluate("q('[data-attachment-close]').click();");
  assert.equal(await evaluate('return editor.save();'), true);
  assert.equal(await evaluate("return persisted.at(-1).tables[0].records[1].values.title;"), '另外一条草稿');

  await evaluate("drop('b','files','late.txt');");
  await wait("typeof release['late.txt'] === 'function'");
  await evaluate("editor.setEditable(false); release['late.txt']();");
  assert.equal(await evaluate("return !!q('.sd-attachment-panel');"), false);
  await evaluate("editor.setEditable(true);");
  assert.deepEqual(await evaluate("return names('b','files');"), ['other-cell.txt']);
  await evaluate("drop('b','files','stale.txt');");
  await wait("typeof release['stale.txt'] === 'function'");
  await evaluate("fieldInput('b','files').remove(); release['stale.txt']();");
  await wait("q('[data-attachment-status]')?.textContent.includes('位置或编辑权限已改变')");
  await evaluate("q('[data-attachment-close]').click(); await editor.selectView('kanban');");
  await wait("q('[data-card-record=b]')");
  const moved = await evaluate(`
    const transfer = new DataTransfer();
    const card = q('[data-card-record=b]');
    const column = q('[data-drop-field=status][data-drop-value="待办"]');
    card.dispatchEvent(new DragEvent('dragstart',{dataTransfer:transfer,bubbles:true,cancelable:true}));
    column.dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true}));
    return sent;
  `);
  assert.deepEqual(moved, ['native-drop.txt','same-cell.txt','other-cell.txt','retry.txt','uploaded.txt','retry.txt','not-photo.txt','late.txt','stale.txt']);
  await wait("editor.getDocument().tables[0].records[1].values.status === '待办'");
  await evaluate("await editor.selectView('grid');");
  await wait("fieldInput('b','files')");
  assert.deepEqual(await evaluate("return names('b','files');"), ['other-cell.txt']);
  const limit = await evaluate(`
    await editor.save();
    const { SMART_ATTACHMENT_LIMIT } = await import('/core/smart-document-attachment.js');
    sample.tables[0].records[1].values.files = Array.from({length:SMART_ATTACHMENT_LIMIT}, (_, index) => ({
      name:'文件' + index + '.txt', size:7, mime:'text/plain', url:'local-asset:a_f' + index.toString(16).padStart(31,'0'),
    }));
    await reopen(true, { uploadAttachment: file => { sent.push(file.name); } });
    drop('b','files','over-limit.txt');
    return SMART_ATTACHMENT_LIMIT;
  `);
  await wait("q('[data-attachment-status]')?.textContent.includes('数量已达上限')");
  assert.equal(await evaluate("return names('b','files').length;"), limit);
  assert.equal(await evaluate("return sent.includes('over-limit.txt');"), false);

  // Hold a real autosave open after one file succeeds and the other fails.
  await evaluate(`
    window.retryIds = [];
    await reopen(true, {
      autosave:true,
      onSave: async () => { if (!window.resumeSave) await new Promise(resolve => window.resumeSave = resolve); },
      uploadAttachment: async (file, check, {requestId}) => {
        check();
        if (file.name === 'pending.txt' && retryIds.push(requestId) === 1) throw Error('待重试');
        return {name:file.name, mime:file.type, size:file.size, url:'local-asset:a_' + (file.name==='pending.txt'?'a':'b').repeat(32)};
      },
    });
    const transfer = new DataTransfer();
    for (const name of ['ready.txt','pending.txt']) transfer.items.add(new File(['fixture'],name,{type:'text/plain'}));
    cell('a','files').dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true}));
  `);
  await wait("window.resumeSave && q('[data-attachment-upload-retry]')?.hidden === false");
  await evaluate("q('[data-attachment-upload-retry]').click()");
  assert.deepEqual(await evaluate(`return [
    q('[data-attachment-status]').textContent, q('[data-attachment-upload-retry]').hidden,
    retryIds.length, names('a','files').includes('pending.txt'),
  ];`), ['表格正在保存，请稍后重试', false, 1, false]);
  await evaluate('resumeSave()');
  await wait("!editor.isBusy()");
  await evaluate("q('[data-attachment-upload-retry]').click()");
  await wait("names('a','files').includes('pending.txt') && q('[data-attachment-upload-retry]').hidden");
  assert.equal(await evaluate("return retryIds.length===2 && !!retryIds[0] && retryIds[0]===retryIds[1]"),true);
});

test('Chrome releases a document preview when its read access or record detail is lost', {
  skip: !executable, timeout: 30000,
}, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.navigate', { url: host.url }, sessionId);
  const result = await cdp.send('Runtime.evaluate', {
    expression: `(async () => {
      const { mountSmartDocumentHost } = await import('/typed-smart-document.js');
      const { mountSmartDocumentEditor } = await import('/smart-document-editor.js');
      const { mountSmartDocumentViews, renderSmartDocument } = await import('/smart-document-view.js');
      const table = { version: 1, activeTableId: 't', tables: [{ id: 't', title: '计划',
        fields: [{ id: 'title', title: '记录', type: 'text' }, { id: 'files', title: '附件', type: 'attachment' },
          { id: 'emptyFiles', title: '待补附件', type: 'attachment' }],
        records: [{ id: 'a', values: { title: '样例', files: [{ name: '计划.docx',
          mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          url: '/api/projects/p_demo/assets/a_' + '1'.repeat(32) }, { name: '计划.pdf', mime: 'application/pdf',
          url: '/api/projects/p_demo/assets/a_' + '2'.repeat(32) }] } }],
        views: [{ id: 'grid', title: '表格', type: 'grid', options: {} }],
      }] };
      const project = { id: 'p_demo', resources: [{ id: 'r', name: '计划', type: 'smartTable', smartTable: table }] };
      const session = { project, authoritative: project, blocked: false, ready: true, isShared: true,
        writable: false, role: 'reader', status: 'synced', room: { projectId: 'p_demo', clientId: 'reader', token: 'token' } };
      let disposals = 0;
      const documentPreview = { accepts: file => file.name.endsWith('.docx'), captureAccess: () => () => {
        if (session.blocked) throw Error('Session expired');
      }, async read() {
        return { element: document.createElement('div'), dispose() { disposals++; } };
      } };
      const root = document.createElement('div'); document.body.append(root);
      const open = async source => {
        source.querySelector('[data-attachment-open]').click();
        root.querySelector('[data-attachment-preview]').click();
        await Promise.resolve();
        return !!root.querySelector('.sd-attachment-document-scroll:not([hidden])');
      };
      const panelPresent = () => !!root.querySelector('.sd-attachment-panel');
      const typed = mountSmartDocumentHost(root, { session, resourceId: 'r', mountEditor: (container, options) =>
        mountSmartDocumentEditor(container, { ...options, documentPreview }) });
      const emptyHint = '当前为只读，无法上传附件';
      let reader;
      try {
        const gridShowsEmptyHint = root.querySelector('[data-record-row=a]').textContent.includes(emptyHint);
        root.querySelector('[data-action=record-detail][data-record-id=a]').click();
        await new Promise(resolve => requestAnimationFrame(resolve));
        const typedDetailHint = root.querySelector('.sd-record-detail')?.textContent.includes(emptyHint) ?? false;
        root.querySelector('.sd-record-detail [data-action=detail-close]').click();
        await new Promise(resolve => requestAnimationFrame(resolve));
        const typedOpened = await open(root);
        session.blocked = true; session.status = 'expired';
        typed.refresh();
        const typedRevoked = !panelPresent() && disposals === 1;
        typed.destroy();
        session.blocked = false;
        root.innerHTML = renderSmartDocument(table, { tableId: 't', viewId: 'grid', initialRecordId: 'a' });
        reader = mountSmartDocumentViews(root, { documentPreview });
        const detail = root.querySelector('[data-reader-detail]');
        const readerDetailHint = detail.textContent.includes(emptyHint);
        const visibleUploadControls = detail.querySelectorAll('[data-attachment-value],[data-attachment-files]').length;
        const detailOpened = await open(detail);
        const priorDisposals = disposals;
        detail.querySelector('[data-reader-detail-close]').click();
        const detailClosed = !panelPresent() && disposals === priorDisposals + 1;
        const readerOpened = await open(root);
        session.blocked = true;
        reader.refreshAttachmentAccess?.();
        const readerRevoked = !panelPresent() && disposals === priorDisposals + 2;
        session.blocked = false;
        root.querySelector('[data-attachment-open]').click();
        root.querySelector('[data-attachment-preview="1"]').click();
        const fullWindow = root.querySelector('[data-attachment-fullscreen]');
        fullWindow?.click();
        const pdfOpened = !!root.querySelector('[data-attachment-full-window] iframe');
        session.blocked = true;
        reader.refreshAttachmentAccess?.();
        const pdfRevoked = !panelPresent() && document.activeElement === root.querySelector('[data-attachment-open]');
        session.blocked = false;
        let allowed = false;
        documentPreview.canDownload = () => allowed;
        documentPreview.pdfInput = async () => ({ data: new Uint8Array([0]) });
        root.querySelector('[data-attachment-open]').click();
        root.querySelector('[data-attachment-preview="1"]').click();
        const readerOnly = !!root.querySelector('[data-attachment-pdf-fallback]') &&
          !root.querySelector('[data-attachment-index="1"] a[download], .sd-attachment-pdf-viewer a[download], [data-attachment-pdf-switch]');
        allowed = true;
        reader.refreshAttachmentAccess?.();
        const changedAccess = !panelPresent();
        return { gridShowsEmptyHint, typedDetailHint, readerDetailHint, visibleUploadControls,
          typedOpened, typedRevoked, detailOpened, detailClosed, readerOpened, readerRevoked, pdfOpened, pdfRevoked,
          readerOnly, changedAccess };
      } finally { typed.destroy(); reader?.(); root.remove(); }
    })()`, returnByValue: true, awaitPromise: true,
  }, sessionId);
  assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
  assert.deepEqual(result.result.value, {
    gridShowsEmptyHint: false, typedDetailHint: true, readerDetailHint: true, visibleUploadControls: 0,
    typedOpened: true, typedRevoked: true, detailOpened: true, detailClosed: true, readerOpened: true, readerRevoked: true,
    pdfOpened: true, pdfRevoked: true, readerOnly: true, changedAccess: true,
  });
});

test('WPS cloud picker browses verified files and stages a deduplicated multi-selection', {
  skip: !executable, timeout: 60000,
}, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  async function evaluate(body) {
    const result = await send('Runtime.evaluate', { expression: `(async()=>{${body}})()`, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  const wait = async condition => {
    for (let i = 0; i < 100; i++) {
      if (await evaluate(`return Boolean(${condition})`)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail('Cloud picker did not reach ' + condition);
  };
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 690, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: host.url });
  await wait('window.ready');
  await evaluate(`
    const { bindSmartAttachmentControls } = await import('/smart-document-attachment-controls.js');
    const { attachmentCellMarkup } = await import('/smart-document-render.js');
    editor.destroy();
    const root = document.querySelector('#app');
    root.innerHTML = attachmentCellMarkup({ title: '资料', type: 'attachment' },
      [{ name: '已加入.docx', url: 'https://www.kdocs.cn/l/known' }], '', true)
      + attachmentCellMarkup({ title: '照片', type: 'attachment', attachmentSettings: { cameraOnly: true } }, null, '', true)
      + attachmentCellMarkup({ title: '仅查看', type: 'attachment' },
        [{ name: '查看资料.docx', url: 'https://www.kdocs.cn/l/readonly' }]);
    window.q = selector => root.querySelector(selector);
    window.cloudCalls = [];
    window.cloudInputs = [];
    window.resolveSelection = undefined;
    window.selectionAborted = false;
    let authorized = false;
    const file = (fileId, name, driveId = 'mine') => ({ kind: 'file', driveId, fileId, name });
    const recent = file('known', '已加入.docx');
    const next = file('next', '正在处理.pdf');
    const team = file('team-file', '团队报告.docx', 'team');
    const cloud = {
      status: async () => ({ available: !window.cloudUnavailable, authorized }),
      authorize: async () => { authorized = true; return { available: true, authorized }; },
      async list({ signal, ...request }) {
        cloudCalls.push(request);
        if (request.view === 'recent') {
          return request.cursor === 'page2' ? { items: [next] } : { items: [recent], nextCursor: 'page2' };
        }
        if (request.view === 'personal') return { items: [{ kind: 'folder', driveId: 'mine', fileId: 'plans', name: '计划' }] };
        if (request.view === 'shared') {
          if (window.expiredCloudAuthorization) {
            window.expiredCloudAuthorization = false;
            throw Object.assign(Error('WPS 授权已过期'), { code: 'WPS_CLOUD_REAUTHORIZE' });
          }
          return { items: [file('shared', '共享资料.docx')] };
        }
        if (request.view === 'starred') {
          return request.cursor === 'star-page2'
            ? { items: [file('starred-next', '第二页收藏.docx')] }
            : { items: [next, { ...file('starred-denied', '已撤权.pdf'), selectable: false }], nextCursor: 'star-page2' };
        }
        if (request.view === 'frequent') return { items: [team] };
        if (request.view === 'libraries') return { items: [{ kind: 'library', driveId: 'team', name: '项目组' }] };
        if (request.view === 'all') {
          return request.cursor === 'all-page2' ? { items: [team] } : { items: [next], nextCursor: 'all-page2' };
        }
        if (request.parentId === 'reports') return { items: [team, { ...file('restricted','不可添加.docx','team'), selectable: false }] };
        if (request.parentId === 'plans') return { items: [file('next', '正在处理.pdf')] };
        return { items: [{ kind: 'folder', driveId: 'team', fileId: 'reports', name: '报告' }] };
      },
      async select(entries, { signal }) {
        cloudCalls.push({ entries });
        const response = { files: entries.map(({ fileId }) => ({
          name: [recent,next,team].find(item => item.fileId === fileId).name, url: 'https://www.kdocs.cn/l/' + fileId,
        })) };
        if (!window.pauseSelection) return response;
        signal.addEventListener('abort', () => { window.selectionAborted = true; }, { once: true });
        return new Promise(resolve => { window.resolveSelection = () => resolve(response); });
      },
    };
    window.cloudControls = bindSmartAttachmentControls(root, { canEdit: () => true, wpsCloudFiles: cloud });
    root.addEventListener('input', event => {
      if (event.target.matches('[data-attachment-value]')) cloudInputs.push(JSON.parse(event.target.value));
    });
    q('[data-attachment-open]').click();
  `);
  const click = selector => evaluate(`q(${JSON.stringify(selector)}).click();`);
  const view = name => click(`[data-wps-cloud-view="${name}"]`);
  const entries = '[data-wps-cloud-entries]';
  const choose = label => evaluate(`
    [...q('${entries}').querySelectorAll('button')].find(button => button.textContent.trim() === ${JSON.stringify(label)}).click();
  `);
  const panel = '[data-attachment-wps-cloud-picker]';
  assert.deepEqual(await evaluate('return [!!q("[data-attachment-wps-cloud]"), !!q("[data-attachment-cloud]")]'), [true, true]);
  await click('[data-attachment-wps-cloud]');
  await wait('q("[data-wps-cloud-authorize]")?.getClientRects().length');
  await click('[data-wps-cloud-authorize]');
  await wait(`q('${entries}')?.textContent.includes('已加入.docx')`);
  const bounds = await evaluate(`const r=q('${panel}').getBoundingClientRect(); return [r.left >= 0,r.right <= innerWidth,r.bottom <= innerHeight]`);
  assert.deepEqual(bounds, [true, true, true]);
  await choose('已加入.docx');
  await click('[data-wps-cloud-more]');
  await wait(`q('${entries}')?.textContent.includes('正在处理.pdf')`);
  await choose('正在处理.pdf');
  await view('shared');
  await wait(`q('${entries}')?.textContent.includes('共享资料.docx')`);
  await evaluate(`
    const search = q('[data-wps-cloud-search]');
    search.value = '共享';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  `);
  await wait("cloudCalls.some(call => call.view === 'all' && call.query === '共享')");
  await view('starred');
  await wait(`q('${entries}')?.textContent.includes('已撤权.pdf')`);
  assert.deepEqual(await evaluate(`return [...q('${entries}').querySelectorAll('button')].map(button => [button.disabled, button.getAttribute('aria-pressed')])`),
    [[false, 'true'], [true, 'false']]);
  await click('[data-wps-cloud-more]');
  await wait(`q('${entries}')?.textContent.includes('第二页收藏.docx')`);
  assert.deepEqual(await evaluate('return cloudCalls.at(-1)'), { view: 'starred', query: '', cursor: 'star-page2' });
  await view('frequent');
  await wait(`q('${entries}')?.textContent.includes('团队报告.docx')`);
  await view('personal');
  await wait(`q('${entries}')?.textContent.includes('计划')`);
  await choose('计划');
  await wait(`q('${entries}')?.textContent.includes('正在处理.pdf')`);
  assert.equal(await evaluate(`return q('${entries} button').getAttribute('aria-pressed')`), 'true');
  await click('[data-wps-cloud-back]');
  await wait(`q('${entries}')?.textContent.includes('计划')`);
  await view('libraries');
  await wait(`q('${entries}')?.textContent.includes('项目组')`);
  await choose('项目组');
  await wait(`q('${entries}')?.textContent.includes('报告')`);
  await choose('报告');
  await wait(`q('${entries}')?.textContent.includes('团队报告.docx')`);
  assert.equal(await evaluate(`return [...q('${entries}').querySelectorAll('button')].find(button => button.textContent === '不可添加.docx').disabled`), true);
  await evaluate(`
    const search = q('[data-wps-cloud-search]');
    search.value = '报告';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  `);
  await wait(`q('${entries}')?.textContent.includes('正在处理.pdf')`);
  assert.equal(await evaluate(`return q('${entries} button').getAttribute('aria-pressed')`), 'true');
  await click('[data-wps-cloud-more]');
  await wait(`q('${entries}')?.textContent.includes('团队报告.docx')`);
  assert.deepEqual(await evaluate('return cloudCalls.at(-1)'), { view: 'all', query: '报告', cursor: 'all-page2' });
  await choose('团队报告.docx');
  await click('[data-wps-cloud-back]');
  await wait(`q('${entries}')?.textContent.includes('不可添加.docx')`);
  assert.deepEqual(await evaluate('return cloudCalls.at(-1)'), { view: 'folder', query: '', driveId: 'team', parentId: 'reports' });
  await click('[data-wps-cloud-confirm]');
  await wait(`!q('${panel}') && cloudInputs.length === 1`);
  assert.deepEqual(await evaluate('return cloudCalls.at(-1).entries'), [
    { driveId: 'mine', fileId: 'known' }, { driveId: 'mine', fileId: 'next' }, { driveId: 'team', fileId: 'team-file' },
  ]);
  assert.deepEqual(await evaluate('return cloudInputs[0].map(file => file.name)'), ['已加入.docx', '正在处理.pdf', '团队报告.docx']);
  assert.equal(await evaluate('return !!q("[data-attachment-cloud]")'), true);

  await evaluate('window.expiredCloudAuthorization = true; q("[data-attachment-wps-cloud]").click()');
  await wait(`q('${entries}')?.textContent.includes('已加入.docx')`);
  await view('shared');
  await wait('q("[data-wps-cloud-authorize]")?.getClientRects().length && q("[data-wps-cloud-status]").textContent.includes("授权已过期")');
  await click('[data-wps-cloud-authorize]');
  await wait(`q('${entries}')?.textContent.includes('共享资料.docx')`);
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  assert.equal(await evaluate(`return !q('${panel}') && q('.sd-attachment-panel')?.matches(':popover-open')`), true);

  await evaluate('window.pauseSelection = true; q("[data-attachment-wps-cloud]").click()');
  await wait(`q('${entries}')?.textContent.includes('已加入.docx')`);
  await choose('已加入.docx');
  await click('[data-wps-cloud-confirm]');
  await wait('resolveSelection');
  await evaluate('cloudControls.dismiss(); resolveSelection();');
  assert.equal(await evaluate(`return selectionAborted && cloudInputs.length === 1 && !q('${panel}')`), true);

  await evaluate('window.cloudUnavailable = true; q("[data-attachment-open]").click(); q("[data-attachment-wps-cloud]").click();');
  await wait('q("[data-wps-cloud-status]")?.textContent.includes("尚未配置")');
  assert.equal(await evaluate('return q("[data-wps-cloud-authorize]").getClientRects().length'), 0);
  await click('[data-wps-cloud-close]');
  await click('[data-attachment-close]');

  for (const title of ['照片', '仅查看']) {
    await click(`[data-attachment-title="${title}"] [data-attachment-open]`);
    assert.equal(await evaluate('return !!q("[data-attachment-wps-cloud]")'), false);
    await click('[data-attachment-close]');
  }
});

test('Chrome saves a 6 GB MP4 in a shared cell and the project backup restores it', {
  skip: !executable || !process.env.WENSHU_TEST_LARGE_ATTACHMENTS, timeout: 480000,
}, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'wenshu-6gb-field-'));
  const filename = '最大视频.mp4', filePath = path.join(directory, filename), size = 6_000_000_000;
  let app, browser, cdp;
  t.after(async () => {
    try { cdp?.close(); await browser?.dispose(); }
    finally {
      try { await app?.close(); }
      finally { await rm(directory, { recursive:true, force:true }); }
    }
  });

  await writeLargeMp4Fixture(filePath, size);
  const digest = async stream => {
    const hash = createHash('sha256');
    for await (const chunk of stream) hash.update(chunk);
    return hash.digest('hex');
  };
  const checksum = await digest(createReadStream(filePath));
  app = await createApp({ dataDir:path.join(directory, 'data') });
  const origin = 'http://127.0.0.1:' + app.port;
  const post = (route, payload, token) => fetch(origin + route, { method:'POST',
    headers:{ 'Content-Type':'application/json', ...(token ? { Authorization:'Bearer ' + token } : {}) },
    body:JSON.stringify(payload),
  });
  const projectResponse = await post('/api/projects', {
    name:'大附件验收', password:'attachment-editor-123', readerPassword:'attachment-reader-123', nickname:'编辑者',
    resources:[resource], pages:[
      { id:'docs', kind:'smartTable', title:'附件专页', resourceId:'files', blocks:[], createdAt:timestamp, updatedAt:timestamp },
    ],
  });
  assert.equal(projectResponse.status, 201, await projectResponse.clone().text());
  const { project, token } = await projectResponse.json();
  const base = '/api/projects/' + project.id;
  const headers = { Authorization:'Bearer ' + token };
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl, { timeoutMs:180000 });
  const { targetId } = await cdp.send('Target.createTarget', { url:'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten:true });
  const send = (method, args) => cdp.send(method, args, sessionId);
  const evaluate = async body => {
    const result = await send('Runtime.evaluate', { expression:'(async()=>{' + body + '})()', awaitPromise:true, returnByValue:true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const wait = async (condition, timeout = 10000) => {
    const deadline = Date.now() + timeout;
    do {
      if (await evaluate('return Boolean(' + condition + ');')) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    } while (Date.now() < deadline);
    assert.fail(condition + ' · ' + await evaluate('return document.querySelector("[data-attachment-status]")?.textContent ?? "";'));
  };
  const click = selector => evaluate('document.querySelector(' + JSON.stringify(selector) + ').click();');
  await useTestNickname(send, '浏览器验证');
  await send('Page.navigate', { url:origin + '/?project=' + project.id + '#/page/docs' });
  await wait('document.querySelector("#join-form")');
  await evaluate(`
    const form = document.querySelector('#join-form');
    form.elements.role.value = 'editor';
    form.elements.role.dispatchEvent(new Event('change', { bubbles:true }));
    form.elements.password.value = 'attachment-editor-123';
    form.requestSubmit();
  `);
  await wait('document.querySelector("[data-record-row=a] [data-attachment-open]")');
  await click('[data-record-row=a] [data-attachment-open]');
  await evaluate("document.body.insertAdjacentHTML('beforeend','<input id=\"large-file\" type=\"file\">');");
  const { root } = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector', { nodeId:root.nodeId, selector:'#large-file' });
  await send('DOM.setFileInputFiles', { nodeId, files:[filePath] });
  await evaluate(`
    window.attachmentPick = file => {
      const transfer = new DataTransfer();
      transfer.items.add(file);
      const input = document.querySelector('[data-attachment-files]');
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles:true }));
    };
    const original = document.querySelector('#large-file').files[0];
    attachmentPick(new File([original, 'x'], original.name, { type:original.type }));
  `);
  await wait('document.querySelector("[data-attachment-status]")?.textContent.includes("6 GB")');
  await evaluate("attachmentPick(document.querySelector('#large-file').files[0]);");
  await wait('document.querySelector(".sd-attachment-filename")?.textContent === ' + JSON.stringify(filename), 150000);
  await click('[data-attachment-preview]');
  await wait('document.querySelector("[data-attachment-preview-host] video")?.readyState >= 2');
  await evaluate("const video = document.querySelector('[data-attachment-preview-host] video'); video.muted = true; await video.play();");
  await wait('document.querySelector("[data-attachment-preview-host] video")?.currentTime > 0');
  await click('[data-attachment-preview-close]');
  await click('[data-attachment-close]');
  await click('[data-action=save]');
  await wait('document.querySelector(".sd-editor [data-smart-status]")?.textContent.includes("已保存")');
  const snapshot = await fetch(origin + base, { headers });
  assert.equal(snapshot.status, 200);
  const [attachment] = (await snapshot.json()).project.resources[0].smartTable.tables[0].records[0].values.media;
  assert.equal(attachment.name, filename);
  assert.equal(attachment.size, size);
  await send('Page.reload');
  await wait('!window.attachmentPick && document.querySelector("[data-record-row=a] [data-attachment-open]")');
  await click('[data-record-row=a] [data-attachment-open]');
  await wait('document.querySelector(".sd-attachment-filename")?.textContent === ' + JSON.stringify(filename));
  t.diagnostic('Chrome rejected 6 GB + 1 byte, then uploaded, played, saved and reopened the 6 GB file.');

  const archiveResponse = await fetch(origin + base + '/export', { headers });
  assert.equal(archiveResponse.status, 200);
  const archivePath = path.join(directory, 'project.zip');
  await pipeline(archiveResponse.body, createWriteStream(archivePath, { flags:'wx' }));
  const archiveSize = (await stat(archivePath)).size;
  assert.equal(archiveSize, Number(archiveResponse.headers.get('content-length')));
  assert.ok(archiveSize > size, `Unexpected ZIP size: ${archiveSize}`);
  const preflightResponse = await fetch(origin + '/api/project-imports', { method:'POST',
    headers:{ 'Content-Type':'application/zip', 'Content-Length':String(archiveSize) },
    body:createReadStream(archivePath), duplex:'half',
  });
  assert.equal(preflightResponse.status, 201, await preflightResponse.clone().text());
  const preflight = await preflightResponse.json();
  const commit = await post('/api/project-imports/' + preflight.importId + '/commit',
    { name:'大附件恢复', password:'restored-large-attachment', readerPassword:'restored-large-reader', nickname:'测试者' }, preflight.token);
  assert.equal(commit.status, 201, await commit.clone().text());
  const restored = await commit.json();
  const restoredBase = '/api/projects/' + restored.project.id;
  const reader = await post(restoredBase + '/join', { role:'reader', password:'restored-large-reader', nickname:'阅读者' });
  assert.equal(reader.status, 200, await reader.clone().text());
  const restoredAttachment = restored.project.resources[0].smartTable.tables[0].records[0].values.media[0];
  assert.equal(restoredAttachment.size, size);
  assert.match(restoredAttachment.url, new RegExp('^' + restoredBase + '/assets/'));
  const readerHeaders = { Authorization:'Bearer ' + (await reader.json()).token };
  const assetUrl = origin + restoredAttachment.url;
  const head = await fetch(assetUrl, { method:'HEAD', headers:readerHeaders });
  assert.equal(head.headers.get('content-length'), String(size));
  const partial = await fetch(assetUrl, { headers:{ ...readerHeaders, Range:'bytes=5999999999-5999999999' } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-range'), 'bytes 5999999999-5999999999/6000000000');
  assert.deepEqual(Buffer.from(await partial.arrayBuffer()), Buffer.from([0]));
  const download = await fetch(assetUrl + '?download=1', { headers:readerHeaders });
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-disposition'), /^attachment;/);
  assert.equal(await digest(download.body), checksum);
  t.diagnostic('Shared ZIP64 export and restore preserved the saved reference and every byte for a project reader.');
});

test('Chrome attachment settings and multi-file upload survive shared save, reader preview and form submission', {
  skip: !executable, timeout: 60000,
}, async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-attachment-browser-'));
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
      name: '浏览器附件验证', password: 'attachment-editor-123', readerPassword: 'attachment-reader-123', nickname: '编辑者',
      resources: [resource], pages: [
        { id: 'docs', kind: 'smartTable', title: '附件专页', resourceId: 'files', blocks: [] },
        { id: 'reader', title: '附件阅读页', blocks: [{ id: 'block', type: 'smartTable', resourceId: 'files' }] },
      ].map(page => ({ ...page, createdAt: timestamp, updatedAt: timestamp })),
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
  const wait = async condition => {
    for (let tries = 0; tries < 300; tries++) {
      if (await evaluate('return Boolean(' + condition + ')')) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    const attachmentStatus = await evaluate('return document.querySelector("[data-attachment-status]")?.textContent || ""');
    assert.fail('页面未产生预期状态 ' + condition + (attachmentStatus ? ' · ' + attachmentStatus : ''));
  };
  const click = selector => evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
  async function downloadRichFile(role) {
    const downloadPath = path.join(dataDir, 'chrome-downloads-' + role);
    await mkdir(downloadPath);
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath });
    const link = '[data-smart-rich-text-dialog] [data-rich-text-content] a[download]';
    assert.deepEqual(await evaluate('const link = q(' + JSON.stringify(link) + '); return [link.textContent, link.download]'), [richFilename, richFilename]);
    await click(link);
    const bytes = await readCompletedDownload(downloadPath, richFilename, Buffer.byteLength(richFileText));
    assert.equal(bytes.toString('utf8'), richFileText);
  }
  async function join(role) {
    await wait('document.querySelector("#join-form")');
    await evaluate("const form=document.querySelector('#join-form');form.elements.role.value=" + JSON.stringify(role) +
      ";form.elements.role.dispatchEvent(new Event('change',{bubbles:true}));form.elements.password.value='attachment-" + role +
      "-123';form.requestSubmit();");
    await wait('!document.querySelector("#wiki-modal").open && window.WenShu?.state().projectId===' + JSON.stringify(project.project.id));
  }

  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await useTestNickname(send, '浏览器验证');
  await send('Page.navigate', { url: baseURL + '/?project=' + project.project.id + '#/page/docs' });
  await join('editor');
  await wait('document.querySelector("[data-record-row=a] [data-cell-field=media]")');
  await evaluate("window.q = selector=>document.querySelector(selector); window.mediaOpen = field=>q('[data-cell-field='+field+']').closest('[data-attachment-cell]').querySelector('button').click();");
  await evaluate(`window.setTitleDraft = value => {
    const title = q('[data-record-row=a] [data-cell-field=title]');
    title.value = value;
    title.dispatchEvent(new Event('input', { bubbles: true }));
  };
  setTitleDraft('待统一提交的标题');`);
  await click('[data-record-row=a] [data-rich-text-open]');
  await click('.sd-rich-text-insert > summary');
  assert.equal(await evaluate('return q("[data-rich-text-insert=file]")?.textContent.trim() ?? ""'), '本地文件');
  await click('[data-rich-text-insert=file]');
  await evaluate(`window.pickRichFile = (name, content, type) => {
    const input = q('[data-rich-text-local-file]'), data = new DataTransfer();
    data.items.add(new File([content], name, { type }));
    input.files = data.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  pickRichFile('不可上传.svg', '<svg/>', 'image/svg+xml');`);
  await wait('q("[data-rich-text-error]").textContent.includes("不支持")');
  assert.equal(await evaluate('return !!q("[data-rich-text-content] a")'), false);
  await evaluate(`pickRichFile(${JSON.stringify(richFilename)}, ${JSON.stringify(richFileText)}, 'text/plain');`);
  await wait('q("[data-rich-text-content] a[download]")');
  await downloadRichFile('editor');
  let autosaved;
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    const snapshot = await fetch(`${baseURL}/api/projects/${project.project.id}`, { headers: { Authorization: `Bearer ${project.token}` } });
    assert.equal(snapshot.status, 200);
    const { project: durable } = await snapshot.json();
    const values = durable.resources.find(item => item.id === 'files').smartTable.tables[0].records[0].values;
    if (values.notes?.nodes.some(node => node.tag === 'a')) { autosaved = values; break; }
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  assert.ok(autosaved, 'the server stores the rich text while its editor remains open');
  assert.equal(autosaved.title, '样例', 'autosave leaves the ordinary cell draft uncommitted');
  assert.equal(await evaluate('return q("[data-smart-rich-text-dialog]").open && q("[data-record-row=a] [data-cell-field=title]").value === "待统一提交的标题"'), true);
  await evaluate('q("[data-rich-text-content]").focus()');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 's', code: 'KeyS', modifiers: 2, windowsVirtualKeyCode: 83 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 's', code: 'KeyS', modifiers: 2, windowsVirtualKeyCode: 83 });
  await wait('!q("[data-smart-rich-text-dialog]")');
  const afterRichClose = await fetch(`${baseURL}/api/projects/${project.project.id}`, { headers: { Authorization: `Bearer ${project.token}` } });
  assert.equal(afterRichClose.status, 200);
  const { project: durableAfterRichClose } = await afterRichClose.json();
  assert.equal(durableAfterRichClose.resources.find(item => item.id === 'files').smartTable.tables[0].records[0].values.title, '样例', 'Ctrl+S in rich text leaves the ordinary draft intact');
  assert.equal(await evaluate('return q("[data-record-row=a] [data-cell-field=title]").value'), '待统一提交的标题');
  await click('[data-action=field-edit][data-field-id=media]');
  await wait('q("[data-attachment-settings]") && !q("[data-attachment-settings]").hidden');
  assert.deepEqual(await evaluate('return [q("[name=attachmentDisplay]").value,q("[name=attachmentCameraOnly]").checked]'), ['list', false]);
  await evaluate('q("[name=attachmentDisplay]").value="thumbnail";q("[data-panel-form]").requestSubmit();');
  await wait('!q("[data-panel-form]")');

  await evaluate(`window.makeFiles = () => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(${JSON.stringify(png)}), c => c.charCodeAt(0))], "样例.png", {type:"image/png"}));
    data.items.add(new File([${JSON.stringify(pdf)}], "项目.pdf", {type:"application/pdf"}));
    data.items.add(new File([new Uint8Array(12_000_001)], "过大的采购表.xlsx",
      {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
    data.items.add(new File(["invalid"], "错误.pdf", {type:"application/pdf"})); return data;
  };
  window.dropGridFiles = (field, source = makeFiles()) => {
    const cell = q('[data-record-row=a] [data-cell-field='+field+']').closest('td');
    const dragover = new DragEvent("dragover", { bubbles:true, cancelable:true, dataTransfer:source });
    const drop = new DragEvent("drop", { bubbles:true, cancelable:true, dataTransfer:source });
    cell.dispatchEvent(dragover);
    cell.dispatchEvent(drop);
    return [dragover.defaultPrevented, drop.defaultPrevented];
  };
  window.acknowledgedPdf = null;
  window.fetch = ((request) => async (url, options) => {
    const response = await request(url, options);
    if (typeof url === 'string' && options?.method === 'POST' && response.status === 201 &&
        new URL(url, location.origin).searchParams.get('name') === '项目.pdf' && !acknowledgedPdf) {
      acknowledgedPdf = (await response.json()).asset;
      throw new TypeError('上传响应丢失');
    }
    return response;
  })(window.fetch);
  window.directDropOrdinary = dropGridFiles("title");
  window.directDropMedia = dropGridFiles("media");`);
  assert.deepEqual(await evaluate('return [directDropOrdinary, directDropMedia];'), [[true, true], [true, true]]);
  await wait('q("[data-attachment-status]")?.textContent.includes("错误.pdf") && q(".sd-attachment-panel").getAttribute("aria-busy") === "false"');
  assert.match(await evaluate('return q("[data-attachment-status]").textContent'), /过大的采购表\.xlsx · 单个附件不能超过 12 MB/u);
  assert.deepEqual(await evaluate('return JSON.parse(q("[data-cell-field=media]").value).map(file=>file.name)'), ['样例.png']);
  const firstPdf = await evaluate('return acknowledgedPdf;');
  assert.ok(firstPdf?.id, 'the first request already committed to the project attachment library');
  // Each successful batch entry requests an autosave. Starting the next
  // upload during that write would target a disabled input or a stale row.
  const savedAndIdle = 'q(".sd-editor")?.getAttribute("aria-busy")==="false" && q("[data-smart-status]")?.textContent.includes("已保存")';
  await wait(savedAndIdle);
  await click('[data-attachment-upload-retry]');
  await wait('q(".sd-attachment-panel").getAttribute("aria-busy")==="false"');
  assert.deepEqual(await evaluate('return JSON.parse(q("[data-cell-field=media]").value).map(file=>file.name)'), ['样例.png', '项目.pdf']);
  assert.equal(await evaluate('return JSON.parse(q("[data-cell-field=media]").value)[1].url'), firstPdf.url);
  const libraryAfterRetry = await fetch(`${baseURL}/api/projects/${project.project.id}/assets`, {
    headers: { Authorization: `Bearer ${project.token}` },
  });
  assert.equal(libraryAfterRetry.status, 200);
  assert.deepEqual((await libraryAfterRetry.json()).assets.filter(file => file.name === '项目.pdf'), [firstPdf]);
  assert.equal(await evaluate('return q("[data-attachment-panel],.sd-attachment-panel").matches(":popover-open")'), true);
  if (process.env.WENSHU_ATTACHMENT_SCREENSHOT) {
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(process.env.WENSHU_ATTACHMENT_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await click('[data-attachment-preview="0"]');
  await wait('q("[data-attachment-preview-host] img")?.naturalWidth === 1');
  await click('[data-attachment-preview-close]');
  assert.match(await evaluate('return q("[data-attachment-list] li:nth-child(2) a").href'), /download=1$/);
  await wait(savedAndIdle);
  await click('[data-attachment-cloud]');
  await evaluate('q("[data-attachment-link-url]").value="https://example.invalid/demo";q("[data-attachment-link-name]").value="云端规范";');
  await click('[data-attachment-link-add]');
  await click('[data-attachment-close]');
  await wait(savedAndIdle);
  await evaluate('dropGridFiles("camera");');
  await wait('q("[data-attachment-status]")?.textContent.includes("移动端拍摄") && q(".sd-attachment-panel").getAttribute("aria-busy")==="false"');
  assert.deepEqual(await evaluate('return JSON.parse(q("[data-cell-field=camera]").value).map(file=>file.name)'), ['项目.pdf']);
  await click('[data-attachment-close]');
  await wait(savedAndIdle);
  await evaluate(`
    Object.defineProperty(navigator, 'userAgentData', {value:{mobile:true},configurable:true});
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
      canvas.width=canvas.height=32;
      const stream=canvas.captureStream(10);
      window.cameraTrack=stream.getVideoTracks()[0];
      let frame=0;
      const clock=setInterval(()=>{
        if (cameraTrack.readyState==='ended') {clearInterval(clock);return;}
        ctx.fillStyle=frame++ % 2 ? '#4294de' : '#f29a2a';ctx.fillRect(0,0,32,32);
      },25);
      return stream;
    };
    mediaOpen("camera");q("[data-attachment-camera]").click();
  `);
  await wait('q("[data-attachment-camera-preview] video")?.videoWidth === 32');
  await click('[data-attachment-take]');
  await wait('JSON.parse(q("[data-cell-field=camera]").value).some(file=>file.name.startsWith("拍摄-"))');
  assert.equal(await evaluate('return cameraTrack.readyState'), 'ended');
  await click('[data-attachment-close]');
  await click('[data-action=save]');
  await wait('q("[data-smart-status]")?.textContent.includes("已保存")');
  await click('[data-select-view=gallery]');
  await wait('q(".sd-gallery .sd-card-cover")?.naturalWidth === 1');
  await click('[data-select-view=form]');
  await wait('q("[data-record-form]")');
  await evaluate('q("[data-form-field=title]").value="来自表单";q("[data-form-field=media]").closest("[data-attachment-cell]").querySelector("button").click();');
  await click('[data-attachment-project]');
  await wait('q("[data-attachment-library] button")');
  await evaluate('const search=q("[data-attachment-library] input");search.value="项目";search.dispatchEvent(new Event("input",{bubbles:true}));');
  assert.deepEqual(await evaluate('return [...q("[data-attachment-library]").querySelectorAll("button")].map(button=>button.textContent)'), ['项目.pdf', '项目.pdf']);
  await evaluate('[...q("[data-attachment-library]").querySelectorAll("button")].find(button=>button.textContent==="项目.pdf").click();');
  await click('[data-attachment-close]');
  await evaluate('q("[data-record-form]").requestSubmit()');
  await click('[data-action=save]');
  await wait('q("[data-smart-status]")?.textContent.includes("已保存")');
  const saved = await evaluate('return await WenShu.call("project.get")');
  const table = saved.resources.find(item => item.id === 'files').smartTable.tables[0];
  assert.equal(table.records[0].values.title, '待统一提交的标题', 'explicit table save persists the ordinary draft after rich text autosave');
  assert.equal(table.fields[1].attachmentSettings.display, 'thumbnail');
  assert.deepEqual(table.records[0].values.media.map(file => file.name), ['样例.png', '项目.pdf', '云端规范']);
  assert.deepEqual(table.records.find(record => record.values.title === '来自表单').values.media.map(file => file.name), ['项目.pdf']);
  const fileLink = table.records[0].values.notes.nodes.find(node => node.tag === 'a');
  assert.deepEqual(fileLink.children, [richFilename]);
  assert.match(fileLink.href, new RegExp('^/api/projects/' + project.project.id + '/assets/a_[a-f0-9]{32}\\?download=1$'));
  await evaluate('await WenShu.call("ui.dialog.open",{name:"join-project"})');
  await join('reader');
  await wait('!WenShu.state().writable && q("[data-action=export]")');
  await click('[data-select-view=grid]');
  await wait('q("[data-smart-grid]")');
  assert.deepEqual(await evaluate(`
    const cell = q('[data-record-row=a] [data-attachment-open]').closest('td');
    const data = makeFiles();
    const dragover = new DragEvent('dragover', { bubbles:true, cancelable:true, dataTransfer:data });
    const drop = new DragEvent('drop', { bubbles:true, cancelable:true, dataTransfer:data });
    cell.dispatchEvent(dragover); cell.dispatchEvent(drop);
    return [dragover.defaultPrevented, drop.defaultPrevented, Boolean(q('.sd-attachment-panel'))];
  `), [true, true, false]);
  await evaluate('const original=URL.createObjectURL;URL.createObjectURL=blob=>{if(blob.type==="application/zip")window.attachmentZip=blob;return original(blob);};');
  await click('[data-action=export]');
  await click('[data-action=export-attachments]');
  await wait('q("[aria-label=导出为压缩文件]")');
  assert.deepEqual(await evaluate(`return [...q('[aria-label=导出为压缩文件]').querySelectorAll('label')].map(label => [label.textContent.trim(), label.querySelector('input').checked])`),
    [['标题 + 附件名称', true], ['标题', false]]);
  await click('[aria-label=导出为压缩文件] footer [data-action=panel-cancel]');
  assert.equal(await evaluate('return Boolean(window.attachmentZip)'), false, 'cancel never starts the ZIP download');

  await evaluate(`
    window.realAttachmentFetch = window.fetch;
    window.fetch = (request, options) => {
      if (!String(request).includes('/assets/a_')) return realAttachmentFetch(request, options);
      window.attachmentReadStarted = true;
      return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => {
        window.attachmentReadAborted = true;
        reject(options.signal.reason);
      }, { once: true }));
    };
  `);
  await click('[data-action=export]');
  await click('[data-action=export-attachments]');
  await click('[aria-label=导出为压缩文件] button[type=submit]');
  await wait('window.attachmentReadStarted');
  await click('[aria-label=导出为压缩文件] footer [data-action=panel-cancel]');
  await wait('window.attachmentReadAborted');
  await evaluate('window.fetch = window.realAttachmentFetch');
  assert.equal(await evaluate('return Boolean(window.attachmentZip)'), false, 'cancel aborts a pending attachment read');

  await click('[data-action=export]');
  await click('[data-action=export-attachments]');
  await click('[aria-label=导出为压缩文件] button[type=submit]');
  await wait('window.attachmentZip');
  const exported = await evaluate(`
    const { openPortableZip } = await import('/core/portable-archive.js');
    const archive = await openPortableZip(attachmentZip), paths = [...archive.entries.keys()];
    const pdfPath = paths.find(path => path.endsWith('待统一提交的标题_项目.pdf'));
    return { paths, pdf: await (await archive.read(pdfPath)).text(),
      cloud: JSON.parse(await (await archive.read('云文档链接.json')).text()) };
  `);
  assert.equal(exported.pdf, pdf);
  assert.ok(exported.paths.some(name => name.endsWith('待统一提交的标题_样例.png')));
  assert.ok(exported.paths.some(name => name.endsWith('来自表单_项目.pdf')), 'the same attachment can export under both record names');
  assert.equal(exported.cloud[0].url, 'https://example.invalid/demo');

  await evaluate('window.attachmentZip = null');
  await click('[data-action=view-menu][data-view-id=filtered]');
  await click('[data-action=view-export]');
  await click('[data-action=export-attachments]');
  await click('input[name=attachmentNaming][value=record-only]');
  await click('[aria-label=导出为压缩文件] button[type=submit]');
  await wait('window.attachmentZip');
  assert.deepEqual(await evaluate(`
    const { openPortableZip } = await import('/core/portable-archive.js');
    const archive = await openPortableZip(attachmentZip);
    return [...archive.entries.keys()].map(name => name.split('/').at(-1));
  `), ['待统一提交的标题.png', '待统一提交的标题.pdf', '云文档链接.json'], 'the named ZIP omits hidden columns and filtered rows');
  assert.equal(await evaluate('return q("[data-select-view=grid]").getAttribute("aria-current")'), 'true');
  await evaluate('location.hash="/page/reader"');
  await wait('q(".sd-reader [data-record-row=a] [data-attachment-open]")');
  await click('.sd-reader [data-record-row=a] [data-rich-text-open]');
  assert.equal(await evaluate('return !!q("[data-rich-text-insert=file]")'), false);
  await downloadRichFile('reader');
  await click('[data-rich-text-close]');
  await click('.sd-reader [data-record-row=a] [data-attachment-open]');
  await wait('q("[data-attachment-preview]")');
  assert.equal(await evaluate('return !!q("[data-attachment-remove],[data-attachment-local],[data-attachment-cloud]")'), false);
  await click('[data-attachment-preview="0"]');
  await wait('q("[data-attachment-preview-host] img")?.naturalWidth === 1');
  await click('[data-attachment-preview-close]');
  assert.equal(await evaluate(`return !!q('[data-attachment-preview="1"]')`), true, 'a reader can preview the stored PDF');
  await click('[data-attachment-preview="1"]');
  await wait('q("[data-attachment-pdf-position]")?.textContent === "1 / 2"');
  await click('[data-attachment-pdf-switch]');
  const pdfUrl = await evaluate('return q("[data-attachment-preview-host] iframe")?.src || ""');
  assert.match(pdfUrl, new RegExp('/api/projects/' + project.project.id + '/assets/a_[a-f0-9]{32}\\?preview=1$'));
  const preview = await evaluate(`
    const response = await fetch(${JSON.stringify(pdfUrl)}, { headers: { Range: 'bytes=0-3' } });
    return { status: response.status, disposition: response.headers.get('content-disposition')?.split(';')[0], prefix: await response.text() };
  `);
  assert.deepEqual(preview, { status: 206, disposition: 'inline', prefix: '%PDF' });
  const bounds = await evaluate('return q("[data-attachment-pdf]").getBoundingClientRect().toJSON()');
  async function waitForPdfPage(page) {
    for (let attempt = 0; attempt < 30; attempt++) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      const pagePixels = await evaluate(`
        const screenshot = Uint8Array.from(atob(${JSON.stringify(data)}), value => value.charCodeAt(0));
        const image = await createImageBitmap(new Blob([screenshot], { type: 'image/png' }));
        const bounds = ${JSON.stringify(bounds)};
        const canvas = new OffscreenCanvas(Math.floor(bounds.width), Math.floor(bounds.height));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, -Math.floor(bounds.x), -Math.floor(bounds.y));
        const pixels = ctx.getImageData(Math.floor(canvas.width * .5), Math.floor(canvas.height * .47),
          Math.floor(canvas.width * .4), Math.floor(canvas.height * .17)).data;
        let matching = 0;
        for (let index = 0; index < pixels.length; index += 4) {
          const r = pixels[index], g = pixels[index + 1], b = pixels[index + 2];
          if (${page} === 1 ? r > 185 && g < 45 && b > 135 && b < 175 : r < 45 && g > 160 && b > 185) matching++;
        }
        return matching;
      `);
      if (pagePixels > 1000) return Buffer.from(data, 'base64');
      await new Promise(resolve => setTimeout(resolve, 75));
    }
    assert.fail('Chrome did not paint the synthetic PDF page ' + page);
  }
  const firstPage = await waitForPdfPage(1);
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: bounds.x + bounds.width * .65, y: bounds.y + bounds.height * .7, deltaX: 0, deltaY: 1000 });
  const secondPage = await waitForPdfPage(2);
  if (process.env.WENSHU_PDF_SCREENSHOT) {
    await writeFile(process.env.WENSHU_PDF_SCREENSHOT, firstPage);
    await writeFile(process.env.WENSHU_PDF_SCREENSHOT.replace(/\.png$/i, '-page2.png'), secondPage);
  }
  await evaluate(`window.pdfFrame = q('[data-attachment-pdf]');`);
  assert.equal(await evaluate(`return q('[data-attachment-fullscreen]')?.textContent`), '全屏');
  await click('[data-attachment-fullscreen]');
  const expanded = await evaluate(`
    const panel = q('[data-attachment-full-window]');
    const control = panel.querySelector('[data-attachment-fullscreen]');
    const frame = panel.querySelector('[data-attachment-pdf]');
    const bounds = panel.getBoundingClientRect();
    return { full: bounds.left === 0 && bounds.top === 0 && bounds.width === innerWidth && bounds.height === innerHeight,
      sameFrame: frame === window.pdfFrame, readingHeight: frame.clientHeight, expanded: control.getAttribute('aria-pressed'),
      focus: document.activeElement === control, download: panel.querySelector('[data-attachment-preview-host] a[download]')?.download };
  `);
  assert.deepEqual({ ...expanded, readingHeight: expanded.readingHeight > bounds.height }, {
    full: true, sameFrame: true, readingHeight: true, expanded: 'true', focus: true, download: '项目.pdf',
  });
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  assert.deepEqual(await evaluate(`return [Boolean(q('[data-attachment-full-window]')), q('[data-attachment-pdf]') === window.pdfFrame]`), [false, true]);
  await click('[data-attachment-fullscreen]');
  await click('[data-attachment-pdf-switch]');
  await wait('q("[data-attachment-full-window] [data-attachment-pdf-position]")?.textContent === "1 / 2"');
  assert.equal(await evaluate('return !q("[data-attachment-pdf]") && document.activeElement === q("[data-attachment-pdf-switch]")'), true);
  await click('[data-attachment-fullscreen]');
  await click('[data-attachment-preview-close]');
  assert.equal(await evaluate(`return q('[data-attachment-preview-host]').hidden && document.activeElement === q('[data-attachment-preview="1"]')`), true);
  await evaluate(`Object.defineProperty(navigator, 'pdfViewerEnabled', { value: false, configurable: true });`);
  await click('[data-attachment-preview="1"]');
  assert.equal(await evaluate('return q("[data-attachment-preview-host] a[download]")?.download'), '项目.pdf');
  const pageColor = `(() => {
    const canvas = q('[data-attachment-pdf-canvas]');
    return canvas?.width > 1 && !canvas.hidden
      ? Array.from(canvas.getContext('2d').getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data)
      : [];
  })()`;
  await wait(`q('[data-attachment-pdf-position]')?.textContent === '1 / 2' && ${pageColor}[0] > 180`);
  assert.equal(await evaluate(`return Boolean(q('[data-attachment-pdf]'))`), false);
  assert.equal(await evaluate(`return q('[data-attachment-pdf-previous]').disabled`), true);
  await click('[data-attachment-pdf-next]');
  await wait(`q('[data-attachment-pdf-position]')?.textContent === '2 / 2' && ${pageColor}[1] > 150`);
  assert.equal(await evaluate(`return q('[data-attachment-pdf-next]').disabled`), true);
  await click('[data-attachment-fullscreen]');
  assert.equal(await evaluate(`return q('[data-attachment-full-window] [data-attachment-pdf-position]').textContent`), '2 / 2');
  await click('[data-attachment-fullscreen]');
  await click('[data-attachment-pdf-previous]');
  await wait(`q('[data-attachment-pdf-position]')?.textContent === '1 / 2' && ${pageColor}[1] < 80`);
  await evaluate(`window.fallbackCanvas = q('[data-attachment-pdf-canvas]');`);
  await click('[data-attachment-preview-close]');
  assert.equal(await evaluate(`return q('[data-attachment-preview-host]').hidden && fallbackCanvas.width === 0`), true);
});

test('project PDF jumps to entered pages, paginates and zooms with native PDF support available', {
  skip: !executable, timeout: 60000,
}, async t => {
  const source = Buffer.from(pdf);
  const field = '[data-attachment-pdf-position]';
  await verifyAttachmentPreview(t, {
    source, filename:'运单.pdf', mime:'application/pdf', verifyEveryPreview:true,
    previewReady:`document.querySelector('${field}')?.textContent === '1 / 2'`,
    async verifyPreview({ click, evaluate, wait, downloadOriginal, pressKey }) {
      await click('[data-attachment-pdf-bookmarks-toggle]');
      await wait("document.querySelector('[data-attachment-pdf-bookmarks]')?.textContent.includes('未嵌入目录')");
      await click('[data-attachment-pdf-bookmarks-toggle]');
      const zoom = '[data-attachment-pdf-tools]';
      const canvas = '[data-attachment-pdf-canvas]';
      const pageInput = '[data-attachment-pdf-page-input]';
      const editPage = value => evaluate(`
        const input = document.querySelector('${pageInput}');
        input.focus();
        input.value = ${JSON.stringify(value)};
        input.dispatchEvent(new Event('input', { bubbles:true }));
      `);
      assert.equal(await evaluate(`return document.querySelector('${pageInput}')?.value`), '1');
      await editPage('3');
      await pressKey('Enter', 13);
      assert.equal(await evaluate(`return document.querySelector('${field}').textContent`), '1 / 2');
      assert.match(await evaluate(`return document.querySelector('[data-attachment-pdf-status]').textContent`), /1.*2.*页码/u);
      await editPage('01');
      await pressKey('Enter', 13);
      assert.deepEqual(await evaluate(`return [document.querySelector('${pageInput}').value,
        document.querySelector('${pageInput}').hasAttribute('aria-invalid')];`), ['1', false]);
      assert.equal(await evaluate(`return document.querySelector('${zoom} [data-attachment-zoom-value]')?.textContent`), '100%');
      const fitWidth = await evaluate(`return document.querySelector('${canvas}').getBoundingClientRect().width`);
      await click(`${zoom} [data-attachment-zoom-in]`);
      await wait(`document.querySelector('${canvas}').getBoundingClientRect().width >= ${fitWidth * 1.24}`);
      await editPage('2');
      await pressKey('Enter', 13);
      await wait(`document.querySelector('${field}')?.textContent === '2 / 2'`);
      assert.equal(await evaluate(`return document.activeElement === document.querySelector('${pageInput}')`), true);
      assert.equal(await evaluate(`return document.querySelector('${zoom} [data-attachment-zoom-value]').textContent`), '125%');
      assert.deepEqual(await downloadOriginal(), source);
      await click('[data-attachment-pdf-previous]');
      await wait(`document.querySelector('${field}')?.textContent === '1 / 2'`);
      assert.equal(await evaluate(`return document.querySelector('${pageInput}').value`), '1');
      await click(`${zoom} [data-attachment-zoom-reset]`);
      assert.ok(await evaluate(`return Math.abs(document.querySelector('${canvas}').getBoundingClientRect().width - ${fitWidth}) < 1`));
    },
  });
});

test('project PDF finds and rotates across pages in editable and read-only attachment previews', {
  skip: !executable, timeout: 60000,
}, async t => {
  const preview = '.sd-attachment-pdf-viewer';
  const field = '[data-attachment-pdf-position]';
  const searchInput = `${preview} [data-rich-text-find-query]`;
  const matches = `${preview} [data-rich-text-find-count]`;
  await verifyAttachmentPreview(t, {
    source:Buffer.from(makeAttachmentPdf(90)), filename:'检索样本.pdf', mime:'application/pdf', verifyEveryPreview:true,
    previewReady:`document.querySelector('${field}')?.textContent === '1 / 2'`,
    async verifyPreview({ click, evaluate, wait, pointerClick, pressKey, send, downloadOriginal }) {
      const currentRange = `Array.from(CSS.highlights.get('wenshu-pdf-find-current') || [])[0]`;
      const otherRange = `Array.from(CSS.highlights.get('wenshu-pdf-find-other') || [])[0]`;
      await pointerClick(`${preview} [data-rich-text-find-toggle]`);
      async function search(text) {
        await evaluate(`
          const input = document.querySelector('${searchInput}');
          input.value = ${JSON.stringify(text)};
          input.dispatchEvent(new Event('input', { bubbles:true }));
        `);
      }
      async function hasVisibleHighlight(rangeExpression, isCurrent = true) {
        const { data } = await send('Page.captureScreenshot', { format:'png' });
        const [greenMin, greenMax, blueMin, blueMax] = isCurrent ? [190, 220, 125, 165] : [225, 255, 120, 185];
        return evaluate(`
          const range = (${rangeExpression}).getBoundingClientRect();
          const screenshot = Uint8Array.from(atob(${JSON.stringify(data)}), char => char.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([screenshot], {type:'image/png'}));
          const sample = new OffscreenCanvas(Math.ceil(range.width), Math.ceil(range.height));
          const context = sample.getContext('2d');
          context.drawImage(bitmap, -Math.floor(range.x), -Math.floor(range.y));
          const pixels = context.getImageData(0, 0, sample.width, sample.height).data;
          return pixels.some((value, index) => index % 4 === 0 && value >= 245
            && pixels[index + 1] >= ${greenMin} && pixels[index + 1] <= ${greenMax}
            && pixels[index + 2] >= ${blueMin} && pixels[index + 2] <= ${blueMax});
        `);
      }
      await search('cArGo');
      await wait(`document.querySelector('${matches}')?.textContent === '1 / 3'`);
      await wait(`(${currentRange})?.toString() === 'Cargo'`);
      const firstMatch = await evaluate(`return (${currentRange}).getBoundingClientRect().toJSON()`);
      assert.ok(firstMatch.width > 0 && firstMatch.height > 0);
      assert.ok(await hasVisibleHighlight(currentRange), 'the first match is painted over the visible PDF');
      assert.equal(await evaluate(`return (${otherRange})?.toString()`), 'Cargo');
      assert.ok(await evaluate(`return (${otherRange}).getBoundingClientRect().x > ${firstMatch.x}`));
      assert.ok(await hasVisibleHighlight(otherRange, false), 'the other match is also painted in a distinct color');
      await click('[data-attachment-pdf-next]');
      await wait(`document.querySelector('${field}')?.textContent === '2 / 2' && (${otherRange})?.toString() === 'cargo'`);
      assert.equal(await evaluate(`return CSS.highlights.has('wenshu-pdf-find-current')`), false);
      assert.equal(await evaluate(`return document.querySelector('${matches}').textContent`), '1 / 3');
      await click('[data-attachment-pdf-previous]');
      await wait(`document.querySelector('${field}')?.textContent === '1 / 2' && (${currentRange})?.toString() === 'Cargo'`);
      assert.equal(await evaluate(`return (${otherRange})?.toString()`), 'Cargo');
      await click(`${preview} [data-rich-text-find-next]`);
      await wait(`document.querySelector('${matches}')?.textContent === '2 / 3'
        && document.querySelector('${field}')?.textContent === '1 / 2'
        && (${currentRange})?.getBoundingClientRect().x > ${firstMatch.x}`);
      assert.equal(await evaluate(`return (${otherRange})?.toString()`), 'Cargo');
      await click(`${preview} [data-rich-text-find-next]`);
      await wait(`document.querySelector('${matches}')?.textContent === '3 / 3'
        && document.querySelector('${field}')?.textContent === '2 / 2'
        && (${currentRange})?.toString() === 'cargo'`);
      assert.equal(await evaluate(`return document.querySelector('[data-attachment-pdf-page-input]').value`), '2');
      assert.ok(await hasVisibleHighlight(currentRange), 'the match paints in the rotated page');
      assert.equal(await evaluate(`return CSS.highlights.has('wenshu-pdf-find-other')`), false);
      const pageTwoWidth = await evaluate(`return (${currentRange}).getBoundingClientRect().width`);
      await click(`${preview} [data-attachment-zoom-in]`);
      await wait(`(${currentRange})?.getBoundingClientRect().width > ${pageTwoWidth * 1.15}`);
      const canvas = '[data-attachment-pdf-canvas]';
      const landscape = `document.querySelector('${canvas}').width > document.querySelector('${canvas}').height`;
      assert.equal(await evaluate(`return ${landscape}`), false, 'the second page opens with its stored 90 degree rotation');
      await pointerClick('[data-attachment-pdf-rotate-left]');
      await wait(`${landscape} && (${currentRange})?.toString() === 'cargo'`);
      assert.equal(await evaluate(`return document.querySelector('${matches}').textContent`), '3 / 3');
      assert.equal(await evaluate(`return document.querySelector('${preview} [data-attachment-zoom-value]').textContent`), '125%');
      assert.ok(await hasVisibleHighlight(currentRange), 'the same match paints after the user rotates the page');
      await click('[data-attachment-pdf-previous]');
      await wait(`document.querySelector('${field}').textContent === '1 / 2' && !(${landscape})`);
      await click('[data-attachment-pdf-next]');
      await wait(`document.querySelector('${field}').textContent === '2 / 2' && ${landscape}`);
      await pointerClick('[data-attachment-pdf-rotate-right]');
      await wait(`!(${landscape}) && (${currentRange})?.toString() === 'cargo'`);
      assert.deepEqual(await downloadOriginal(), Buffer.from(makeAttachmentPdf(90)));
      await search('not in this file');
      await search('cargo.');
      await wait(`document.querySelector('${matches}')?.textContent === '1 / 1'`);
      await search('not in this file');
      await wait(`document.querySelector('${matches}')?.textContent === '0 / 0'`);
      assert.equal(await evaluate(`return CSS.highlights.has('wenshu-pdf-find-current') || CSS.highlights.has('wenshu-pdf-find-other')`), false);
      await search('cargo');
      await wait(`(${otherRange})?.toString() === 'Cargo'`);
      await pressKey('Escape', 27);
      assert.equal(await evaluate(`return document.querySelector('${preview} [data-rich-text-find-panel]').hidden`), true);
      assert.equal(await evaluate(`return CSS.highlights.has('wenshu-pdf-find-current') || CSS.highlights.has('wenshu-pdf-find-other')`), false);
    },
  });
});

test('PDF reader shows and collapses the nested outline, jumps to pages and a position on the same page', {
  skip: !executable, timeout: 60000,
}, async t => {
  const source = Buffer.from(makeAttachmentPdf(0, true));
  const counter = '[data-attachment-pdf-position]';
  const toggle = '[data-attachment-pdf-bookmarks-toggle]';
  const panel = '[data-attachment-pdf-bookmarks]';
  const viewport = '[data-attachment-pdf-viewport]';
  await verifyAttachmentPreview(t, {
    source, filename:'书签样本.pdf', mime:'application/pdf', disableNativePdf:true, verifyEveryPreview:true, previewWidth:960,
    previewReady:`document.querySelector('${counter}')?.textContent === '1 / 2'`,
    async verifyPreview({ click, evaluate, wait, downloadOriginal }) {
      await wait(`document.querySelectorAll('${panel} li').length === 4`);
      assert.equal(await evaluate(`return document.querySelector('${toggle}')?.getAttribute('aria-expanded')`), 'true');
      assert.deepEqual(await evaluate(`return [...document.querySelectorAll('${panel} li > button:not(.pdf-outline-branch)')].map(node => node.textContent)`),
        ['Page one', 'Part <two>', 'Lower section']);
      assert.equal(await evaluate(`return document.querySelector('${panel} li > span').textContent`), 'External reference');
      assert.equal(await evaluate(`return !!document.querySelector('${panel} a[href], ${panel} two')`), false);
      await click(`${panel} .pdf-outline-branch`);
      assert.equal(await evaluate(`return document.querySelector('${panel} li ul').hidden`), true);
      await click(`${panel} .pdf-outline-branch`);
      assert.equal(await evaluate(`return document.querySelector('${panel} li ul').hidden`), false);
      await click(`${panel} li li:nth-child(1) > button`);
      await wait(`document.querySelector('${counter}').textContent === '2 / 2'`);
      await wait(`document.querySelector('${panel} [aria-current]')?.textContent === 'Part <two>'`);
      assert.equal(await evaluate(`return document.querySelector('[data-attachment-pdf-page-input]').value`), '2');
      const zoom = '[data-attachment-pdf-tools]';
      await click(`${zoom} [data-attachment-zoom-in]`);
      await click(`${zoom} [data-attachment-zoom-in]`);
      await evaluate(`document.querySelector('${viewport}').scrollTop = 0;`);
      await click(`${panel} li li:nth-child(2) > button`);
      await wait(`document.querySelector('${viewport}').scrollTop > 20`);
      assert.equal(await evaluate(`return document.querySelector('${counter}').textContent`), '2 / 2');
      await wait(`document.querySelector('${panel} [aria-current]')?.textContent === 'Lower section'`);
      await click(`${panel} > ul > li:first-child > button:not(.pdf-outline-branch)`);
      await wait(`document.querySelector('${counter}').textContent === '1 / 2'`);
      assert.equal(await evaluate(`return document.querySelector('${zoom} [data-attachment-zoom-value]').textContent`), '150%');
      await click(toggle);
      assert.equal(await evaluate(`return document.querySelector('${panel}').hidden`), true);
      await evaluate(`document.querySelector('.sd-attachment-pdf-viewer').style.width='340px';`);
      await click(toggle);
      await click(`${panel} li li:nth-child(1) > button`);
      await wait(`document.querySelector('${counter}').textContent === '2 / 2' && document.querySelector('${panel}').hidden`);
      assert.deepEqual(await downloadOriginal(), source);
    },
  });
});

for (const [format, mime, mainType] of [
  ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['xltx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.template'],
  ['xlsm', 'application/vnd.ms-excel.sheet.macroenabled.12', 'application/vnd.ms-excel.sheet.macroEnabled'],
  ['xltm', 'application/vnd.ms-excel.template.macroenabled.12', 'application/vnd.ms-excel.template.macroEnabled'],
]) test(`Chrome previews draft, shared-reader and restored local ${format.toUpperCase()} attachments without recalculating cells`, {
  skip: !executable, timeout: 60000,
}, async t => {
  const original = await readFile(new URL('./fixtures/spreadsheet/independent.xlsx', import.meta.url));
  let source = original;
  if (format !== 'xlsx') {
    const entries = await readZipEntries(original);
    const types = Buffer.from(entries.get('[Content_Types].xml')).toString('utf8');
    const variantTypes = types.replace('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml', `${mainType ?? mime}.main+xml`);
    entries.set('[Content_Types].xml', Buffer.from(variantTypes));
    if (mainType) {
      const addPart = (path, closingTag, part) => entries.set(path,
        Buffer.from(Buffer.from(entries.get(path)).toString('utf8').replace(closingTag, part + closingTag)));
      addPart('[Content_Types].xml', '</Types>', '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>'
        + '<Override PartName="/xl/macrosheets/sheet1.xml" ContentType="application/vnd.ms-excel.macrosheet+xml"/>');
      addPart('xl/workbook.xml', '</sheets>', '<sheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
        + ' name="宏工作表" sheetId="3" r:id="rIdMacro"/>');
      addPart('xl/_rels/workbook.xml.rels', '</Relationships>', '<Relationship Id="rIdMacro"'
        + ' Type="http://schemas.microsoft.com/office/2006/relationships/xlMacrosheet" Target="macrosheets/sheet1.xml"/>');
      entries.set('xl/macrosheets/sheet1.xml', Buffer.from('<macrosheet xmlns="http://schemas.microsoft.com/office/excel/2006/main"/>'));
      entries.set('xl/vbaProject.bin', Buffer.from('Inert preview test marker'));
    }
    source = Buffer.from(writeZipEntries(entries));
  }
  await verifyWorkbookAttachment(t, {
    source,
    filename: `独立采购清单.${format}`,
    mime,
    firstCell: '中文 WPS / Excel',
    async verifySheets({ workbook, evaluate, click, filename, downloadOriginal }) {
      assert.equal(await evaluate(`return document.querySelector('${workbook} [aria-selected=true]').textContent`), '说明 表');
      if (mainType) assert.deepEqual(await evaluate(`return [...document.querySelectorAll('${workbook} [data-attachment-sheet]')].map(tab => tab.textContent)`),
        ['采购清单', '说明 表']);
      await click(workbook + ' [data-attachment-sheet="sheet1"]');
      assert.deepEqual(await evaluate(`
        const dialog = document.querySelector('${workbook}');
        const grid = dialog.querySelector('.ws-scroll'), bounds = dialog.getBoundingClientRect();
        return [dialog.textContent.includes('只读'), dialog.querySelector('[data-cell=D2]').textContent,
          dialog.querySelector('[data-cell=E5]').textContent, grid.scrollWidth > grid.clientWidth,
          bounds.left >= 0 && bounds.right <= innerWidth, dialog.querySelector('a[download]').download];
      `), [true, '50.00', '77', true, true, filename]);
      await click(workbook + ' [data-attachment-sheet="sheet2"]');
      assert.deepEqual(await evaluate(`
        const dialog = document.querySelector('${workbook}');
        return [dialog.querySelector('[data-cell=A1]').textContent, dialog.querySelector('[data-cell=B1]').textContent,
          Boolean(dialog.querySelector('.ws-scroll :is(img, [contenteditable], input)'))];
      `), ['<img src=x onerror=alert(1)>', '0', false]);
      if (format !== 'xlsx') assert.deepEqual(await downloadOriginal(), source);
    },
  });
});

test('Chrome previews draft, shared-reader and restored local BIFF8 XLS attachments as read-only workbooks', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { utils, write } = await import('../public/vendor/spreadsheet/xlsx.mjs');
  const book = utils.book_new();
  const purchases = utils.aoa_to_sheet([['物料', '折扣'], ['旧版钢材', 0.125]]);
  purchases.B2.z = '0.0%';
  utils.book_append_sheet(book, purchases, '旧版采购');
  utils.book_append_sheet(book, utils.aoa_to_sheet([['仓库'], ['东区货仓']]), '备件');
  const source = Buffer.from(write(book, { type: 'array', bookType: 'biff8' }));
  await verifyWorkbookAttachment(t, {
    source,
    filename: '旧版采购清单.xls',
    mime: 'application/vnd.ms-excel',
    firstCell: '旧版钢材',
    async verifySheets({ workbook, evaluate, filename }) {
      const before = await evaluate(`
        const dialog = document.querySelector('${workbook}');
        return [dialog.querySelector('[role=tab][aria-selected=true]').textContent,
          dialog.querySelector('[data-cell=B2]').textContent, dialog.textContent.includes('只读'),
          Boolean(dialog.querySelector('.ws-scroll :is([contenteditable], input)')), dialog.querySelector('a[download]').download];
      `);
      assert.deepEqual(before, ['旧版采购', '12.5%', true, false, filename]);
      const after = await evaluate(`
        const dialog = document.querySelector('${workbook}');
        [...dialog.querySelectorAll('[role=tab]')].find(tab => tab.textContent === '备件').click();
        return [dialog.querySelector('[role=tab][aria-selected=true]').textContent,
          dialog.querySelector('[data-cell=A2]').textContent];
      `);
      assert.deepEqual(after, ['备件', '东区货仓']);
    },
  });
});

test('Chrome previews an XLSX attachment of exactly 12 MB and downloads the original', {
  skip: !executable, timeout: 60000,
}, async t => {
  const entries = await readZipEntries(await readFile(new URL('./fixtures/spreadsheet/independent.xlsx', import.meta.url)));
  // Custom XML increases the package size without changing the visible worksheet.
  const metadataPath = 'customXml/item1.xml';
  entries.set(metadataPath, Buffer.from('<metadata></metadata>'));
  const padding = 12_000_000 - writeZipEntries(entries).length;
  entries.set(metadataPath, Buffer.from(`<metadata>${'x'.repeat(padding)}</metadata>`));
  const source = Buffer.from(writeZipEntries(entries));
  assert.equal(source.length, 12_000_000);
  await verifyWorkbookAttachment(t, {
    source, filename:'较大采购清单.xlsx', mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    firstCell:'中文 WPS / Excel',
    async verifySheets({ workbook, evaluate, click, downloadOriginal }) {
      await click(workbook + ' [data-attachment-sheet="sheet1"]');
      assert.equal(await evaluate(`return document.querySelector('${workbook} [data-cell=E5]').textContent`), '77');
      assert.deepEqual(await downloadOriginal(), source);
    },
  });
});

test('Chrome finds displayed cells across virtualized workbook attachment sheets', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { utils, write } = await import('../public/vendor/spreadsheet/xlsx.mjs');
  const book = utils.book_new();
  const stock = utils.aoa_to_sheet([['仓库'], ['样品']]);
  stock.T260 = { t:'s', v:'库存 ABC' };
  stock['!ref'] = 'A1:T260';
  const audit = utils.aoa_to_sheet([['复核'], [0.125]]);
  Object.assign(audit.A2, { f:'1/10', z:'0.0%' });
  audit.B2 = { t:'s', v:'abc 复核' };
  audit['!ref'] = 'A1:B2';
  utils.book_append_sheet(book, stock, '库存');
  utils.book_append_sheet(book, audit, '复核');
  const entries = await readZipEntries(write(book, { type:'array', bookType:'xlsx' }));
  const types = '[Content_Types].xml';
  const xml = new TextDecoder().decode(entries.get(types)).replace(/<Default Extension="bin"[^>]*\/>/u, '');
  entries.set(types, new TextEncoder().encode(xml));
  const source = Buffer.from(writeZipEntries(entries));
  const workbook = '[data-attachment-workbook]';
  await verifyAttachmentPreview(t, {
    source, filename:'库存查找.xlsx', mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    previewReady:`document.querySelector('${workbook} [data-cell=A2]')?.textContent === '样品'`,
    verifyEveryPreview: true,
    async verifyPreview({ evaluate, wait, pointerClick, pressKey, downloadOriginal }) {
      const type = value => evaluate(`
        const input = document.querySelector('[data-workbook-find-query]');
        input.value = ${JSON.stringify(value)};
        input.dispatchEvent(new Event('input', { bubbles:true }));
      `);
      const count = '[data-workbook-find-count]';
      const selected = `${workbook} [data-cell][aria-selected=true]`;
      const match = (address, position) => wait(`document.querySelector('${selected}')?.dataset.cell === '${address}'
        && document.querySelector('${count}')?.textContent === '${position}'`);
      assert.equal(await evaluate(`return document.querySelector('${workbook} [data-cell=T260]') === null`), true);
      await pointerClick('[data-workbook-find-toggle]');
      await type('abc');
      await match('T260', '1 / 1');
      assert.equal(await evaluate(`
        const cell = document.querySelector('${selected}'), grid = cell.closest('.ws-scroll');
        const bounds = grid.getBoundingClientRect(), hit = cell.getBoundingClientRect();
        return grid.scrollLeft > 0 && grid.scrollTop > 0 && hit.bottom <= bounds.bottom && hit.right <= bounds.right;
      `), true);
      await evaluate(`
        const scope = document.querySelector('[data-workbook-find-scope]');
        scope.value = 'workbook';
        scope.dispatchEvent(new Event('change', { bubbles:true }));
        document.querySelector('[data-workbook-find-query]').focus();
      `);
      await match('T260', '1 / 2');
      await pressKey('Enter', 13);
      await match('B2', '2 / 2');
      assert.equal(await evaluate(`return document.querySelector('${workbook} [role=tab][aria-selected=true]').textContent`), '复核');
      await pointerClick('[data-workbook-find-previous]');
      await match('T260', '1 / 2');
      await evaluate("document.querySelector('[data-workbook-find-query]').focus()");
      await type('12.5%');
      await match('A2', '1 / 1');
      assert.equal(await evaluate(`return document.querySelector('${selected}').getAttribute('aria-readonly')`), 'true');
      await type('1/10');
      await wait(`document.querySelector('${count}')?.textContent === '0 / 0' && !document.querySelector('${selected}')`);
      await pressKey('Escape', 27);
      assert.equal(await evaluate(`return document.querySelector('[data-workbook-find-panel]').hidden
        && document.activeElement.matches('[data-workbook-find-toggle]')`), true);
      assert.equal(await evaluate(`
        const shortcut = new KeyboardEvent('keydown', { key:'f', ctrlKey:true, bubbles:true, cancelable:true });
        document.querySelector('${workbook} .ws-scroll').dispatchEvent(shortcut);
        return shortcut.defaultPrevented && document.activeElement.matches('[data-workbook-find-query]');
      `), true);
      await pressKey('Escape', 27);
      if (!(await evaluate(`return document.querySelector('${workbook} a[download]').href.startsWith('blob:')`))) {
        assert.deepEqual(await downloadOriginal(), source);
      }
    },
  });
});

for (const { extension, bookType, mime } of [
  { extension:'xlsx', bookType:'xlsx', mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  { extension:'xls', bookType:'biff8', mime:'application/vnd.ms-excel' },
]) {
  test(`Chrome zooms deeply scrolled ${extension.toUpperCase()} attachments without losing cells or changing the original`, {
    skip: !executable, timeout: 60000,
  }, async t => {
    const { utils, write } = await import('../public/vendor/spreadsheet/xlsx.mjs');
    const book = utils.book_new();
    utils.book_append_sheet(book, utils.aoa_to_sheet(Array.from({ length: 260 }, (_, row) =>
      Array.from({ length: 20 }, (_, column) => `${row + 1}:${column + 1}`))), '库存明细');
    utils.book_append_sheet(book, utils.aoa_to_sheet([['说明']]), '概览');
    let source = Buffer.from(write(book, { type:'array', bookType }));
    if (extension === 'xlsx') {
      const entries = await readZipEntries(source);
      const types = '[Content_Types].xml';
      // This generated XLSX has no binary parts. Drop SheetJS's unused macro-capable default.
      const xml = new TextDecoder().decode(entries.get(types)).replace(/<Default Extension="bin"[^>]*\/>/u, '');
      entries.set(types, new TextEncoder().encode(xml));
      source = Buffer.from(writeZipEntries(entries));
    }
    const workbook = '[data-attachment-workbook]';
    await verifyAttachmentPreview(t, {
      source, mime, filename:`合成库存.${extension}`,
      previewReady:`document.querySelector('${workbook} [data-cell=A2]')?.textContent === '2:1'`,
      verifyEveryPreview: true,
      async verifyPreview({ evaluate, pointerClick, pressKey, downloadOriginal }) {
        const settle = 'await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));';
        const measure = () => evaluate(`
          ${settle}
          const shell = document.querySelector('${workbook}'), grid = shell.querySelector('.ws-scroll');
          const rect = grid.getBoundingClientRect();
          const center = document.elementFromPoint(rect.left + grid.clientWidth / 2, rect.top + grid.clientHeight / 2);
          return { zoom:shell.querySelector('[data-attachment-zoom-value]')?.textContent ?? null,
            center:center?.closest('[data-cell]')?.dataset.cell ?? null,
            sheet:shell.querySelector('[role=tab][aria-selected=true]').textContent,
            full:shell.closest('.sd-attachment-panel').hasAttribute('data-attachment-full-window'),
            editable:Boolean(grid.querySelector('[contenteditable], input')) };
        `);
        await evaluate(`
          document.querySelector('${workbook} .ws-scroll').scrollTo({ left:540, top:3150, behavior:'instant' });
        `);
        const before = await measure();
        assert.match(before.center, /^[A-Z]+\d+$/u);
        assert.equal(before.zoom, '100%');
        for (let step = 0; step < 4; step++) await pointerClick('[data-attachment-zoom-in]');
        assert.deepEqual(await measure(), { ...before, zoom:'200%' }, 'zoom keeps the same center cell while updating the virtualized row range');
        await pointerClick('[data-attachment-fullscreen]');
        const expanded = await measure();
        assert.equal(expanded.full, true);
        assert.equal(expanded.sheet, before.sheet);
        assert.equal(expanded.zoom, '200%');
        assert.match(expanded.center, /^[A-Z]+\d+$/u);
        await pressKey('Escape', 27);
        assert.deepEqual(await measure(), { ...before, zoom:'200%' });
        for (let step = 0; step < 6; step++) await pointerClick('[data-attachment-zoom-out]');
        assert.deepEqual(await measure(), { ...before, zoom:'50%' }, 'zooming out uses logical coordinates for the visible rows');
        await evaluate(`
          const grid = document.querySelector('${workbook} .ws-scroll');
          grid.scrollTo({ top:grid.scrollHeight * 0.72, behavior:'instant' });
        `);
        const scrolled = await measure();
        assert.match(scrolled.center, /^[A-Z]+\d+$/u);
        assert.ok(Number(scrolled.center.match(/\d+$/u)[0]) > Number(before.center.match(/\d+$/u)[0]));
        await pointerClick(`${workbook} [role=tab]:last-child`);
        const otherSheet = await measure();
        assert.deepEqual([otherSheet.zoom, otherSheet.sheet, otherSheet.editable], ['50%', '概览', false]);
        await pointerClick('[data-attachment-zoom-reset]');
        assert.equal((await measure()).zoom, '100%');
        assert.deepEqual(await downloadOriginal(), source);
      },
    });
  });
}

for (const bits of [24, 32]) {
  test(`Chrome uploads and previews a ${bits}-bit BMP, then downloads the unchanged original`, {
    skip: !executable, timeout: 60000,
  }, async t => {
    const source = makeBmpFixture({ bits, topDown:bits === 32 });
    const viewer = '[data-attachment-image-viewer]';
    await verifyAttachmentPreview(t, {
      source, mime:'image/bmp', filename:`验收位图-${bits}.BMP`, verifyEveryPreview:true,
      previewReady:`document.querySelector('${viewer} img')?.naturalWidth === 3`,
      async verifyPreview({ evaluate, pointerClick, pressKey, filename, downloadOriginal }) {
        assert.deepEqual(await evaluate(`
          const viewer = document.querySelector('${viewer}'), img = viewer.querySelector('img');
          return [img.naturalWidth,img.naturalHeight,img.alt,viewer.querySelector('a[download]').download,
            document.querySelector('[data-attachment-preview] img').naturalWidth];
        `), [3,2,filename,filename,3]);
        await pointerClick('[data-attachment-fullscreen]');
        assert.equal(await evaluate(`return Boolean(document.querySelector('[data-attachment-full-window] ${viewer}'));`), true);
        await pressKey('Escape', 27);
        assert.equal(await evaluate(`return Boolean(document.querySelector('${viewer}')) && !document.querySelector('[data-attachment-full-window]');`), true);
        assert.deepEqual(await downloadOriginal(), source);
      },
    });
  });
}

for (const [format, mime, macroMainType] of [
  ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['dotx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.template'],
  ['docm', 'application/vnd.ms-word.document.macroenabled.12', 'application/vnd.ms-word.document.macroEnabled.main+xml'],
  ['dotm', 'application/vnd.ms-word.template.macroenabled.12', 'application/vnd.ms-word.template.macroEnabledTemplate.main+xml'],
]) test(`Chrome previews formatted project ${format.toUpperCase()} attachments while preserving original downloads`, {
  skip: !executable, timeout: 60000,
}, async t => {
  const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const relationship = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const packageRelationship = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const externalImage = 'https://preview.invalid/docx-remote.png';
  const appendix = Array.from({ length: 30 }, (_, index) => `<w:p><w:r><w:t>验收条目 ${index + 1}</w:t></w:r></w:p>`).join('');
  const marker = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
  const source = Buffer.from(writeZipEntries(new Map([
    ['[Content_Types].xml', Buffer.from(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>
      <Override PartName="/word/document.xml" ContentType="${macroMainType ?? mime + '.main+xml'}"/>
      ${macroMainType ? '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>' : ''}
      <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
    </Types>`)],
    ['_rels/.rels', Buffer.from(`<Relationships xmlns="${packageRelationship}">
      <Relationship Id="rId1" Type="${relationship}/officeDocument" Target="word/document.xml"/>
    </Relationships>`)],
    ['word/document.xml', Buffer.from(`<w:document xmlns:w="${word}" xmlns:r="${relationship}"
      xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
      xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
      xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>采购说明</w:t></w:r></w:p>
      <w:p><w:r><w:rPr><w:b/><w:i/></w:rPr><w:t>交付范围</w:t></w:r>
        <w:r><w:t>&lt;span&gt;文字原样&lt;/span&gt;</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
        <w:r><w:t>检查数量</w:t></w:r></w:p>
      <w:tbl><w:tr><w:tc><w:p><w:r><w:t>物料甲</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
      <w:p><w:r><w:drawing><wp:inline><wp:extent cx="914400" cy="914400"/>
        <wp:docPr id="1" name="采购标记" descr="采购标记"/>
        <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
          <pic:pic><pic:blipFill><a:blip r:embed="rIdImage"/></pic:blipFill></pic:pic>
        </a:graphicData></a:graphic></wp:inline></w:drawing></w:r>
        <w:r><w:drawing><wp:inline><wp:extent cx="914400" cy="914400"/>
          <wp:docPr id="2" name="外链图片"/>
          <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
            <pic:pic><pic:blipFill><a:blip r:embed="rIdExternal"/></pic:blipFill></pic:pic>
          </a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>
      ${appendix}
    </w:body></w:document>`)],
    ['word/_rels/document.xml.rels', Buffer.from(`<Relationships xmlns="${packageRelationship}">
      <Relationship Id="rIdNumbering" Type="${relationship}/numbering" Target="numbering.xml"/>
      <Relationship Id="rIdImage" Type="${relationship}/image" Target="media/mark.png"/>
      <Relationship Id="rIdExternal" Type="${relationship}/image" Target="${externalImage}" TargetMode="External"/>
    </Relationships>`)],
    ['word/numbering.xml', Buffer.from(`<w:numbering xmlns:w="${word}">
      <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/>
        <w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum>
      <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
    </w:numbering>`)],
    ['word/media/mark.png', marker],
    ...(macroMainType ? [['word/vbaProject.bin', Buffer.from('Inert preview test marker')]] : []),
  ])));
  const preview = '[data-attachment-preview-host] .attachment-docx-document';
  await verifyAttachmentPreview(t, {
    source, filename: `采购说明.${format}`, mime,
    previewReady: `document.querySelector('${preview} h1')?.textContent === '采购说明'`,
    async verifyPreview({ evaluate, wait, filename, downloadOriginal, pointerClick }) {
      await wait(`document.querySelector('${preview} img')?.naturalWidth === 1`);
      const rendered = await evaluate(`
        const article = document.querySelector('${preview}');
        const formattedText = [...article.querySelectorAll('strong, em, span')]
          .find(node => node.textContent === '交付范围' && getComputedStyle(node).fontStyle === 'italic');
        const previewHost = article.closest('[data-attachment-preview-host]');
        const dialog = previewHost.closest('.sd-attachment-panel');
        const bounds = dialog.getBoundingClientRect();
        const scroller = article.closest('.sd-attachment-document-scroll');
        scroller.scrollTop = scroller.scrollHeight;
        return {
          boldAndItalic: Boolean(formattedText && Number(getComputedStyle(formattedText).fontWeight) >= 700),
          literalText: article.textContent.includes('<span>文字原样</span>'),
          bullet: article.querySelector('ul li')?.textContent.trim(),
          cell: article.querySelector('td')?.textContent,
          imageCount: article.querySelectorAll('img').length,
          localImage: article.querySelector('img').src.startsWith('blob:'),
          externalRequests: performance.getEntriesByName(${JSON.stringify(externalImage)}).length,
          editable: Boolean(article.querySelector('input, [contenteditable], iframe')),
          withinViewport: bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight,
          canScroll: scroller.scrollTop > 0,
          readOnly: previewHost.textContent.includes('只读'),
          downloadName: previewHost.querySelector('a[download]')?.download,
        };
      `);
      assert.deepEqual(rendered, {
        boldAndItalic: true, literalText: true, bullet: '检查数量', cell: '物料甲',
        imageCount: 1, localImage: true, externalRequests: 0, editable: false,
        withinViewport: true, canScroll: true, readOnly: true, downloadName: filename,
      });
      if (format !== 'docx') {
        await pointerClick('[data-rich-text-find-toggle]');
        const match = await evaluate(`
          const query = document.querySelector('[data-rich-text-find-query]');
          query.value = '物料甲';
          query.dispatchEvent(new Event('input', { bubbles: true }));
          return document.querySelector('[data-rich-text-find-count]').textContent;
        `);
        assert.equal(match, '1 / 1');
        await pointerClick('[data-rich-text-find-close]');
      }
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview: true,
  });
});

test('Chrome renders both pages of an OFD with unembedded Latin and Chinese text', {
  skip: !executable, timeout: 90000,
}, async t => {
  const source = Buffer.from(makeOfdFixture());
  const canvas = '[data-attachment-ofd] canvas';
  const position = '[data-attachment-page-position]';
  await verifyAttachmentPreview(t, {
    source, filename: '合成公文.ofd', mime: 'application/ofd', inputMime: 'application/zip',
    previewReady: `document.querySelector('${canvas}')`, verifyEveryPreview: true,
    async verifyPreview({ evaluate, wait, click, pointerClick, downloadOriginal }) {
      async function assertPage(index, color) {
        await wait(`document.querySelector('${position}')?.textContent.trim() === '${index} / 2'`);
        const pixels = await evaluate(`
          const canvas = document.querySelector('${canvas}');
          const ctx = canvas.getContext('2d');
          const darkPixels = y => {
            const rgba = ctx.getImageData(37, y, 165, 42).data;
            let count = 0;
            for (let i = 0; i < rgba.length; i += 4) {
              if (rgba[i] < 100 && rgba[i + 1] < 100 && rgba[i + 2] < 100) count++;
            }
            return count;
          };
          return {
            label: canvas.getAttribute('aria-label'),
            mark: [...ctx.getImageData(55, 55, 1, 1).data],
            latin: darkPixels(112),
            chinese: darkPixels(179),
          };
        `);
        assert.equal(pixels.label, `OFD 第 ${index} 页`);
        assert.deepEqual(pixels.mark, [...color, 255]);
        assert.ok(pixels.latin > 20, 'unembedded Latin text paints dark pixels');
        assert.ok(pixels.chinese > 80, 'unembedded Chinese text paints dark pixels');
      }
      await assertPage(1, [220, 40, 40]);
      await zoomAttachmentPreview({ evaluate, pointerClick }, canvas);
      await pointerClick('[data-attachment-fullscreen]');
      assert.equal(await evaluate('return document.querySelector("[data-attachment-fullscreen]").getAttribute("aria-pressed")'), 'true');
      await pointerClick('[data-attachment-fullscreen]');
      await click('[data-attachment-page-next]');
      await assertPage(2, [40, 150, 80]);
      await click('[data-attachment-page-previous]');
      await assertPage(1, [220, 40, 40]);
      assert.deepEqual(await downloadOriginal(), source);
    },
  });
});

test('Chrome pages a project DOCX at authored breaks and downloads the unchanged original', {
  skip: !executable, timeout: 60000,
}, async t => {
  const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pack = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const source = Buffer.from(writeZipEntries(new Map([
    ['[Content_Types].xml', Buffer.from(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="png" ContentType="image/png"/>
      <Override PartName="/word/document.xml" ContentType="${mime}.main+xml"/>
    </Types>`)],
    ['_rels/.rels', Buffer.from(`<Relationships xmlns="${pack}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="word/document.xml"/></Relationships>`)],
    ['word/document.xml', Buffer.from(`<w:document xmlns:w="${word}" xmlns:r="${rel}"
      xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
      xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一页标题</w:t></w:r></w:p>
      <w:p><w:r><w:t>核对项甲</w:t></w:r></w:p>
      ${Array.from({ length: 32 }, (_, index) => `<w:p><w:r><w:t>采购审批明细第 ${index + 1} 项</w:t></w:r></w:p>`).join('')}
      <w:p><w:r><w:rPr><w:b/><w:i/></w:rPr><w:t>断页前正文</w:t><w:br w:type="page"/><w:t>断页后正文</w:t></w:r></w:p>
      <w:p><w:r><w:t>同页第一行</w:t><w:br/><w:t>同页第二行</w:t>
        <w:drawing><wp:inline><wp:extent cx="914400" cy="914400"/><wp:docPr id="1" name="物料标记" descr="物料标记"/>
          <a:graphic><a:graphicData><a:blip r:embed="rIdMark"/></a:graphicData></a:graphic>
        </wp:inline></w:drawing>
      </w:r></w:p>
      <w:p><w:pPr><w:pageBreakBefore/></w:pPr><w:r><w:t>段前分页正文</w:t></w:r></w:p>
      <w:tbl><w:tr><w:tc><w:p><w:r><w:t>第三页单元格</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
      <w:p><w:r><w:t>核对项乙</w:t></w:r></w:p>
    </w:body></w:document>`)],
    ['word/_rels/document.xml.rels', Buffer.from(`<Relationships xmlns="${pack}"><Relationship Id="rIdMark" Type="${rel}/image" Target="media/mark.png"/></Relationships>`)],
    ['word/media/mark.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64')],
  ])));
  const contents = '[data-attachment-preview-host] .sd-attachment-document-scroll';
  const page = contents + ' [data-docx-page]:not([hidden])';
  const first = '[data-attachment-page-previous]', next = '[data-attachment-page-next]';
  const position = '[data-attachment-page-position]';
  await verifyAttachmentPreview(t, {
    source, filename: '分三页的采购说明.docx', mime,
    previewReady: `document.querySelector('${contents} h1')?.textContent === '第一页标题'`,
    async verifyPreview({ evaluate, wait, pointerClick, pressKey, downloadOriginal }) {
      const progress = () => evaluate(`return document.querySelector('${position}')?.textContent.trim()`);
      const text = () => evaluate(`return document.querySelector('${page}').innerText`);
      assert.equal(await progress(), '1 / 3');
      assert.match(await text(), /第一页标题[\s\S]*断页前正文/u);
      assert.doesNotMatch(await text(), /断页后正文|段前分页正文/u);
      assert.deepEqual(await evaluate(`
        const panel = document.querySelector('${page}').closest('.sd-attachment-panel').getBoundingClientRect();
        return [document.querySelector('${first}').disabled, document.querySelector('${next}').disabled,
          panel.left >= 0 && panel.right <= innerWidth && panel.top >= 0 && panel.bottom <= innerHeight];
      `), [true, false, true]);
      await pressKey('PageDown', 34);
      await wait(`document.querySelector('${page} img')?.naturalWidth === 1`);
      assert.equal(await progress(), '2 / 3');
      assert.match(await text(), /断页后正文[\s\S]*同页第一行[\s\S]*同页第二行/u);
      assert.doesNotMatch(await text(), /第一页标题|断页前正文|段前分页正文/u);
      assert.deepEqual(await evaluate(`
        const root = document.querySelector('${page}');
        const run = [...root.querySelectorAll('span')].find(span => span.textContent === '断页后正文');
        return [root.querySelectorAll('br').length, root.querySelector('img').alt,
          Number(getComputedStyle(run).fontWeight), getComputedStyle(run).fontStyle,
          Boolean(root.querySelector('[contenteditable], input, iframe'))];
      `), [1, '物料标记', 700, 'italic', false]);
      await pointerClick(next);
      assert.equal(await progress(), '3 / 3');
      assert.match(await text(), /段前分页正文[\s\S]*第三页单元格/u);
      assert.doesNotMatch(await text(), /第一页标题|断页后正文/u);
      assert.equal(await evaluate(`return document.activeElement.matches('${first}') && document.querySelector('${next}').disabled`), true);
      await pressKey('PageDown', 34);
      assert.equal(await progress(), '3 / 3');
      await pressKey('Home', 36);
      assert.equal(await progress(), '1 / 3');
      await pressKey('End', 35);
      assert.equal(await progress(), '3 / 3');
      await pointerClick(first);
      assert.equal(await progress(), '2 / 3');
      await pressKey('Home', 36);
      await evaluate(`document.querySelector('${contents}').scrollTop = 240;`);
      const firstPageView = await zoomAttachmentPreview({ evaluate, pointerClick }, page);
      assert.ok(firstPageView.before.scrollTop > 0, 'the long page starts with an interior scroll position');
      assert.ok(firstPageView.after.scrollTop > 0, 'zooming preserves the interior scroll position');
      assert.ok(Math.abs(firstPageView.before.centerY - firstPageView.after.centerY) < 0.05,
        'zooming keeps roughly the same content at the vertical center');
      assert.equal(await evaluate(`
        const viewport = document.querySelector('${contents}');
        const page = document.querySelector('${page}');
        viewport.scrollLeft = 0;
        const origin = page.getBoundingClientRect().left;
        viewport.scrollLeft = viewport.scrollWidth;
        return viewport.scrollLeft > 0 && page.getBoundingClientRect().left < origin;
      `), true, 'the enlarged page can be scrolled horizontally');
      await pointerClick(next);
      assert.equal(await progress(), '2 / 3');
      assert.equal((await attachmentPreviewGeometry(evaluate, page)).zoom, firstPageView.after.zoom);
      await pointerClick('[data-attachment-fullscreen]');
      assert.deepEqual(await evaluate(`
        const panel = document.querySelector('[data-attachment-full-window]');
        const bounds = panel.getBoundingClientRect();
        const button = panel.querySelector('[data-attachment-fullscreen]');
        return [innerWidth, bounds.left, bounds.top, bounds.right === innerWidth,
          bounds.bottom === innerHeight, button.getAttribute('aria-pressed')];
      `), [375, 0, 0, true, true, 'true']);
      await pointerClick('[data-rich-text-find-toggle]');
      await evaluate(`
        const query = document.querySelector('[data-rich-text-find-query]');
        query.value = '核对项';
        query.dispatchEvent(new Event('input', { bubbles: true }));
      `);
      const matches = () => evaluate(`return document.querySelector('[data-rich-text-find-count]').textContent`);
      assert.equal(await matches(), '1 / 2');
      assert.equal(await progress(), '1 / 3');
      assert.match(await text(), /核对项甲/u);
      await pointerClick('[data-rich-text-find-next]');
      assert.equal(await matches(), '2 / 2');
      assert.equal(await progress(), '3 / 3');
      assert.match(await text(), /核对项乙/u);
      await pressKey('Escape', 27);
      assert.equal(await evaluate(`
        return document.querySelector('[data-rich-text-find-panel]').hidden
          && document.activeElement.matches('[data-rich-text-find-toggle]')
          && !!document.querySelector('[data-attachment-full-window]')
          && !!document.querySelector('${page}');
      `), true);
      await pressKey('Escape', 27);
      assert.deepEqual(await evaluate(`
        const panel = document.querySelector('${page}').closest('.sd-attachment-panel');
        const bounds = panel.getBoundingClientRect();
        const button = panel.querySelector('[data-attachment-fullscreen]');
        return [!panel.hasAttribute('data-attachment-full-window'), bounds.left > 0,
          bounds.right < innerWidth, button.getAttribute('aria-pressed'), document.activeElement === button];
      `), [true, true, true, 'false', true]);
      assert.equal(await progress(), '3 / 3');
      assert.equal((await attachmentPreviewGeometry(evaluate, page)).zoom, firstPageView.after.zoom);
      assert.equal(await evaluate(`return Boolean(document.querySelector('${page} [contenteditable]'))`), false);
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview: true,
  });
});

for (const [format, mime, large, macroMainType] of [
  ['PPTX', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ['PPSX', 'application/vnd.openxmlformats-officedocument.presentationml.slideshow'],
  ['POTX', 'application/vnd.openxmlformats-officedocument.presentationml.template'],
  ['PPTM', 'application/vnd.ms-powerpoint.presentation.macroenabled.12', false, 'application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml'],
  ['PPSM', 'application/vnd.ms-powerpoint.slideshow.macroenabled.12', false, 'application/vnd.ms-powerpoint.slideshow.macroEnabled.main+xml'],
  ['POTM', 'application/vnd.ms-powerpoint.template.macroenabled.12', false, 'application/vnd.ms-powerpoint.template.macroEnabled.main+xml'],
  ['PPTX', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', true],
]) test(`Chrome previews ${large ? 'large ' : ''}project ${format} attachments in presentation order without changing the original`, {
  skip: !executable, timeout: 60000,
}, async t => {
  const presentation = 'http://schemas.openxmlformats.org/presentationml/2006/main';
  const drawing = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  const relationship = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const packageRelationship = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const externalImage = 'https://preview.invalid/pptx-remote.png';
  const picture = (id, relationshipId, x, name) => `<p:pic>
    <p:nvPicPr><p:cNvPr id="${id}" name="${name}" descr="${name}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
    <p:blipFill><a:blip r:embed="${relationshipId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
    <p:spPr><a:xfrm><a:off x="${x}" y="2286000"/><a:ext cx="914400" cy="914400"/></a:xfrm>
      <a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
  </p:pic>`;
  const slide = (title, content = '') => `<p:sld xmlns:p="${presentation}" xmlns:a="${drawing}" xmlns:r="${relationship}">
    <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="标题"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="609600" y="609600"/><a:ext cx="7620000" cy="1219200"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>
        <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="3000" b="1">
          <a:solidFill><a:srgbClr val="245E9A"/></a:solidFill></a:rPr><a:t>${title}</a:t></a:r></a:p></p:txBody>
      </p:sp>${content}
    </p:spTree></p:cSld>
  </p:sld>`;
  const extraSlides = large ? Array.from({ length: 22 }, (_, index) => index + 10) : [];
  const source = Buffer.from(writeZipEntries(new Map([
    ['[Content_Types].xml', Buffer.from(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>
      <Override PartName="/ppt/presentation.xml" ContentType="${macroMainType ?? mime + '.main+xml'}"/>
      ${macroMainType ? '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>' : ''}
      <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
      <Override PartName="/ppt/slides/slide9.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
      ${extraSlides.map(id => `<Override PartName="/ppt/slides/slide${id}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}
    </Types>`)],
    ['_rels/.rels', Buffer.from(`<Relationships xmlns="${packageRelationship}">
      <Relationship Id="rId1" Type="${relationship}/officeDocument" Target="ppt/presentation.xml"/>
    </Relationships>`)],
    ['ppt/presentation.xml', Buffer.from(`<p:presentation xmlns:p="${presentation}" xmlns:r="${relationship}">
      <p:sldIdLst><p:sldId id="256" r:id="rId9"/><p:sldId id="257" r:id="rId1"/>${extraSlides.map(id => `<p:sldId id="${248 + id}" r:id="rId${id}"/>`).join('')}</p:sldIdLst>
      <p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/>
    </p:presentation>`)],
    ['ppt/_rels/presentation.xml.rels', Buffer.from(`<Relationships xmlns="${packageRelationship}">
      <Relationship Id="rId1" Type="${relationship}/slide" Target="slides/slide1.xml"/>
      <Relationship Id="rId9" Type="${relationship}/slide" Target="slides/slide9.xml"/>
      ${extraSlides.map(id => `<Relationship Id="rId${id}" Type="${relationship}/slide" Target="slides/slide${id}.xml"/>`).join('')}
    </Relationships>`)],
    ['ppt/slides/slide1.xml', Buffer.from(slide('交付验收'))],
    ['ppt/slides/slide9.xml', Buffer.from(slide('采购进度', picture(3, 'rIdImage', 1219200, '进度标记')
      + picture(4, 'rIdExternal', 3048000, '外链图片')))],
    ['ppt/slides/_rels/slide9.xml.rels', Buffer.from(`<Relationships xmlns="${packageRelationship}">
      <Relationship Id="rIdImage" Type="${relationship}/image" Target="../media/mark.png"/>
      <Relationship Id="rIdExternal" Type="${relationship}/image" Target="${externalImage}" TargetMode="External"/>
    </Relationships>`)],
    ['ppt/media/mark.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64')],
    ...extraSlides.map(id => [`ppt/slides/slide${id}.xml`, Buffer.from(slide(`附页 ${id - 7}`))]),
    ...(large ? [['ppt/media/embedded-video.mp4', Buffer.alloc(12_000_000, 17)]] : []),
    ...(macroMainType ? [['ppt/vbaProject.bin', Buffer.from('Inert preview test marker')]] : []),
  ])));
  const slideSelector = '[data-attachment-preview-host] .attachment-pptx-document .attachment-pptx-slide';
  const previous = '[data-attachment-slide-previous]', next = '[data-attachment-slide-next]';
  const position = '[data-attachment-slide-position]';
  const firstSlide = `document.querySelector('${slideSelector}')?.textContent.includes('采购进度')`;
  await verifyAttachmentPreview(t, {
    source, filename: `采购进度.${format.toLowerCase()}`, mime, previewReady: firstSlide,
    async verifyPreview({ evaluate, wait, pointerClick, pressKey, filename, downloadOriginal }) {
      await wait(`document.querySelector('${slideSelector} img')?.naturalWidth === 1`);
      if (large) {
        const timing = await evaluate(`
          const media = performance.getEntriesByType('resource').filter(item => /\\/assets\\/a_[a-f0-9]{32}$/u.test(item.name));
          return { previewBytes:media.reduce((total, item) => total + item.decodedBodySize, 0),
            local:new URLSearchParams(location.search).has('local'),
            matches:media.map(item => [item.responseStatus, item.decodedBodySize]) };
        `);
        const { previewBytes, local } = timing;
        assert.ok(local ? timing.matches.length === 0 : previewBytes < 100_000
          && timing.matches.some(([status, bytes]) => status === 206 && bytes > 0) && timing.matches.length <= 8,
          'shared preview reads only the needed ranges and local preview needs no asset request: ' + JSON.stringify(timing));
      }
      const state = () => evaluate(`
        const slides = document.querySelectorAll('${slideSelector}');
        return { text: [...slides].map(slide => slide.textContent.trim()),
          position: document.querySelector('${position}').textContent.match(/\\d+/g),
          previousDisabled: document.querySelector('${previous}').disabled,
          nextDisabled: document.querySelector('${next}').disabled };
      `);
      const rendered = await evaluate(`
        const slide = document.querySelector('${slideSelector}');
        const text = [...slide.querySelectorAll('span')].find(node => node.textContent === '采购进度');
        const previewHost = slide.closest('[data-attachment-preview-host]');
        const picture = slide.querySelector('img');
        const pictureBounds = picture.getBoundingClientRect();
        const bounds = previewHost.closest('.sd-attachment-panel').getBoundingClientRect();
        const size = slide.getBoundingClientRect();
        return {
          bold: Number(text && getComputedStyle(text).fontWeight) >= 700,
          color: text && getComputedStyle(text).color,
          embeddedImage: picture.src.startsWith('blob:'),
          imageFits: pictureBounds.width > 0 && pictureBounds.height > 0 && pictureBounds.left >= size.left
            && pictureBounds.right <= size.right && pictureBounds.top >= size.top && pictureBounds.bottom <= size.bottom,
          imageCount: slide.querySelectorAll('img').length,
          externalRequests: performance.getEntriesByName(${JSON.stringify(externalImage)}).length,
          editable: Boolean(slide.querySelector('input, [contenteditable], iframe')),
          withinViewport: bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight,
          widescreenSlide: Math.abs(size.width / size.height - 16 / 9) < 0.01,
          readOnly: previewHost.textContent.includes('只读'),
          downloadName: previewHost.querySelector('a[download]')?.download,
        };
      `);
      assert.deepEqual(rendered, {
        bold: true, color: 'rgb(36, 94, 154)', embeddedImage: true, imageFits: true, imageCount: 1,
        externalRequests: 0, editable: false, withinViewport: true, widescreenSlide: true, readOnly: true, downloadName: filename,
      });
      const thumbnails = '[data-attachment-slide-thumbnails]';
      const thumbnailToggle = '[data-attachment-slide-thumbnails-toggle]';
      const thumb = index => `${thumbnails} [data-attachment-slide-thumbnail="${index}"]`;
      if (large) {
        const count = 2 + extraSlides.length;
        const preview = index => `${thumb(index)} .attachment-pptx-slide`;
        await pointerClick(thumbnailToggle);
        await wait(`document.querySelector('${preview(0)}')`);
        assert.equal(await evaluate(`return document.querySelectorAll('${thumbnails} button').length`), count);
        assert.equal(await evaluate(`return Boolean(document.querySelector('${preview(count - 1)}'))`), false);
        await evaluate(`document.querySelector('${thumb(0)}').focus()`);
        await pressKey('End', 35);
        await wait(`document.querySelector('${preview(count - 1)}') && !document.querySelector('${preview(0)}')`);
        assert.deepEqual(await state(), { text:[`附页 ${count}`], position:[String(count), String(count)], previousDisabled:false, nextDisabled:true });
        assert.equal(await evaluate(`return document.activeElement.matches('${thumb(count - 1)}')`), true);
        await pointerClick(thumbnailToggle);
        assert.equal(await evaluate(`return document.querySelectorAll('${thumbnails} .attachment-pptx-slide').length`), 0);
        assert.deepEqual(await downloadOriginal(), source);
        return;
      }
      const first = { text: ['采购进度'], position: ['1', '2'], previousDisabled: true, nextDisabled: false };
      const last = { text: ['交付验收'], position: ['2', '2'], previousDisabled: false, nextDisabled: true };
      assert.deepEqual(await state(), first);
      assert.equal(await evaluate('return document.activeElement.matches("[data-attachment-preview-close]")'), true);
      await pressKey('ArrowRight', 39);
      assert.deepEqual(await state(), last, 'arrow navigation works immediately after opening the preview');
      await pressKey('ArrowLeft', 37);
      assert.deepEqual(await state(), first);
      await pointerClick(next);
      assert.deepEqual(await state(), last);
      await evaluate(`document.querySelector('${previous}').focus();`);
      await pressKey('ArrowRight', 39);
      assert.deepEqual(await state(), last, 'ArrowRight stops on the last slide');
      await pressKey('ArrowLeft', 37);
      assert.deepEqual(await state(), first);
      await evaluate(`document.querySelector('${next}').focus();`);
      await pressKey('ArrowLeft', 37);
      assert.deepEqual(await state(), first, 'ArrowLeft stops on the first slide');
      assert.equal(await evaluate(`return document.querySelector('${thumbnails}')?.hidden`), true);
      assert.equal(await evaluate(`return document.querySelector('${thumbnails}')?.childElementCount`), 0);
      await pointerClick(thumbnailToggle);
      await wait(`document.querySelector('${thumbnails} .attachment-pptx-slide') !== null`);
      assert.deepEqual(await evaluate(`return [...document.querySelectorAll('${thumbnails} button')].map(button =>
        [button.getAttribute('aria-label'), button.getAttribute('aria-current'), button.tabIndex])`),
      [['第 1 页', 'page', 0], ['第 2 页', null, -1]]);
      await pointerClick(thumb(1));
      assert.deepEqual(await state(), last);
      assert.equal(await evaluate(`return document.querySelector('${thumbnails} [aria-current=page]').getAttribute('aria-label')`), '第 2 页');
      await pressKey('Home', 36);
      assert.deepEqual(await state(), first);
      await pointerClick('[data-attachment-fullscreen]');
      assert.equal(await evaluate(`return document.querySelector('${thumbnails}').hidden`), false);
      await pointerClick(thumb(1));
      assert.deepEqual(await state(), last);
      await pointerClick('[data-attachment-fullscreen]');
      await pressKey('Home', 36);
      assert.equal(await evaluate(`return document.querySelector('${thumbnails} [aria-current=page]').getAttribute('aria-label')`), '第 1 页');
      // Wait for the fit width and panel position to settle before hitting the toolbar.
      await evaluate('await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      await pointerClick(thumbnailToggle);
      assert.equal(await evaluate(`return document.querySelector('${thumbnails}').hidden`), true);
      await evaluate('await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      const viewport = { evaluate, pointerClick };
      const { before, after } = await zoomAttachmentPreview(viewport, slideSelector);
      await pointerClick(next);
      assert.deepEqual(await state(), last);
      const nextSlide = await attachmentPreviewGeometry(evaluate, slideSelector);
      assert.equal(nextSlide.zoom, after.zoom);
      assert.ok(Math.abs(nextSlide.width - after.width) < 1, 'changing slides preserves rendered zoom');
      await pointerClick('[data-attachment-zoom-reset]');
      const reset = await attachmentPreviewGeometry(evaluate, slideSelector);
      assert.equal(reset.zoom, '100%');
      assert.ok(Math.abs(reset.width - before.width) < 1, 'reset restores the initial rendered width');
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview: true,
  });
});

test('Chrome previews CSV attachments as read-only cells and downloads the same bytes', {
  skip: !executable, timeout: 60000,
}, async t => {
  const source = Buffer.from('\uFEFF编号,备注,表达式\r\n001,"完好,待归档",=SUM(A2:A3)\r\n');
  const grid = '[data-attachment-workbook] .sd-attachment-workbook-grid';
  await verifyAttachmentPreview(t, {
    source, filename: '仓库清单.csv', mime: 'text/csv',
    previewReady: `document.querySelector('${grid}')?.textContent.includes('001')`,
    async verifyPreview({ evaluate, downloadOriginal }) {
      assert.deepEqual(await evaluate(`
        const grid = document.querySelector('${grid}');
        return [grid.textContent.includes('完好,待归档'), grid.textContent.includes('=SUM(A2:A3)'), !grid.querySelector('input, [contenteditable]')];
      `), [true, true, true]);
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview: true,
  });
});

test('Chrome previews TXT attachments as searchable plain text and downloads the same bytes', {
  skip: !executable, timeout: 60000,
}, async t => {
  const source = Buffer.from('\uFEFF项目记录\r\n复核: 张三\r\n<b>复核</b>\r\n', 'utf16le');
  const body = '[data-attachment-document] .attachment-text-document';
  await verifyAttachmentPreview(t, {
    source, filename: '项目记录.txt', mime: 'text/plain',
    previewReady: `document.querySelector('${body}')?.textContent.includes('<b>复核</b>')`,
    async verifyPreview({ evaluate, pointerClick, pressKey, downloadOriginal }) {
      assert.deepEqual(await evaluate(`
        const body = document.querySelector('${body}');
        return [body.textContent, !body.querySelector('b, iframe, [contenteditable]')];
      `), ['项目记录\r\n复核: 张三\r\n<b>复核</b>\r\n', true]);
      await pointerClick('[data-rich-text-find-toggle]');
      await evaluate(`
        const input = document.querySelector('[data-rich-text-find-query]');
        input.value = '复核';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      `);
      const count = () => evaluate("return document.querySelector('[data-rich-text-find-count]').textContent");
      assert.equal(await count(), '1 / 2');
      await pressKey('Enter', 13);
      assert.equal(await count(), '2 / 2');
      await pressKey('Escape', 27);
      assert.equal(await evaluate("return document.querySelector('[data-rich-text-find-panel]').hidden"), true);
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview: true,
  });
});

test('Chrome lists the ZIP directory in attachment preview and downloads the original archive', {
  skip: !executable, timeout: 60000,
}, async t => {
  const source = Buffer.from(writeZipEntries(new Map([
    ['文件夹/', Buffer.alloc(0)],
    ['文件夹/<b>报价.txt', Buffer.from('这里是文件正文，预览只读取目录。')],
    ['空表.xlsx', Buffer.alloc(0)],
    ...Array.from({ length: 99 }, (_, index) => [`文件夹/第${index}项.txt`, Buffer.alloc(0)]),
  ])));
  const list = '[data-attachment-zip-directory]';
  await verifyAttachmentPreview(t, {
    source, filename: '项目资料.zip', mime: 'application/zip', inputMime: 'application/x-zip-compressed',
    previewReady: `document.querySelector('${list}')?.textContent.includes('文件夹/<b>报价.txt')`,
    async verifyPreview({ evaluate, click, downloadOriginal }) {
      const readRows = `[...document.querySelectorAll('${list} tbody tr')].map(row => [...row.cells].map(cell => cell.textContent))`;
      const read = await evaluate(`
        const directory = document.querySelector('${list}');
        return {
          rows:${readRows},
          filesOnly:!directory.querySelector('a,b,iframe,[contenteditable]'),
          payloadVisible:directory.textContent.includes('这里是文件正文'),
        };
      `);
      assert.equal(read.rows.length, 100);
      assert.deepEqual(read.rows.slice(0, 3).map(row => row.slice(0, 2)),
        [['文件夹/', '文件夹'], ['文件夹/<b>报价.txt', '文件'], ['空表.xlsx', '文件']]);
      assert.equal(read.filesOnly, true);
      assert.equal(read.payloadVisible, false);
      await click('[data-attachment-zip-next]');
      assert.deepEqual((await evaluate(`return ${readRows}`)).map(row => row[0]), ['文件夹/第97项.txt', '文件夹/第98项.txt']);
      await click('[data-attachment-zip-prev]');
      assert.equal((await evaluate(`return ${readRows}`))[0][0], '文件夹/');
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview: true,
  });
});


const keynoteFixtures = process.env.WENSHU_TEST_KEYNOTE_FIXTURE_DIR;

for (const variant of ['flat', 'wrapped', 'missing']) {
  test(`Chrome previews the saved Keynote image or offers the original for ${variant} packages`, {
    skip: !executable || !keynoteFixtures, timeout: 60000,
  }, async t => {
    const flat = await readFile(path.join(keynoteFixtures, 'keynote-tika-2013.key'));
    const wrapped = await readFile(path.join(keynoteFixtures, 'keynote-tika-2018.key'));
    const cover = (await readZipEntries(flat)).get('preview.jpg');
    assert.ok(cover);
    const source = variant === 'flat' ? flat : variant === 'missing' ? wrapped : Buffer.from(writeZipEntries(new Map([
      ...await readZipEntries(wrapped), ['Presentation.key/preview.jpg', cover],
    ])));
    const image = '[data-attachment-keynote-preview] img';
    await verifyAttachmentPreview(t, {
      source, filename: '项目汇报.key', mime: 'application/vnd.apple.keynote', inputMime: 'application/octet-stream',
      previewReady: variant === 'missing'
        ? `document.querySelector('[data-attachment-document-status]')?.textContent.includes('没有保存的预览图')`
        : `document.querySelector('${image}')?.naturalWidth > 0`,
      async verifyPreview({ evaluate, click, pressKey, downloadOriginal }) {
        if (variant === 'missing') {
          assert.equal(await evaluate(`return document.querySelector('${image}') === null`), true);
        } else {
          const result = await evaluate(`
            const image = document.querySelector('${image}');
            return { width:image.naturalWidth, height:image.naturalHeight, local:image.currentSrc.startsWith('blob:'),
              heading:image.closest('[data-attachment-document]').querySelector('.sd-attachment-document-heading').textContent };
          `);
          assert.deepEqual([result.width, result.height, result.local], [1028, 772, true]);
          assert.match(result.heading, /只读 · 文件内预览图/u);
          await click('[data-attachment-document-tools] [data-attachment-zoom-in]');
          assert.match(await evaluate(`return document.querySelector('[data-attachment-document-tools]').textContent`), /125%/u);
          await click('[data-attachment-document-tools] [data-attachment-fullscreen]');
          assert.equal(await evaluate(`return !!document.querySelector('[data-attachment-full-window]')`), true);
          await pressKey('Escape', 27);
        }
        assert.deepEqual(await downloadOriginal(), source);
      },
      verifyEveryPreview: true,
    });
  });
}

for (const [format, mime, mainType] of [
  ['potx', 'application/vnd.openxmlformats-officedocument.presentationml.template', 'application/vnd.openxmlformats-officedocument.presentationml.template.main+xml'],
  ['potm', 'application/vnd.ms-powerpoint.template.macroenabled.12', 'application/vnd.ms-powerpoint.template.macroEnabled.main+xml'],
]) test(`Chrome keeps the original ${format.toUpperCase()} template available when it has no authored slides`, {
  skip: !executable, timeout: 60000,
}, async t => {
  const source = Buffer.from(writeZipEntries(new Map([
    ['[Content_Types].xml', Buffer.from(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Override PartName="/ppt/presentation.xml" ContentType="${mainType}"/></Types>`)],
    ['_rels/.rels', Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>')],
    ['ppt/presentation.xml', Buffer.from('<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>')],
  ])));
  await verifyAttachmentPreview(t, {
    source, filename:`报告模板.${format}`, mime,
    previewReady:"document.querySelector('[data-attachment-document-status]')?.textContent.includes('模板中没有已保存的幻灯片')",
    async verifyPreview({ evaluate, downloadOriginal }) {
      assert.equal(await evaluate("return Boolean(document.querySelector('.attachment-pptx-slide'));"), false);
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview:true,
  });
});

test('Chrome previews only visible Word 97–2003 body text and downloads the original', {
  skip: !executable, timeout: 60000,
}, async t => {
  const source = makeLegacyDocPreviewFixture();
  await verifyAttachmentPreview(t, {
    source, filename: '旧版合同.DOC', mime: 'application/msword',
    previewReady: "document.querySelector('.attachment-legacy-doc')?.textContent.includes('显示文字')",
    async verifyPreview({ evaluate, pointerClick, downloadOriginal }) {
      const rendered = await evaluate(`
        const body = document.querySelector('.attachment-legacy-doc');
        const panel = body.closest('[data-attachment-preview-host]');
        return {
          text: body.textContent, plain: !body.querySelector('a,img,input,iframe,[contenteditable]'),
          scope: panel.querySelector('.sd-attachment-document-heading span').textContent,
          external: performance.getEntriesByName('https://preview.invalid/doc-target').length,
        };
      `);
      assert.deepEqual(rendered, {
        text: 'Legacy’s 正文\n<img src=x onerror=alert(1)>\n显示文字\n最后一行',
        plain: true, scope: '只读 · 正文预览', external: 0,
      });
      await pointerClick('[data-rich-text-find-toggle]');
      const match = await evaluate(`
        const query = document.querySelector('[data-rich-text-find-query]');
        query.value = '显示文字';
        query.dispatchEvent(new Event('input', { bubbles: true }));
        return document.querySelector('[data-rich-text-find-count]').textContent;
      `);
      assert.equal(match, '1 / 1');
      await pointerClick('[data-rich-text-find-close]');
      await zoomAttachmentPreview({ evaluate, pointerClick }, '.attachment-legacy-doc');
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview: true,
  });
});

test('Chrome previews a Word 97–2003 DOT template and preserves the original filename', {
  skip: !executable, timeout: 60000,
}, async t => {
  const source = makeLegacyDocPreviewFixture({ template:true, shadingLength:10 });
  await verifyAttachmentPreview(t, {
    source, filename: '领料模板.DOT', mime: 'application/msword', inputMime: '',
    previewReady: "document.querySelector('.attachment-legacy-doc')?.textContent.includes('显示文字')",
    async verifyPreview({ evaluate, pointerClick, downloadOriginal }) {
      const rendered = await evaluate(`
        const body = document.querySelector('.attachment-legacy-doc');
        return { text:body.textContent, active:Boolean(body.querySelector('a,img,input,iframe,[contenteditable]')) };
      `);
      assert.deepEqual(rendered, {
        text: 'Legacy’s 正文\n<img src=x onerror=alert(1)>\n显示文字\n最后一行', active:false,
      });
      await pointerClick('[data-rich-text-find-toggle]');
      assert.equal(await evaluate(`
        const query = document.querySelector('[data-rich-text-find-query]');
        query.value = '正文';
        query.dispatchEvent(new Event('input', { bubbles:true }));
        return document.querySelector('[data-rich-text-find-count]').textContent;
      `), '1 / 1');
      await pointerClick('[data-rich-text-find-close]');
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview:true,
  });
});

test('Chrome previews RTF formatting and finds text across explicit page breaks', {
  skip: !executable, timeout: 60000,
}, async t => {
  const source = Buffer.from(String.raw`{\rtf1\ansi\qc{\b First {\i marked}}\par\pard
{\field{\*\fldinst HYPERLINK "https://preview.invalid/rtf"}{\fldrslt Visible link}}
{\pict 0000}{\v hidden}\page{\u31532?\u20108?\u39029? one} }`, 'ascii');
  await verifyAttachmentPreview(t, {
    source, filename:'说明.RTF', mime:'application/rtf', inputMime:'text/rtf',
    previewReady:"document.querySelector('.attachment-rtf-document [data-docx-page] strong')",
    async verifyPreview({ evaluate, pointerClick, downloadOriginal }) {
      assert.deepEqual(await evaluate(`
        const doc = document.querySelector('.attachment-rtf-document');
        return [...doc.querySelectorAll('[data-docx-page]')].map(page =>
          [page.hidden, page.textContent.trim(), page.querySelector('strong')?.closest('p').style.textAlign ?? '',
           !!page.querySelector('a, img, iframe'), page.querySelector('em')?.textContent ?? '']);
      `), [[false, 'First markedVisible link', 'center', false, 'marked'], [true, '第二页 one', '', false, '']]);
      const visiblePage = () => evaluate("return document.querySelector('[data-attachment-page-position]').textContent;");
      assert.equal(await visiblePage(), '1 / 2');
      await pointerClick('[data-attachment-page-next]');
      assert.equal(await visiblePage(), '2 / 2');
      await pointerClick('[data-rich-text-find-toggle]');
      const match = await evaluate(`
        const query = document.querySelector('[data-rich-text-find-query]');
        query.value = 'marked';
        query.dispatchEvent(new Event('input', { bubbles:true }));
        return document.querySelector('[data-rich-text-find-count]').textContent;
      `);
      assert.equal(match, '1 / 1');
      assert.equal(await visiblePage(), '1 / 2');
      await pointerClick('[data-rich-text-find-close]');
      await zoomAttachmentPreview({ evaluate, pointerClick }, '.attachment-rtf-document');
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview:true,
  });
});

test('Chrome keeps the DOC download when it cannot determine visible body text', {
  skip: !executable, timeout: 60000,
}, async t => {
  const source = makeLegacyDocPreviewFixture({ hiddenStyle: true });
  await verifyAttachmentPreview(t, {
    source, filename: '含隐藏样式的合同.doc', mime: 'application/msword',
    previewReady: "document.querySelector('[data-attachment-document-status]')?.textContent.includes('下载原件')",
    async verifyPreview({ evaluate, downloadOriginal }) {
      assert.equal(await evaluate("return Boolean(document.querySelector('.attachment-legacy-doc'));"), false);
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview: true,
  });
});

const legacyDocSamples = process.env.WENSHU_TEST_LEGACY_DOC_FIXTURE_DIR;
for (const sample of [
  { file: 'poi-simple-doc-phase163.doc', hash: '4876e828e62d490fa188c7c4e47013e2e0dfdf02f5903dfd374bc0d2b2049ca1',
    text: 'This is a simple file created with Word 97-SR2.' },
  { file: 'poi-unicode-header-footer-doc-phase163.doc', hash: '8bd7fc9552bccb7b71a0dc34ffd801e7d3547d1317fd75d0c35fca3572f6fa4b',
    text: 'This is a fairly simple word document, over two pages, with headers and footers.\nThe trick with this one is that it contains some Unicode based strings in it.\nFirstly, some currency symbols:\n\tGBP - £\n\tEUR - €\nNow, we’ll have some French text, in bold and big:\n\tMolière\nAnd some normal French text:\n\tL\'Avare ou l\'École du mensonge\nThat’s it for page one\n\n\nThis is page two. Les Précieuses ridicules. The end.' },
  { file: 'poi-hyperlink-doc-phase163.doc', hash: '090c1e410cf91552c91e50585031900c48c659fbb9efe54bf12a35137b86b7e6',
    text: 'Before text; Hyperlink text; after text' },
]) test('Chrome previews the public DOC fixture ' + sample.file, {
  skip: !executable || !legacyDocSamples, timeout: 60000,
}, async t => {
  const source = await readFile(path.join(legacyDocSamples, sample.file));
  assert.equal(createHash('sha256').update(source).digest('hex'), sample.hash);
  await verifyAttachmentPreview(t, {
    source, filename: sample.file, mime: 'application/msword',
    previewReady: "document.querySelector('.attachment-legacy-doc')",
    async verifyPreview({ evaluate, downloadOriginal }) {
      assert.equal(await evaluate("return document.querySelector('.attachment-legacy-doc').textContent"), sample.text);
      assert.equal(await evaluate("return Boolean(document.querySelector('.attachment-legacy-doc a,.attachment-legacy-doc img'));"), false);
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview: true,
  });
});

const legacyDotSamples = process.env.WENSHU_TEST_LEGACY_DOT_FIXTURE_DIR;
for (const sample of [
  { name:'sample-letter.dot', hash:'7a65899bfb3c2d0d4025ac303b9ad8cfe81009d4c36b6660aded70ca35310f17' },
  { name:'sample-report.dot', hash:'e94bc8c31d04358f89aa3ee3ecfa02c9187162987a8a1db52e549d0931500c4b', table:true },
]) test('Chrome opens the public DOT fixture ' + sample.name, {
  skip: !executable || !legacyDotSamples, timeout: 60000,
}, async t => {
  const source = await readFile(path.join(legacyDotSamples, sample.name));
  assert.equal(createHash('sha256').update(source).digest('hex'), sample.hash);
  await verifyAttachmentPreview(t, {
    source, filename:sample.name, mime:'application/msword',
    previewReady: "document.querySelector('.attachment-legacy-doc')",
    async verifyPreview({ evaluate, pointerClick, downloadOriginal }) {
      if (sample.table) {
        const table = await evaluate(`
          const table = document.querySelector('.attachment-legacy-doc table');
          return { rows:[...table.rows].map(row => [...row.cells].map(cell => cell.textContent)),
            caption:table.nextElementSibling.textContent.trim() };
        `);
        assert.deepEqual(table.rows, [
          ['Item', 'Value', 'Comment'],
          ...Array.from({ length:3 }, () => ['[Item]', '[0]', '[Comment]']),
        ]);
        assert.match(table.caption, /^Table : \[Table caption\]/);
        await pointerClick('[data-rich-text-find-toggle]');
        assert.equal(await evaluate(`
          const query = document.querySelector('[data-rich-text-find-query]');
          query.value = '[Comment]';
          query.dispatchEvent(new Event('input', { bubbles:true }));
          return document.querySelector('[data-rich-text-find-count]').textContent;
        `), '1 / 3');
        await pointerClick('[data-rich-text-find-close]');
      } else {
        const text = await evaluate("return document.querySelector('.attachment-legacy-doc').textContent;");
        assert.match(text, /^\[Recipient name\]\n[\s\S]*Kind regards,\n\[Your name\]\n\[Your role\]$/);
      }
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview: true,
  });
});

test('Chrome previews the current revision of a legacy PowerPoint attachment and downloads the original', {
  skip: !executable, timeout: 60000,
}, async t => {
  const source = makeLegacyPptFixture();
  const slide = '[data-attachment-presentation] .attachment-legacy-ppt-document .attachment-legacy-ppt-slide';
  const previous = '[data-attachment-slide-previous]', next = '[data-attachment-slide-next]';
  const position = '[data-attachment-slide-position]';
  await verifyAttachmentPreview(t, {
    source, filename: '旧版采购计划.PPT', mime: 'application/vnd.ms-powerpoint',
    previewReady: `document.querySelector('${slide}')?.textContent.includes('旧版采购计划')`,
    async verifyPreview({ evaluate, wait, pointerClick, pressKey, filename, downloadOriginal }) {
      const state = () => evaluate(`
        const current = document.querySelector('${slide}');
        return { text: current.textContent, count: document.querySelectorAll('${slide}').length,
          page: document.querySelector('${position}').textContent.match(/\\d+/g),
          previousDisabled: document.querySelector('${previous}').disabled,
          nextDisabled: document.querySelector('${next}').disabled };
      `);
      const first = await state();
      assert.match(first.text, /旧版采购计划/);
      assert.match(first.text, /<b>正文<\/b>/);
      assert.doesNotMatch(first.text, /已删除页|旧标题|随后交付/);
      assert.deepEqual([first.count, first.page, first.previousDisabled, first.nextDisabled], [1, ['1', '2'], true, false]);
      assert.deepEqual(await evaluate(`
        const current = document.querySelector('${slide}');
        const size = current.getBoundingClientRect();
        const panel = current.closest('.sd-attachment-panel').getBoundingClientRect();
        const preview = current.closest('[data-attachment-preview-host]');
        return [Math.abs(size.width / size.height - 4 / 3) < 0.01,
          panel.left >= 0 && panel.right <= innerWidth && panel.top >= 0 && panel.bottom <= innerHeight,
          Boolean(current.querySelector('b, input, [contenteditable], iframe')), preview.querySelector('a[download]').download];
      `), [true, true, false, filename]);
      await pressKey('ArrowRight', 39);
      const second = await state();
      assert.match(second.text, /随后交付/);
      assert.match(second.text, /Résumé reçu/);
      assert.doesNotMatch(second.text, /已删除页|旧标题|旧版采购计划/);
      assert.deepEqual([second.count, second.page, second.previousDisabled, second.nextDisabled], [1, ['2', '2'], false, true]);
      await pressKey('ArrowRight', 39);
      assert.deepEqual(await state(), second);
      await pointerClick(previous);
      assert.deepEqual(await state(), first);
      const toggle = '[data-attachment-slide-thumbnails-toggle]';
      const thumb = '[data-attachment-slide-thumbnail="1"]';
      await pointerClick(toggle);
      await wait(`document.querySelector('${thumb} .attachment-legacy-ppt-slide')?.textContent.includes('随后交付')`);
      await pointerClick(thumb);
      assert.deepEqual(await state(), second);
      await pressKey('ArrowLeft', 37);
      assert.deepEqual(await state(), first);
      await pointerClick(toggle);
      const { before, after } = await zoomAttachmentPreview({ evaluate, pointerClick }, slide);
      assert.equal(await evaluate(`return Boolean(document.querySelector('${slide}').querySelector('b, input, [contenteditable], iframe'))`), false);
      await pointerClick('[data-attachment-zoom-out]');
      const unzoomed = await attachmentPreviewGeometry(evaluate, slide);
      assert.equal(unzoomed.zoom, before.zoom);
      assert.ok(unzoomed.width < after.width, 'legacy slides also shrink when zooming out');
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview: true,
  });
});

for (const extension of ['xlt', 'pot', 'pps']) {
  test(`Chrome previews and downloads original legacy .${extension} attachments`, {
    skip: !executable, timeout: 60000,
  }, async t => {
    const isWorkbook = extension === 'xlt';
    let source;
    if (isWorkbook) {
      const { utils, write } = await import('../public/vendor/spreadsheet/xlsx.mjs');
      const book = utils.book_new(utils.aoa_to_sheet([['材料'], ['钢材']]), '采购');
      source = Buffer.from(write(book, { type: 'array', bookType: 'biff8' }));
    } else {
      source = makeLegacyPptFixture();
    }
    const selector = isWorkbook ? '[data-attachment-workbook] [data-cell=A2]' : '[data-attachment-presentation] .attachment-legacy-ppt-slide';
    const expected = isWorkbook ? '钢材' : '旧版采购计划';
    await verifyAttachmentPreview(t, {
      source, filename: '采购资料.' + extension,
      mime: isWorkbook ? 'application/vnd.ms-excel' : 'application/vnd.ms-powerpoint',
      inputMime: '',
      previewReady: `document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(expected)})`,
      async verifyPreview({ evaluate, downloadOriginal }) {
        assert.equal(await evaluate(`return Boolean(document.querySelector('[data-attachment-preview-host] [contenteditable]'))`), false);
        assert.deepEqual(await downloadOriginal(), source);
      },
      verifyEveryPreview: true,
    });
  });
}

const wpsOfficeTemplates = process.env.WENSHU_TEST_WPS_OFFICE_TEMPLATE_DIR;
for (const sample of [
  { file:'newfile.wps', text:'此文档没有可预览的正文' },
  { file:'wps/daily life/note.wpt', text:'笔记', cells:['时　间：', '地　点：', '讲述人：', '记录人：', '主　题：', ''] },
]) {
  test(`Chrome previews the installed WPS Word document ${path.basename(sample.file)} and downloads the original`, {
    skip: !executable || !wpsOfficeTemplates, timeout: 60000,
  }, async t => {
    const source = await readFile(path.join(wpsOfficeTemplates, sample.file));
    const preview = '.attachment-legacy-doc';
    await verifyAttachmentPreview(t, {
      source, filename:path.basename(sample.file), mime:'application/msword', inputMime:'application/kswps',
      previewReady:`document.querySelector('${preview}')?.textContent.includes(${JSON.stringify(sample.text)})`,
      async verifyPreview({ evaluate, pointerClick, downloadOriginal }) {
        assert.deepEqual(await evaluate(`return Array.from(document.querySelectorAll('${preview} td'), cell => cell.textContent.trim());`),
          sample.cells ?? []);
        assert.equal(await evaluate(`return Boolean(document.querySelector('${preview} a, ${preview} [contenteditable]'));`), false);
        await pointerClick('[data-attachment-zoom-in]');
        assert.equal(await evaluate("return document.querySelector('[data-attachment-zoom-value]').textContent.trim()"), '125%');
        assert.deepEqual(await downloadOriginal(), source);
      },
      verifyEveryPreview:true,
    });
  });
}

for (const sample of [
  { file:'newfile.dps', first:'此页没有可预览的文字', count:1, inputMime:'' },
  { file:'wpp/general/general.dpt', first:'副标题', count:8, inputMime:'application/octet-stream' },
]) {
  test(`Chrome previews the installed WPS presentation ${path.basename(sample.file)} and downloads the original`, {
    skip: !executable || !wpsOfficeTemplates, timeout: 60000,
  }, async t => {
    const source = await readFile(path.join(wpsOfficeTemplates, sample.file));
    const slide = '[data-attachment-presentation] .attachment-legacy-ppt-slide';
    const position = '[data-attachment-slide-position]';
    const pageIndicator = (page, count) =>
      `document.querySelector('${position}')?.textContent.trim() === ${JSON.stringify(`${page} / ${count}`)}`;
    await verifyAttachmentPreview(t, {
      source, filename:path.basename(sample.file), mime:'application/vnd.ms-powerpoint', inputMime:sample.inputMime,
      previewReady:`document.querySelector('${slide}')?.textContent.includes(${JSON.stringify(sample.first)})`,
      async verifyPreview({ evaluate, wait, pointerClick, downloadOriginal }) {
        await wait(pageIndicator(1, sample.count));
        if (sample.count > 1) {
          await pointerClick('[data-attachment-slide-next]');
          await wait(pageIndicator(2, sample.count));
          assert.match(await evaluate(`return document.querySelector('${slide}')?.getAttribute('aria-label')`), /第 2 页/);
          await pointerClick('[data-attachment-slide-previous]');
          await wait(pageIndicator(1, sample.count));
        }
        await pointerClick('[data-attachment-zoom-in]');
        assert.equal(await evaluate("return document.querySelector('[data-attachment-zoom-value]').textContent.trim()"), '125%');
        assert.deepEqual(await downloadOriginal(), source);
      },
      verifyEveryPreview:true,
    });
  });
}

for (const sample of [
  {
    file: 'newchart.et', sheets: ['Sheet1'], cell: 'C2', value: '一月', inputMime: '',
  },
  {
    file: 'et/family_life/family_deposit_management_system.ett',
    sheets: ['家庭存款管理系统', '存款利率表'], cell: 'E4', value: '存款总计', inputMime: 'application/octet-stream',
  },
]) {
  test(`Chrome previews the installed WPS workbook ${path.basename(sample.file)} and downloads the original`, {
    skip: !executable || !wpsOfficeTemplates, timeout: 60000,
  }, async t => {
    const source = await readFile(path.join(wpsOfficeTemplates, sample.file));
    const workbook = '[data-attachment-workbook]';
    const activeCell = (address, value) =>
      `document.querySelector('${workbook} [data-cell=${address}]')?.textContent.trim() === ${JSON.stringify(value)}`;
    await verifyAttachmentPreview(t, {
      source, filename: path.basename(sample.file), mime: 'application/vnd.ms-excel',
      inputMime: sample.inputMime,
      previewReady: activeCell(sample.cell, sample.value),
      async verifyPreview({ evaluate, wait, pointerClick, downloadOriginal }) {
        assert.deepEqual(await evaluate(`
          return Array.from(document.querySelectorAll('${workbook} [role=tab]'), tab => tab.textContent.trim());
        `), sample.sheets);
        assert.equal(await evaluate(`return Boolean(document.querySelector('${workbook} [contenteditable]'))`), false);
        if (sample.sheets.length > 1) {
          await pointerClick('[data-attachment-sheet=sheet2]');
          await wait(activeCell('B2', '存款利率表'));
          await pointerClick('[data-attachment-sheet=sheet1]');
          await wait(activeCell(sample.cell, sample.value));
        }
        await pointerClick('[data-attachment-zoom-in]');
        assert.equal(await evaluate("return document.querySelector('[data-attachment-zoom-value]').textContent.trim()"), '125%');
        assert.deepEqual(await downloadOriginal(), source);
      },
      verifyEveryPreview: true,
    });
  });
}

test('Chrome previews DXF drawings and preserves the original in editor and reader modes', {
  skip: !executable, timeout: 60000,
}, async t => {
  const source = makeDxfFixture([[0, '3DSOLID'], [8, 'Layout']]);
  const drawing = '[data-attachment-dxf] svg';
  await verifyAttachmentPreview(t, {
    source, filename: '平面图.DXF', mime: 'application/dxf', inputMime: '',
    previewReady: `document.querySelector('${drawing} text')?.textContent === '截面 <图>'`,
    async verifyPreview({ evaluate, pointerClick, downloadOriginal }) {
      const geometry = await evaluate(`
        const svg = document.querySelector('${drawing}');
        return {
          line: svg.querySelectorAll('line').length, circle: svg.querySelectorAll('circle').length,
          arc: svg.querySelectorAll('path').length, boundary: [...svg.querySelectorAll('path')].some(path => path.getAttribute('d').endsWith('Z')),
          scripts: svg.querySelectorAll('script, image, a, foreignObject').length,
          partial: document.querySelector('[data-attachment-dxf]').textContent.includes('未显示 1 项'),
        };
      `);
      assert.deepEqual(geometry, { line:1, circle:1, arc:3, boundary:true, scripts:0, partial:true });
      await zoomAttachmentPreview({ evaluate, pointerClick }, drawing);
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview: true,
  });
});

test('Chrome previews DWG model geometry and downloads the original in shared and restored projects', {
  skip: !executable, timeout: 90000,
}, async t => {
  const source = await readFile(new URL('./fixtures/dwg/warehouse-r2018.dwg', import.meta.url));
  const drawing = '[data-attachment-dxf] svg[aria-label="DWG 二维图纸"]';
  await verifyAttachmentPreview(t, {
    source, filename:'仓库平面.dwg', mime:'application/dwg', inputMime:'',
    previewReady:`document.querySelector(${JSON.stringify(drawing + ' text')})?.textContent === '仓库 <甲>'`,
    async verifyPreview({ evaluate, pointerClick, downloadOriginal }) {
      const geometry = await evaluate(`
        const svg = document.querySelector(${JSON.stringify(drawing)});
        const line = svg.querySelector('line'), circle = svg.querySelector('circle');
        return [line.x1.baseVal.value, -line.y1.baseVal.value, line.x2.baseVal.value, -line.y2.baseVal.value,
          circle.cx.baseVal.value, -circle.cy.baseVal.value, circle.r.baseVal.value,
          svg.querySelectorAll('script, image, a, foreignObject').length];
      `);
      assert.deepEqual(geometry, [10, 20, 110, 20, 60, 60, 15, 0]);
      await zoomAttachmentPreview({ evaluate, pointerClick }, drawing);
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview:true,
  });
});

test('Chrome previews binary DXF in shared and restored projects and preserves original bytes', {
  skip: !executable, timeout: 60000,
}, async t => {
  const source = await readFile(new URL('./fixtures/dxf/r2018-binary.dxf', import.meta.url));
  const drawing = '[data-attachment-dxf] svg';
  await verifyAttachmentPreview(t, {
    source, filename: '二进制图纸.dxf', mime: 'application/dxf', inputMime: '',
    previewReady: `document.querySelector('${drawing} text')?.textContent === '截面 <甲>'`,
    async verifyPreview({ evaluate, pointerClick, downloadOriginal }) {
      assert.deepEqual(await evaluate(`
        const svg = document.querySelector('${drawing}');
        return [...svg.querySelectorAll('line')].map(line => {
          const matrix = svg.getCTM().inverse().multiply(line.getCTM());
          const from = new DOMPoint(line.x1.baseVal.value, line.y1.baseVal.value).matrixTransform(matrix);
          const to = new DOMPoint(line.x2.baseVal.value, line.y2.baseVal.value).matrixTransform(matrix);
          return [from.x, -from.y, to.x, -to.y].map(Math.round);
        });
      `), [[10, 20, 10, 22], [10, 28, 10, 30]]);
      await zoomAttachmentPreview({ evaluate, pointerClick }, drawing);
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview: true,
  });
});

test('Chrome previews nested DXF blocks with the correct affine transform and preserves original bytes', {
  skip: !executable, timeout: 60000,
}, async t => {
  const source = makeDxfBlockFixture();
  const drawing = '[data-attachment-dxf] svg';
  await verifyAttachmentPreview(t, {
    source, filename: '图块.dxf', mime: 'application/dxf', inputMime: '',
    previewReady: `document.querySelector('${drawing} circle') !== null`,
    async verifyPreview({ evaluate, pointerClick, downloadOriginal }) {
      const geometry = await evaluate(`
        const svg = document.querySelector('${drawing}');
        const points = [...svg.querySelectorAll('line')].map(line => {
          const matrix = svg.getCTM().inverse().multiply(line.getCTM());
          const from = new DOMPoint(line.x1.baseVal.value, line.y1.baseVal.value).matrixTransform(matrix);
          const to = new DOMPoint(line.x2.baseVal.value, line.y2.baseVal.value).matrixTransform(matrix);
          return [from.x, -from.y, to.x, -to.y].map(Math.round);
        });
        return { points, circles: svg.querySelectorAll('circle').length };
      `);
      assert.deepEqual(geometry.points.sort((a, b) => a[0] - b[0] || a[1] - b[1]), [
        [74, 202, 71, 206], [74, 212, 71, 216], [94, 202, 91, 206], [94, 212, 91, 216],
      ]);
      assert.equal(geometry.circles, 4);
      await zoomAttachmentPreview({ evaluate, pointerClick }, drawing);
      assert.deepEqual(await downloadOriginal(), source);
    },
    verifyEveryPreview: true,
  });
});

test('Chrome plays a QuickTime attachment and preserves the original across project views', {
  skip: !executable, timeout: 90000,
}, async t => {
  const source = await readFile(new URL('./fixtures/attachment-preview.mov', import.meta.url));
  const player = '[data-attachment-preview-host] video[controls]';
  await verifyAttachmentPreview(t, {
    source, filename: '合成视频.mov', mime: 'video/quicktime', inputMime: 'application/octet-stream',
    previewReady: `document.querySelector('${player}')?.readyState >= 1`,
    verifyEveryPreview: true,
    async verifyPreview({ evaluate, wait, downloadOriginal }) {
      const video = `document.querySelector('${player}')`;
      assert.deepEqual(await evaluate(`return [${video}.videoWidth, ${video}.videoHeight, ${video}.duration]`), [64, 48, 2]);
      await evaluate(`
        const player = ${video};
        player.muted = true;
        await player.play();
      `);
      await wait(`${video}.currentTime > 0`);
      await evaluate(`${video}.pause(); ${video}.currentTime = 1`);
      await wait(`!${video}.seeking && ${video}.currentTime === 1`);
      assert.deepEqual(await downloadOriginal(), source);
      await evaluate(`${video}.dispatchEvent(new Event('error'))`);
      await wait(`document.querySelector('[data-attachment-media-status]:not([hidden])')?.textContent.includes('下载原件')`);
    },
  });
});

async function attachmentPreviewGeometry(evaluate, selector) {
  return evaluate(`
    const page = document.querySelector(${JSON.stringify(selector)});
    const viewport = page.closest('.sd-attachment-document-scroll');
    const bounds = page.getBoundingClientRect();
    const view = viewport.getBoundingClientRect();
    return {
      width: bounds.width,
      centerY: (view.top + viewport.clientHeight / 2 - bounds.top) / bounds.height,
      scrollTop: viewport.scrollTop,
      overflows: viewport.scrollWidth > viewport.clientWidth,
      zoom: document.querySelector('[data-attachment-zoom-value]')?.textContent.trim(),
    };
  `);
}

async function zoomAttachmentPreview({ evaluate, pointerClick }, selector) {
  const before = await attachmentPreviewGeometry(evaluate, selector);
  assert.equal(before.zoom, '100%', 'the document exposes its initial zoom level');
  await pointerClick('[data-attachment-zoom-in]');
  const after = await attachmentPreviewGeometry(evaluate, selector);
  assert.equal(after.zoom, '125%', 'zooming applies a 25-point step');
  assert.ok(after.width > before.width, 'zooming scales the rendered page');
  assert.equal(after.overflows, true, 'larger content has a horizontal scroll area');
  return { before, after };
}

// Chromium can reserve an empty destination before renaming its .crdownload.
// Wait for the expected size; the caller still compares all downloaded bytes.
async function readCompletedDownload(directory, filename, expectedSize) {
  const file = path.join(directory, filename);
  let size;
  for (let attempt = 0; attempt < 160; attempt++) {
    try {
      size = (await stat(file)).size;
      if (size >= expectedSize) return await readFile(file);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail(`原始文件未完成下载 ${filename} (${size ?? 0}/${expectedSize})`);
}

async function verifyWorkbookAttachment(t, { firstCell, verifySheets, ...attachment }) {
  const workbook = '[data-attachment-workbook]';
  return verifyAttachmentPreview(t, {
    ...attachment,
    previewReady: `document.querySelector('${workbook} [data-cell=A2]')?.textContent === ${JSON.stringify(firstCell)}`,
    verifyPreview: context => verifySheets({ ...context, workbook }),
  });
}

async function verifyAttachmentPreview(t, {
  source, filename, mime, inputMime = mime, previewReady, verifyPreview, verifyEveryPreview = false, disableNativePdf = false,
  previewWidth = 375,
}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-attachment-preview-browser-'));
  let app, browser, cdp;
  t.after(async () => {
    try { cdp?.close(); await browser?.dispose(); }
    finally {
      try { await app?.close(); }
      finally { await rm(dataDir, { recursive: true, force: true }); }
    }
  });
  app = await createApp({ dataDir });
  const origin = 'http://127.0.0.1:' + app.port;
  const response = await fetch(origin + '/api/projects', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '附件预览验证', password: 'attachment-editor-123', readerPassword: 'attachment-reader-123', nickname: '测试者',
      resources: [resource], pages: [
        { id: 'docs', kind: 'smartTable', title: '附件专页', resourceId: 'files', blocks: [] },
        { id: 'reader', title: '附件阅读页', blocks: [{ id: 'block', type: 'smartTable', resourceId: 'files' }] },
      ].map(page => ({ ...page, createdAt: timestamp, updatedAt: timestamp })),
    }),
  });
  assert.equal(response.status, 201);
  const { project, token } = await response.json();
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  let page = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  let activeContextId, downloadCount = 0;
  const send = (method, params) => cdp.send(method, params, page.sessionId);
  const evaluate = async body => {
    const result = await send('Runtime.evaluate', { expression: '(async()=>{' + body + '})()', returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const wait = async condition => {
    for (let attempt = 0; attempt < 260; attempt++) {
      if (await evaluate('return Boolean(' + condition + ')')) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    const panel = await evaluate('return (document.querySelector(".sd-attachment-panel")?.textContent || "") + (window.attachmentCsp || "")');
    assert.fail('页面未出现预期状态 ' + condition + ' · ' + panel.trim());
  };
  const click = selector => evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
  async function pointerClick(selector) {
    const hitTarget = await evaluate(`
      const button = document.querySelector(${JSON.stringify(selector)});
      const bounds = button.getBoundingClientRect();
      const x = bounds.left + bounds.width / 2, y = bounds.top + bounds.height / 2;
      return button.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
    `);
    assert.ok(hitTarget, `Attachment control ${selector} accepts pointer input`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...hitTarget });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...hitTarget });
  }
  async function pressKey(key, windowsVirtualKeyCode) {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode });
  }
  async function downloadOriginal() {
    const downloadPath = path.join(dataDir, 'download-' + ++downloadCount);
    await mkdir(downloadPath);
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath, browserContextId: activeContextId });
    await click('[data-attachment-preview-host] a[download]');
    return readCompletedDownload(downloadPath, filename, source.byteLength);
  }
  const previewContext = { evaluate, click, wait, pointerClick, pressKey, filename, downloadOriginal, send };
  async function openPreview(activate = click) {
    // The full app can fill Chromium's default resource timing buffer before the preview opens.
    await evaluate('performance.clearResourceTimings()');
    if (disableNativePdf) await evaluate('Object.defineProperty(navigator, "pdfViewerEnabled", { value:false, configurable:true })');
    await activate('[data-attachment-preview]');
    await wait(previewReady);
  }
  const stored = async () => {
    const response = await fetch(origin + '/api/projects/' + project.id, { headers: { Authorization: 'Bearer ' + token } });
    const { project: result } = await response.json();
    return result.resources.find(item => item.id === resource.id).smartTable.tables[0].records[0].values.media;
  };
  async function join(role, pageId) {
    await send('Emulation.setDeviceMetricsOverride', { width: previewWidth, height: 690, deviceScaleFactor: 1, mobile: false });
    await useTestNickname(send, '浏览器验证');
    await send('Page.navigate', { url: origin + '/?project=' + project.id + '#/page/' + pageId });
    await wait('document.querySelector("#join-form")');
    await evaluate(`
      const form = document.querySelector('#join-form');
      form.elements.role.value = ${JSON.stringify(role)};
      form.elements.role.dispatchEvent(new Event('change', { bubbles: true }));
      form.elements.password.value = ${JSON.stringify('attachment-' + role + '-123')};
      form.requestSubmit();
    `);
    await wait('window.WenShu?.state().projectId === ' + JSON.stringify(project.id) + ' && WenShu.state().status === "synced"');
  }
  await join('editor', 'docs');
  await wait('document.querySelector("[data-record-row=a] [data-cell-field=media]")');
  await click('[data-record-row=a] [data-attachment-open]');
  await evaluate(`
    const input = document.querySelector('[data-attachment-files]');
    const transfer = new DataTransfer();
    const bytes = Uint8Array.from(atob(${JSON.stringify(source.toString('base64'))}), char => char.charCodeAt(0));
    transfer.items.add(new File([bytes], ${JSON.stringify(filename)}, {
      type: ${JSON.stringify(inputMime)},
    }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  `);
  await wait('document.querySelector(".sd-attachment-filename")?.textContent === ' + JSON.stringify(filename));
  assert.equal(await stored(), null, 'uploading the bytes leaves the cell in its current draft');
  assert.equal(await evaluate('return Boolean(document.querySelector("[data-attachment-preview]"))'), true,
    `${filename} is offered for inline preview after upload`);
  await openPreview();
  await verifyPreview(previewContext);
  await click('[data-attachment-preview-close]');
  assert.equal(await evaluate('return document.activeElement.matches("[data-attachment-preview]")'), true);
  await click('[data-attachment-close]');
  await click('[data-action=save]');
  for (let attempt = 0; attempt < 100 && !(await stored())?.length; attempt++) await new Promise(resolve => setTimeout(resolve, 25));
  const savedFiles = await stored();
  assert.equal(savedFiles?.[0]?.name, filename);
  assert.equal(savedFiles[0].mime, mime);
  if (verifyEveryPreview) {
    await wait('document.querySelector(".sd-editor [data-smart-status]")?.textContent.includes("已保存")');
    await evaluate('document.activeElement?.blur(); location.hash = "/page/reader";');
    await wait('document.querySelector(".sd-reader [data-reader-edit]")');
    await click('.sd-reader [data-reader-edit]');
    const modal = '.sd-editor-dialog[open]';
    const opener = `${modal} [data-record-row=a] [data-attachment-open]`;
    await wait(`document.querySelector('${opener}')`);
    await click(opener);
    await wait('document.querySelector("[data-attachment-preview]")');
    await openPreview(pointerClick);
    await verifyPreview(previewContext);
    await pressKey('Escape', 27);
    assert.equal(await evaluate(`
      return Boolean(document.querySelector('${modal}')
        && !document.querySelector('[data-attachment-preview-host] > section')
        && document.activeElement.matches('[data-attachment-preview]'));
    `), true, 'Escape closes only the read-only preview and restores focus to the attachment button');
  }
  const { browserContextId } = await cdp.send('Target.createBrowserContext');
  const reader = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  page = await cdp.send('Target.attachToTarget', { targetId: reader.targetId, flatten: true });
  activeContextId = browserContextId;
  await join('reader', 'reader');
  await wait('document.querySelector(".sd-reader [data-record-row=a] [data-attachment-open]")');
  await click('.sd-reader [data-record-row=a] [data-attachment-open]');
  await wait('document.querySelector("[data-attachment-preview]")');
  await openPreview();
  if (verifyEveryPreview) await verifyPreview(previewContext);
  assert.deepEqual(await stored(), savedFiles, 'viewing the file preserves the saved attachment reference');

  const localId = await evaluate(`
    const { createLocalProjectRepository } = await import('/local-projects.js');
    const repository = await createLocalProjectRepository({ workspaceId: window.WenShu.state().workspaceId });
    const project = ${JSON.stringify(project)};
    const name = ${JSON.stringify(filename)}, id = 'a_' + '5'.repeat(32);
    const mime = ${JSON.stringify(mime)};
    const bytes = Uint8Array.from(atob(${JSON.stringify(source.toString('base64'))}), char => char.charCodeAt(0));
    project.resources.find(item => item.id === 'files').smartTable.tables[0].records[0].values.media = [
      { name, mime, size: bytes.length, url: 'local-asset:' + id },
    ];
    try {
      const restored = await repository.importBundle({ project, assets: [{ id, name, mime, blob: new Blob([bytes], { type: mime }) }] });
      return restored.id;
    } finally { repository.close(); }
  `);
  await send('Page.navigate', { url: origin + '/?local=' + localId + '#/page/reader' });
  await wait('window.WenShu?.state().projectId === ' + JSON.stringify(localId)
    + ' && document.querySelector(".sd-reader [data-record-row=a] [data-attachment-open]")');
  await evaluate("document.addEventListener('securitypolicyviolation', event => { window.attachmentCsp = event.effectiveDirective + ' ' + event.blockedURI; });");
  await click('.sd-reader [data-record-row=a] [data-attachment-open]');
  await wait('document.querySelector("[data-attachment-preview]")');
  await openPreview();
  if (verifyEveryPreview) await verifyPreview(previewContext);
  assert.equal(await evaluate('return document.querySelector("[data-attachment-preview-host] a[download]").href.startsWith("blob:")'), true);
}

test('watermark settings preserve nested cancel and apply ordered fields, style and an existing image logo', {
  skip: !executable, timeout: 60000,
}, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  async function evaluate(body) {
    const outcome = await send('Runtime.evaluate', { expression: `(async () => { ${body} })()`, returnByValue: true, awaitPromise: true });
    if (outcome.exceptionDetails) throw Error(outcome.exceptionDetails.exception?.description ?? outcome.exceptionDetails.text);
    return outcome.result.value;
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 690, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: host.url });
  for (let attempt = 0; attempt < 100 && !await evaluate('return window.ready'); attempt++) await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(await evaluate('return window.ready'), true);
  await evaluate(`
    window.logoAsset = { name: '合成标志.png', mime: 'image/png', size: 128, url: 'local-asset:a_' + 'a'.repeat(32) };
    const {registerLocalMedia} = await import('/local-media.js');
    registerLocalMedia('watermark-test', { id: logoAsset.url.split(':')[1],
      blob: new Blob([Uint8Array.from(atob('${png}'), c => c.charCodeAt(0))], {type:'image/png'}) });
    window.logoUploads = [];
    await reopen(true, { uploadAttachment: async (file, check) => { check(); logoUploads.push(file.name); return logoAsset; }, listAttachmentAssets: async check => {
      check();
      return [logoAsset, { name: '远程.png', mime: 'image/png', size: 200, url: 'https://example.invalid/logo.png' }];
    } });
    window.q = selector => document.querySelector(selector);
    window.ctl = (selector, value, type = 'input') => {
      const control = q(selector);
      control.value = value;
      control.dispatchEvent(new Event(type, {bubbles:true}));
    };
    q('[data-action=field-add]').click();
  `);
  const click = selector => evaluate(`q(${JSON.stringify(selector)}).click()`);
  const saved = () => evaluate("return JSON.parse(q('[name=attachmentWatermark]').value)");
  await click('[data-field-type-toggle]');
  await click('[data-choose-type=attachment]');
  await click('[name=attachmentWatermarkEnabled]');
  assert.deepEqual(await saved(), {
    preset: 'inspection', title: '现场巡检', fields: [{type: 'time'}], background: '#000000', opacity: 50, fontSize: 'small',
  });
  await click('[data-watermark-preset=attendance]');
  assert.equal((await saved()).fontSize, 'small');
  await click('[data-watermark-preset=general]');
  await click('[data-watermark-edit]');
  assert.equal(await evaluate("return q('[data-watermark-remove]').disabled"), true);
  assert.deepEqual(await evaluate("return [...q('[data-watermark-add]').querySelectorAll('optgroup')].map(g => g.label)"),
    ['系统字段', '引用字段']);
  await evaluate("ctl('[data-watermark-add]', 'uploader', 'change')");
  await click('[data-watermark-remove="0"]');
  assert.deepEqual(await evaluate(`return [q('[data-watermark-fields]').textContent.includes('图片上传者'), q('[data-watermark-remove]').disabled]`),
    [true, true]);
  await click('[data-watermark-tab=style]');
  await evaluate(`
    window.selectWatermarkLogo = (name, type, bytes) => {
      const target = q('[data-watermark-local-logo]'), files = new DataTransfer();
      files.items.add(new File([bytes], name, { type }));
      target.files = files.files;
      target.dispatchEvent(new Event('change', { bubbles:true }));
    };
    selectWatermarkLogo('取消的标志.png', 'image/png', Uint8Array.of(1));
  `);
  assert.match(await evaluate("return q('[data-watermark-preview-draft] [data-attachment-watermark-logo]').src"), /^blob:/u);
  await evaluate("ctl('[data-watermark-title]', '取消的标题')");
  await click('[data-watermark-cancel]');
  assert.deepEqual(await evaluate('return logoUploads'), []);
  assert.equal((await saved()).title, '图片水印');
  await click('[data-watermark-edit]');
  await evaluate(`
    ctl('[data-watermark-title]', '交付照片');
    ctl('[data-watermark-add]', 'uploader', 'change');
    ctl('[data-watermark-add]', 'field:title', 'change');
  `);
  await click('[data-watermark-move="2"][data-direction="-1"]');
  await click('[data-watermark-orientation=landscape]');
  await click('[data-watermark-tab=style]');
  await evaluate(`
    ctl('[data-watermark-background]', '#123456');
    ctl('[data-watermark-opacity-slider]', '72');
    q('[data-watermark-font-size-choice=large]').click();
    q('[data-watermark-load-logos]').click();
  `);
  assert.equal(await evaluate("return q('[data-watermark-opacity]').value"), '72');
  assert.equal(await evaluate("return q('[data-watermark-font-size-choice=large]').getAttribute('aria-pressed')"), 'true');
  assert.deepEqual(await evaluate("return [...q('[data-watermark-logo-options]').options].map(o => o.text)"), ['请选择 Logo', '合成标志.png']);
  await evaluate("ctl('[data-watermark-logo-options]', '0', 'change')");
  assert.equal(await evaluate("return q('[data-watermark-preview-draft] [data-attachment-watermark-logo]')?.tagName"), 'IMG');
  await evaluate("selectWatermarkLogo('错误.txt', 'text/plain', 'text')");
  assert.match(await evaluate("return q('[data-watermark-error]').textContent"), /JPG、JPEG 或 PNG/);
  await evaluate(`selectWatermarkLogo('合成标志.png', 'image/png', Uint8Array.from(atob('${png}'), c => c.charCodeAt(0)))`);
  assert.match(await evaluate("return q('[data-watermark-preview-draft] [data-attachment-watermark-logo]').src"), /^blob:/u);
  assert.deepEqual(await evaluate('return logoUploads'), []);
  assert.ok(await evaluate("return q('[data-watermark-preview-draft]').getBoundingClientRect().right <= innerWidth"));
  if (process.env.WENSHU_SMART_SCREENSHOT_DIR) {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(process.env.WENSHU_SMART_SCREENSHOT_DIR, 'smart-watermark-style-narrow.png'), Buffer.from(data, 'base64'));
  }
  assert.equal(await evaluate("return q('footer button[type=submit]').disabled"), true);
  await click('[data-watermark-save]');
  assert.deepEqual(await evaluate('return logoUploads'), ['合成标志.png']);
  assert.equal(await evaluate("return q('footer button[type=submit]').disabled"), false);
  await evaluate("q('[data-panel-form] [name=title]').value = '项目图'; q('[data-panel-form]').requestSubmit();");
  assert.equal(await evaluate('return await editor.save()'), true);
  const field = await evaluate('return persisted.at(-1).tables[0].fields.at(-1)');
  assert.deepEqual(field.attachmentSettings.watermark, {
    preset: 'general', title: '交付照片', fields: [{type:'time'}, {type:'field',fieldId:'title'}, {type:'uploader'}],
    background: '#123456', opacity: 72, fontSize: 'large',
    logo: { name: '合成标志.png', mime: 'image/png', size: 128, url: 'local-asset:a_' + 'a'.repeat(32) },
  });
  await click(`th[data-field-id="${field.id}"] [data-action=field-edit]`);
  assert.deepEqual(await saved(), field.attachmentSettings.watermark);
  await click('[data-watermark-edit]');
  await evaluate('editor.setEditable(false)');
  assert.equal(await evaluate("return q('[data-watermark-modal]').hidden"), true);
  assert.equal(await evaluate('return persisted.length'), 1);
});

test('attachment display settings share previews and keep editable attachment order after reopening', {
  skip: !executable, timeout: 60000,
}, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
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
  const wait = async condition => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate('return Boolean(' + condition + ')')) return;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    assert.fail('Attachment layout did not reach ' + condition);
  };
  const press = async (key, code, virtualKey, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: virtualKey, modifiers });
  };
  const screenshot = async name => {
    const directory = process.env.WENSHU_SMART_SCREENSHOT_DIR;
    if (!directory) return;
    await mkdir(directory, { recursive: true });
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(directory, name + '.png'), Buffer.from(shot.data, 'base64'));
  };
  const viewport = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await viewport(1000, 710);
  await send('Page.navigate', { url: host.url });
  await wait('window.ready');
  await evaluate(`
    const { registerLocalMedia } = await import('/local-media.js');
    const makeDrawing = async (background, line, name, id, [width, height] = [320, 230]) => {
      const canvas = document.createElement('canvas'), pen = canvas.getContext('2d');
      canvas.width = width; canvas.height = height;
      pen.fillStyle = background; pen.fillRect(0, 0, width, height);
      pen.strokeStyle = line; pen.lineWidth = 2;
      for (let x = 34; x < 310; x += 24) { pen.beginPath(); pen.moveTo(x, 22); pen.lineTo(x, 208); pen.stroke(); }
      for (let y = 22; y < 220; y += 24) { pen.beginPath(); pen.moveTo(33, y); pen.lineTo(298, y); pen.stroke(); }
      pen.fillStyle = background; pen.fillRect(85, 58, 150, 114);
      pen.strokeStyle = '#f9fafb'; pen.lineWidth = 4; pen.strokeRect(86, 59, 148, 112);
      pen.beginPath(); pen.moveTo(158, 59); pen.lineTo(158, 171); pen.lineTo(235, 171); pen.moveTo(87, 109); pen.lineTo(235, 109); pen.stroke();
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      registerLocalMedia('attachment-gallery', { id, blob });
      return { name, mime: 'image/png', size: blob.size, url: 'local-asset:' + id };
    };
    const plans = [
      await makeDrawing('#155e75', '#3b8199', '首层平面图.png', 'a_' + 'a'.repeat(32)),
      await makeDrawing('#9a612c', '#b17b48', '二层平面图.png', 'a_' + 'b'.repeat(32), [1040, 700]),
    ];
    plans[1].watermark = { title:'合成交付水印', background:'#25334b', opacity:70, rows:[] };
    const fileId = 'a_' + 'c'.repeat(32);
    registerLocalMedia('attachment-gallery', { id: fileId, blob: new Blob(['图纸提交说明'], {type:'text/plain'}) });
    const files = [plans[0], { name: '提交说明.txt', mime: 'text/plain', url: 'local-asset:' + fileId }, plans[1]];
    const table = sample.tables[0];
    table.fields.splice(2, 0,
      { id: 'galleryFiles', title: '缩略图资料', type: 'attachment', width: 230, attachmentSettings: { display: 'thumbnail', cameraOnly: false } },
      { id: 'listFiles', title: '列表资料', type: 'attachment', width: 230, attachmentSettings: { display: 'list', cameraOnly: false } },
    );
    Object.assign(table.records[0].values, { galleryFiles: files, listFiles: files });
    window.q = selector => document.querySelector(selector);
    window.panel = () => q('.sd-attachment-panel');
    window.assetsButton = title => q('[data-attachment-title="' + title + '"] [data-attachment-open]');
    let uploads = 0;
    await reopen(true, { uploadAttachment(file, authorize) {
      authorize();
      const id = 'a_' + (++uploads).toString(16).padStart(32, 'd');
      registerLocalMedia('attachment-gallery', { id, blob: file });
      return { name: file.name, mime: file.type, url: 'local-asset:' + id };
    } });
  `);
  assert.equal(await evaluate(`
    const empty = q('[data-record-row=b] [data-attachment-title="列表资料"]');
    const manager = empty.querySelector('[data-attachment-open]');
    return getComputedStyle(empty.querySelector('[data-attachment-summary]')).display === 'none'
      && manager.getBoundingClientRect().width === empty.getBoundingClientRect().width;
  `), true, 'the management button fills an empty list attachment cell');
  const directImage = '[data-attachment-title="缩略图资料"] button[aria-label="查看 二层平面图.png"]';
  assert.equal(await evaluate(`const chip = q('${directImage}'); chip?.focus(); return !!chip && document.activeElement === chip`),
    true, 'the thumbnail can be activated directly with the keyboard');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  assert.deepEqual(await evaluate(`
    return [q('[data-attachment-image-position]')?.textContent, q('[data-attachment-image-viewer] img')?.alt];
  `), ['2 / 2', '二层平面图.png']);
  await wait('q("[data-attachment-image-viewer] img").naturalWidth === 1040');
  assert.equal(await evaluate(`
    const image = q('[data-attachment-image-viewer] img');
    const frame = image.parentElement.getBoundingClientRect(), bounds = image.getBoundingClientRect();
    return bounds.width < image.naturalWidth && bounds.width <= frame.width && bounds.height <= frame.height + 1
      && Math.abs(bounds.width / bounds.height - 1040 / 700) < 0.01;
  `), true, 'larger images shrink proportionally to fit the preview');
  await evaluate('q("[data-attachment-preview-close]").click()');
  assert.equal(await evaluate(`return !panel() && document.activeElement === q('${directImage}')`), true);
  await evaluate(`q('[data-attachment-title="缩略图资料"] button[aria-label="查看 提交说明.txt"]').click()`);
  assert.equal(await evaluate('return document.activeElement?.download'), '提交说明.txt', 'a download-only file focuses its download action');
  await press('Escape', 'Escape', 27);
  await evaluate("assetsButton('缩略图资料').click()");
  assert.deepEqual(await evaluate(`
    const items = [...panel().querySelectorAll('[data-attachment-list] li')];
    return [items.map(item => item.querySelector('.sd-attachment-filename').textContent),
      items.map(item => item.getBoundingClientRect().top),
      items.map(item => item.querySelector('[data-attachment-art]')?.getBoundingClientRect().height ?? 0)];
  `).then(([names, rows, sizes]) => [names, new Set(rows).size, sizes.every(height => height > 64)]),
  [['首层平面图.png', '提交说明.txt', '二层平面图.png'], 1, true], 'thumbnail mode lays out three readable tiles');
  await wait('[...panel().querySelectorAll("[data-attachment-list] img")].filter(image => image.naturalWidth > 0).length === 2');
  assert.equal(await evaluate('return panel().querySelector("[data-attachment-badge]").textContent'), 'TXT');
  await screenshot('smart-attachment-thumbnail-gallery');
  await evaluate(`panel().querySelector('[data-attachment-preview="0"]').click()`);
  await wait('q("[data-attachment-preview-host] img").naturalWidth === 320');
  const imageState = () => evaluate(`
    const viewer = q('[data-attachment-image-viewer]');
    return [viewer?.querySelector('[data-attachment-image-position]').textContent ?? null,
      viewer?.querySelector('img').alt ?? null, viewer?.querySelector('[data-attachment-image-previous]').disabled ?? null,
      viewer?.querySelector('[data-attachment-image-next]').disabled ?? null, !!viewer?.contains(document.activeElement)];
  `);
  assert.deepEqual(await imageState(), ['1 / 2', '首层平面图.png', true, false, true], 'preview starts on the activated image');
  const imageZoom = () => evaluate(`return {
    ratio:q('[data-attachment-zoom-value]')?.textContent ?? null,
    width:q('[data-attachment-image-viewer] img').getBoundingClientRect().width,
    height:q('[data-attachment-image-viewer] img').getBoundingClientRect().height,
    download:q('[data-attachment-image-viewer] a[download]')?.download ?? null,
  }`);
  const initialImage = await imageZoom();
  assert.deepEqual([initialImage.ratio, initialImage.download], ['100%', '首层平面图.png']);
  assert.deepEqual([initialImage.width, initialImage.height], [320, 230], 'a small image is not enlarged to fill its preview');
  await press('+', 'Equal', 187, 8);
  assert.equal((await imageZoom()).ratio, '110%', 'Shift+= zooms in by a single step');
  await press('=', 'Equal', 187);
  assert.equal((await imageZoom()).ratio, '121%', 'the unshifted equals key also zooms in');
  await press('=', 'Equal', 187, 2);
  assert.equal((await imageZoom()).ratio, '121%', 'a browser zoom chord does not zoom the image');
  await press('-', 'Minus', 189);
  assert.equal((await imageZoom()).ratio, '110%');
  await press('-', 'Minus', 189);
  await press('-', 'Minus', 189);
  assert.deepEqual(await imageZoom(), initialImage, 'keyboard zoom also stops at the image minimum');
  const wheel = (point, deltaY) => send('Input.dispatchMouseEvent', { type:'mouseWheel', ...point, deltaX:0, deltaY });
  const background = await evaluate(`
    const area = q('[data-attachment-image-scroll]').getBoundingClientRect();
    const point = { x:area.left + 8, y:area.top + 8 };
    if (document.elementFromPoint(point.x, point.y).tagName === 'IMG') throw Error('Expected image background');
    return point;
  `);
  await wheel(background, -100);
  assert.deepEqual(await imageZoom(), initialImage, 'wheeling outside the image leaves it at actual size');
  const zoomOut = '[data-attachment-zoom-out]';
  const zoomIn = '[data-attachment-zoom-in]';
  const clickZoom = selector => evaluate(`q(${JSON.stringify(selector)}).click()`);
  assert.equal(await evaluate(`return q(${JSON.stringify(zoomOut)}).disabled`), true);
  const imageSizeControl = '[data-attachment-image-tools] [data-attachment-zoom-reset]';
  assert.equal(await evaluate(`return q(${JSON.stringify(imageSizeControl)}).textContent`), '适应窗口');
  await evaluate(`q(${JSON.stringify(imageSizeControl)}).click()`);
  assert.equal(await evaluate(`return q(${JSON.stringify(imageSizeControl)}).textContent`), '实际大小');
  assert.equal(await evaluate(`
    const area = q('[data-attachment-image-scroll]');
    const image = area.querySelector('img');
    const bounds = image.getBoundingClientRect();
    return bounds.width > image.naturalWidth && Math.abs(bounds.width / bounds.height - 320 / 230) < 0.01
      && (Math.abs(bounds.width - area.clientWidth) < 1 || Math.abs(bounds.height - area.clientHeight) < 1);
  `), true, 'fit enlarges a small image to the available width or height');
  const smallFit = await imageZoom();
  await clickZoom(zoomOut);
  assert.ok(Math.abs((await imageZoom()).width - smallFit.width / 1.1) < 1);
  await evaluate(`q(${JSON.stringify(imageSizeControl)}).click()`);
  assert.deepEqual(await imageZoom(), initialImage, 'actual size restores both natural pixel dimensions');
  const originalImageBytes = await evaluate(`return (await (await fetch(q('[data-attachment-image-viewer] img').src)).blob()).size`);
  const imageInfo = () => evaluate(`return [...q('[data-attachment-image-info]').querySelectorAll('dd')].map(item => item.textContent)`);
  assert.equal(await evaluate(`return q('[data-attachment-image-info-toggle]')?.textContent`), '图片信息');
  await evaluate(`q('[data-attachment-image-info-toggle]').click()`);
  assert.deepEqual(await imageInfo(), [
    (originalImageBytes / 1024).toFixed(2) + ' KB', '320 × 230', 'PNG',
  ]);
  const imageRotation = () => evaluate(`
    const image = q('[data-attachment-image-viewer] img');
    const matrix = new DOMMatrix(getComputedStyle(image).transform);
    return [matrix.a, matrix.b, matrix.c, matrix.d].map(value => Math.round(value) || 0);
  `);
  await evaluate(`q('[data-attachment-image-rotate="right"]').click()`);
  assert.deepEqual(await imageRotation(), [0, 1, -1, 0]);
  assert.equal(await evaluate(`
    const image = q('[data-attachment-image-viewer] img');
    const frame = image.parentElement.getBoundingClientRect(), rotated = image.getBoundingClientRect();
    return Math.abs(rotated.width - 230) < 1 && Math.abs(rotated.height - 320) < 1
      && Math.abs(rotated.left + rotated.width / 2 - frame.left - frame.width / 2) < 1
      && Math.abs(rotated.top + rotated.height / 2 - frame.top - frame.height / 2) < 1;
  `), true, 'portrait rotation keeps an uncropped, centered image at its original dimensions');
  assert.equal((await imageInfo())[1], '320 × 230', 'rotation retains the original dimensions in the file information');
  await evaluate(`q(${JSON.stringify(imageSizeControl)}).focus()`);
  await press('0', 'Digit0', 48);
  assert.equal(await evaluate(`
    const area = q('[data-attachment-image-scroll]');
    const bounds = area.querySelector('img').getBoundingClientRect();
    return bounds.width <= area.clientWidth + 1 && bounds.height <= area.clientHeight + 1
      && Math.abs(bounds.height - area.clientHeight) < 1 && Math.abs(bounds.width / bounds.height - 230 / 320) < 0.01;
  `), true, 'keyboard fit accounts for the rotated dimensions');
  await press('0', 'Digit0', 48);
  assert.deepEqual(await imageZoom().then(image => [image.width, image.height]), [230, 320]);
  await evaluate(`q('[data-attachment-image-rotate="left"]').click()`);
  assert.deepEqual(await imageRotation(), [1, 0, 0, 1]);
  await evaluate(`q('[data-attachment-image-rotate="left"]').click()`);
  assert.deepEqual(await imageRotation(), [0, -1, 1, 0]);
  await evaluate(`q('[data-attachment-image-info-toggle]').click()`);
  await clickZoom(zoomIn);
  const enlargedImage = await imageZoom();
  assert.equal(enlargedImage.ratio, '110%');
  assert.deepEqual([enlargedImage.width, enlargedImage.height], [253, 352], 'the rotated image still scales by the selected zoom');
  await clickZoom(zoomIn);
  const secondZoom = await imageZoom();
  assert.equal(secondZoom.ratio, '121%');
  assert.ok(Math.abs(secondZoom.width - 230 * 1.21) < 1 && Math.abs(secondZoom.height - 320 * 1.21) < 1);
  await clickZoom(zoomOut);
  assert.deepEqual(await imageZoom(), enlargedImage);
  assert.equal(await evaluate(`
    const area = q('[data-attachment-image-scroll]');
    return area.scrollHeight > area.clientHeight;
  `), true, 'enlarged image remains scrollable along the overflowing axis');
  await evaluate('q("[data-attachment-fullscreen]").click()');
  assert.equal(await evaluate(`
    const rect = panel().getBoundingClientRect();
    return panel().getAttribute('aria-modal') === 'true' && rect.width === innerWidth && rect.height === innerHeight;
  `), true);
  await press('ArrowRight', 'ArrowRight', 39);
  assert.deepEqual(await imageState(), ['2 / 2', '二层平面图.png', false, true, true], 'image navigation skips the interleaved text attachment');
  assert.deepEqual(await imageRotation(), [1, 0, 0, 1], 'rotation belongs to the previous image view');
  await wait('q("[data-attachment-image-viewer] img").complete && q("[data-attachment-image-viewer] img").naturalWidth === 1040');
  assert.deepEqual(await imageZoom().then(({ratio, download}) => [ratio, download]), ['110%', '二层平面图.png']);
  assert.match(await evaluate('return q("[data-attachment-image-overlay]").textContent'), /合成交付水印/);
  await evaluate('q("[data-attachment-image-previous]").focus()');
  await press('Tab', 'Tab', 9);
  assert.equal(await evaluate('return document.activeElement === q("[data-attachment-image-viewer] a[download]")'), true,
    'full-window preview keeps keyboard focus inside the viewer');
  const downloadPath = await mkdtemp(path.join(tmpdir(), 'wenshu-image-preview-'));
  t.after(() => rm(downloadPath, { recursive:true, force:true }));
  const original = Buffer.from(await evaluate(`
    return Array.from(new Uint8Array(await (await fetch(q('[data-attachment-image-viewer] img').src)).arrayBuffer()));
  `));
  await cdp.send('Browser.setDownloadBehavior', { behavior:'allow', downloadPath });
  await evaluate('q("[data-attachment-image-viewer] a[download]").click()');
  let downloaded;
  for (let tries = 0; tries < 80 && !downloaded; tries++) {
    try { downloaded = await readFile(path.join(downloadPath, '二层平面图.png')); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  assert.deepEqual(downloaded, original, 'the current image downloads unchanged');
  await press('Escape', 'Escape', 27);
  assert.equal(await evaluate('return !panel().hasAttribute("data-attachment-full-window") && !!q("[data-attachment-image-viewer]")'), true);
  assert.equal((await imageZoom()).ratio, '110%');
  await evaluate(`q(${JSON.stringify(imageSizeControl)}).click()`);
  const fitted = await imageZoom();
  assert.equal(fitted.ratio, Math.round(fitted.width / 1040 * 100) + '%');
  assert.ok(fitted.width < 1040 && fitted.height < 700);
  await evaluate(`q(${JSON.stringify(imageSizeControl)}).click()`);
  const actual = await imageZoom();
  assert.deepEqual([actual.width, actual.height], [1040, 700], 'actual size makes a large image scrollable at 1:1');
  assert.equal(await evaluate(`
    const area = q('[data-attachment-image-scroll]');
    return area.scrollWidth >= 1040 && area.scrollHeight >= 700;
  `), true);
  const viewGeometry = () => evaluate(`
    const area = q('[data-attachment-image-scroll]'), image = area.querySelector('img').getBoundingClientRect();
    const rect = area.getBoundingClientRect();
    return { left:image.left, top:image.top, width:image.width, height:image.height,
      x:rect.left + area.clientWidth * .35, y:rect.top + area.clientHeight * .4,
      scrollX:area.scrollLeft, scrollY:area.scrollTop };
  `);
  const beforeWheel = await viewGeometry();
  const pointer = { x:beforeWheel.x, y:beforeWheel.y };
  await wheel(pointer, -100);
  const enlargedByWheel = await viewGeometry();
  assert.ok(Math.abs(enlargedByWheel.width - 1149.4) < 2, 'the wheel zooms the image by its delta');
  assert.equal((await imageZoom()).ratio, '111%');
  assert.ok(Math.abs((pointer.x - enlargedByWheel.left) / enlargedByWheel.width - (pointer.x - beforeWheel.left) / beforeWheel.width) < .002);
  assert.ok(Math.abs((pointer.y - enlargedByWheel.top) / enlargedByWheel.height - (pointer.y - beforeWheel.top) / beforeWheel.height) < .002);

  await send('Input.dispatchMouseEvent', { type:'mousePressed', ...pointer, button:'left', buttons:1, clickCount:1 });
  const destination = { x:pointer.x + 60, y:pointer.y + 45 };
  await send('Input.dispatchMouseEvent', { type:'mouseMoved', ...destination, button:'left', buttons:1 });
  await send('Input.dispatchMouseEvent', { type:'mouseReleased', ...destination, button:'left', buttons:0, clickCount:1 });
  const panned = await viewGeometry();
  assert.equal(panned.scrollX, enlargedByWheel.scrollX - 60);
  assert.equal(panned.scrollY, enlargedByWheel.scrollY - 45);
  await send('Input.dispatchMouseEvent', { type:'mouseMoved', ...pointer, buttons:0 });
  assert.deepEqual(await viewGeometry(), panned, 'releasing the mouse ends the drag');
  await wheel(pointer, -4000);
  assert.deepEqual(await imageZoom().then(({ratio, width, height}) => [ratio, width, height]), ['500%', 5200, 3500]);
  await wheel(pointer, 4000);
  assert.deepEqual(await imageZoom(), fitted, 'the wheel stops at the fit minimum for large images');

  await evaluate(`for (let click = 0; click < 32; click++) q(${JSON.stringify(zoomIn)}).click();`);
  assert.deepEqual(await imageZoom().then(({ratio, width, height}) => [ratio, width, height]), ['500%', 5200, 3500]);
  assert.equal(await evaluate(`return q(${JSON.stringify(zoomIn)}).disabled`), true);
  await evaluate(`for (let click = 0; click < 64; click++) q(${JSON.stringify(zoomOut)}).click();`);
  assert.deepEqual(await imageZoom(), fitted, 'large images shrink down to the fit limit');
  assert.equal(await evaluate(`return q(${JSON.stringify(zoomOut)}).disabled`), true);
  await evaluate(`q(${JSON.stringify(imageSizeControl)}).click()`);
  assert.deepEqual(await imageZoom(), fitted);
  await press('ArrowRight', 'ArrowRight', 39);
  assert.deepEqual(await imageState(), ['2 / 2', '二层平面图.png', false, true, true], 'next stops at the final image');
  await screenshot('smart-attachment-image-browsing');
  await evaluate(`
    const clipboard = new DataTransfer();
    clipboard.items.add(new File(['交付清单'], '交付清单.txt', {type:'text/plain'}));
    q('[data-attachment-image-viewer]').dispatchEvent(new ClipboardEvent('paste', {
      bubbles: true, cancelable: true, clipboardData: clipboard,
    }));
  `);
  await wait('panel().textContent.includes("交付清单.txt") && panel().getAttribute("aria-busy") === "false"');
  assert.deepEqual(await imageState(), ['2 / 2', '二层平面图.png', false, true, true], 'a paste upload preserves the final image boundary');
  await evaluate('q("[data-attachment-image-previous]").click()');
  assert.deepEqual(await imageState(), ['1 / 2', '首层平面图.png', true, false, true]);
  await press('Escape', 'Escape', 27);
  assert.equal(await evaluate(`
    return !!panel() && !q('[data-attachment-image-viewer]') && document.activeElement === q('[data-attachment-preview="0"]');
  `), true, 'closing the image restores the tile that opened the preview');
  await evaluate(`
    const transfer = new DataTransfer();
    transfer.items.add(new File(['修订记录'], '修订记录.txt', {type:'text/plain'}));
    panel().querySelector('[data-attachment-list]').dispatchEvent(new DragEvent('drop', {
      bubbles: true, cancelable: true, dataTransfer: transfer,
    }));
  `);
  await wait('panel().textContent.includes("修订记录.txt") && panel().getAttribute("aria-busy") === "false"');
  assert.equal(await evaluate('return panel().contains(document.activeElement)'), true, 'the populated gallery remains keyboard operable after a drop');
  await evaluate('panel().querySelector("[data-attachment-close]").click(); assetsButton("列表资料").click()');
  await wait('[...panel().querySelectorAll("[data-attachment-list] img")].some(image => image.naturalWidth === 320)');
  assert.deepEqual(await evaluate(`
    const items = [...panel().querySelectorAll('[data-attachment-list] li')];
    return [new Set(items.map(item => item.offsetTop)).size,
      items.every(item => item.querySelector('[data-attachment-art]').getBoundingClientRect().height <= 28),
      items.every(item => !!item.querySelector('a[download]'))];
  `), [3, true, true], 'list mode retains thumbnails, one row per file, and download links');
  await screenshot('smart-attachment-file-list');
  const searchAttachments = value => evaluate(`
    const search = q('[data-attachment-list-search]');
    if (!search || search.hidden) return false;
    search.focus();
    search.value = ${JSON.stringify(value)};
    search.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  `);
  const visibleAttachments = () => evaluate(`
    return [...panel().querySelectorAll('[data-attachment-list] li:not([hidden]) .sd-attachment-filename')]
      .map(item => item.textContent);
  `);
  assert.equal(await searchAttachments('  二层平面图.PNG  '), true, 'a cell with several files offers filename search');
  assert.deepEqual(await visibleAttachments(), ['二层平面图.png']);
  assert.equal(await evaluate(`return q('[data-attachment-reorder="2"]').getClientRects().length`), 0);
  await evaluate(`q('[data-attachment-preview="2"]').click()`);
  assert.deepEqual(await imageState(), ['2 / 2', '二层平面图.png', false, true, true], 'list mode opens the same viewer');
  await evaluate('q("[data-attachment-preview-close]").click()');
  assert.equal(await evaluate(`return document.activeElement === q('[data-attachment-preview="2"]')`), true);
  assert.deepEqual(await visibleAttachments(), ['二层平面图.png'], 'closing preview preserves the filename filter');
  await evaluate(`const remove = panel().querySelector('[data-attachment-remove="2"]'); remove.focus(); remove.click()`);
  assert.deepEqual(await visibleAttachments(), []);
  assert.equal(await evaluate(`return document.activeElement === q('[data-attachment-list-search]')`), true);
  assert.match(await evaluate(`return q('[data-attachment-list-empty]').textContent`), /没有匹配的附件/);
  await press('Escape', 'Escape', 27);
  assert.deepEqual(await visibleAttachments(), ['首层平面图.png', '提交说明.txt'], 'the same filter only removed the original matching file');
  await evaluate(`q('[data-attachment-remove="1"]').click()`);
  assert.deepEqual(await evaluate(`
    return [q('[data-attachment-list-search]').hidden, document.activeElement.getAttribute('aria-label')];
  `), [true, '移除 首层平面图.png'], 'a single file needs no search input');
  await press('Escape', 'Escape', 27);
  assert.equal(await evaluate('return !panel() && document.activeElement === assetsButton("列表资料")'), true);
  await viewport(350, 540);
  await evaluate(`
    window.imageReadAllowed = true;
    await reopen(false, { documentPreview: {
      accepts: () => false,
      captureAccess: () => () => { if (!imageReadAllowed) throw Error('附件访问已撤销'); },
    } });
  `);
  const readOnlyChip = '[data-attachment-title="列表资料"] button[aria-label="查看 首层平面图.png"]';
  await evaluate(`const item = q('${readOnlyChip}'); item.scrollIntoView(); item.click()`);
  assert.deepEqual(await imageState(), ['1 / 2', '首层平面图.png', true, false, true], 'a file name starts the read-only preview');
  await press('Escape', 'Escape', 27);
  assert.equal(await evaluate(`return !panel() && document.activeElement === q('${readOnlyChip}')`), true);
  await evaluate("const button = assetsButton('缩略图资料'); button.scrollIntoView(); button.click()");
  assert.deepEqual(await evaluate(`
    const rect = panel().getBoundingClientRect();
    return [rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
      !!panel().querySelector('[data-attachment-preview="0"]'),
      !!panel().querySelector('a[download]'),
      !!panel().querySelector('[data-attachment-remove],[data-attachment-local],[data-attachment-cloud]')];
  `), [true, true, true, false], 'read-only narrow panels retain previews and downloads and fit the viewport');
  assert.equal(await searchAttachments('二层'), true);
  assert.deepEqual(await visibleAttachments(), ['二层平面图.png'], 'read-only visitors can filter their visible attachments');
  await evaluate(`q('[data-attachment-preview="2"]').click()`);
  assert.deepEqual(await imageState(), ['2 / 2', '二层平面图.png', false, true, true], 'a narrow read-only panel opens the requested image');
  assert.equal(await evaluate(`
    const viewer = q('[data-attachment-image-viewer]').getBoundingClientRect(), shell = panel().getBoundingClientRect();
    return viewer.left >= 0 && viewer.right <= innerWidth && shell.bottom <= innerHeight
      && q('[data-attachment-image-previous]').getClientRects().length > 0;
  `), true);
  await press('ArrowLeft', 'ArrowLeft', 37);
  assert.deepEqual(await imageState(), ['1 / 2', '首层平面图.png', true, false, true]);
  await evaluate('q("[data-attachment-fullscreen]").click()');
  assert.equal(await evaluate(`
    const area = q('[data-attachment-image-scroll]').getBoundingClientRect();
    return area.left >= 0 && area.right <= innerWidth && area.height > 240
      && q('[data-attachment-image-viewer] a[download]').download === '首层平面图.png';
  `), true, 'narrow read-only full-window preview keeps the image and original download visible');
  await wait('q("[data-attachment-image-viewer] img").complete && q("[data-attachment-image-viewer] img").naturalWidth === 320');
  await wait(`Math.abs(q('[data-attachment-image-scroll]').firstElementChild.getBoundingClientRect().width
    - q('[data-attachment-image-scroll]').clientWidth) < 1`);
  await evaluate(`q(${JSON.stringify(imageSizeControl)}).click()`);
  const fullWindowFit = await evaluate(`
    const area = q('[data-attachment-image-scroll]');
    const image = area.querySelector('img').getBoundingClientRect();
    return { width:image.width, height:image.height, availableWidth:area.clientWidth, availableHeight:area.clientHeight,
      sizeAction:q(${JSON.stringify(imageSizeControl)}).textContent };
  `);
  assert.equal(fullWindowFit.sizeAction, '实际大小');
  assert.ok(fullWindowFit.width > 320 && Math.abs(fullWindowFit.width - fullWindowFit.availableWidth) < 1
    && Math.abs(fullWindowFit.width / fullWindowFit.height - 320 / 230) < 0.01, JSON.stringify(fullWindowFit));
  await evaluate('window.imageReadAllowed = false; editor.refreshAttachmentAccess()');
  assert.equal(await evaluate('return !panel() && document.activeElement === assetsButton("缩略图资料")'), true,
    'revoking read access closes the full-window image and restores focus');

  assert.equal(await evaluate('return !!q("[data-attachment-reorder]")'), false);
  await viewport(1000, 710);
  await evaluate('await reopen(true); assetsButton("缩略图资料").click()');
  const readOrder = () => evaluate(`return [...panel().querySelectorAll('.sd-attachment-filename')].map(item => item.textContent)`);
  assert.equal(await evaluate(`return q('[data-attachment-reorder="0"]')?.draggable ?? false`), true);
  await evaluate(`q('[data-attachment-reorder="0"]').click(); q('[data-attachment-preview="0"]').click()`);
  await press('Escape', 'Escape', 27);
  assert.equal(await evaluate(`return !q('[data-attachment-image-viewer]') && document.activeElement === q('[data-attachment-preview="0"]')`), true);
  const [dragSource, dragTarget] = await evaluate(`
    return ['[data-attachment-reorder="0"]', '[data-attachment-index="2"]'].map(selector => {
      const bounds = q(selector).getBoundingClientRect();
      return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    });
  `);
  const mouse = (type, point, buttons) => send('Input.dispatchMouseEvent', {
    type, ...point, button: buttons > 0 || type !== 'mouseMoved' ? 'left' : 'none', buttons, clickCount: 1,
  });
  let dragData;
  const stopIntercepting = cdp.on('Input.dragIntercepted', ({ data }, incomingSession) => {
    if (incomingSession === sessionId) dragData = data;
  });
  await send('Input.setInterceptDrags', { enabled: true });
  try {
    await mouse('mouseMoved', dragSource, 0);
    await mouse('mousePressed', dragSource, 1);
    await mouse('mouseMoved', { x: dragSource.x + 8, y: dragSource.y }, 1);
    if (!dragData) await mouse('mouseMoved', dragTarget, 1);
    assert.ok(dragData, 'Chrome starts dragging the attachment handle');
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await send('Input.dispatchDragEvent', { type, ...dragTarget, data: dragData });
    }
    await mouse('mouseReleased', dragTarget, 0);
  } finally {
    stopIntercepting();
    await send('Input.setInterceptDrags', { enabled: false });
  }
  assert.deepEqual(await readOrder(), ['提交说明.txt', '二层平面图.png', '首层平面图.png']);
  assert.equal(await evaluate(`return document.activeElement === q('[data-attachment-reorder="2"]')`), true);
  await press('ArrowLeft', 'ArrowLeft', 37);
  assert.deepEqual(await readOrder(), ['提交说明.txt', '首层平面图.png', '二层平面图.png']);
  await evaluate(`q('[data-attachment-reorder="2"]').focus(); q('[data-attachment-reorder="2"]').click()`);
  await press('Escape', 'Escape', 27);
  assert.equal(await evaluate(`return q('[data-attachment-reorder="2"]').getAttribute('aria-pressed')`), 'false');
  await evaluate(`q('[data-attachment-reorder="2"]').click(); q('[data-attachment-reorder="0"]').click()`);
  const savedOrder = ['二层平面图.png', '提交说明.txt', '首层平面图.png'];
  assert.deepEqual(await readOrder(), savedOrder);
  await evaluate(`q('[data-attachment-close]').click(); assetsButton('列表资料').click()`);
  assert.deepEqual(await readOrder(), ['首层平面图.png', '提交说明.txt', '二层平面图.png'], 'sorting one cell keeps its matching neighbor intact');
  await evaluate(`q('[data-attachment-reorder="1"]').focus()`);
  await press('ArrowUp', 'ArrowUp', 38);
  const listOrder = ['提交说明.txt', '首层平面图.png', '二层平面图.png'];
  assert.deepEqual(await readOrder(), listOrder);
  await evaluate(`q('[data-attachment-close]').click()`);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(false); assetsButton("缩略图资料").click()');
  assert.deepEqual(await readOrder(), savedOrder);
  assert.equal(await evaluate('return !!q("[data-attachment-reorder]")'), false);
  await evaluate(`q('[data-attachment-close]').click(); assetsButton('列表资料').click()`);
  assert.deepEqual(await readOrder(), listOrder);
});
