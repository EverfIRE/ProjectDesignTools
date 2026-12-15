import assert from 'node:assert/strict';
import test from 'node:test';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { read, utils } from '../public/vendor/spreadsheet/xlsx.mjs';
import { openPortableZip } from '../public/core/portable-archive.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

async function setup(t) {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => {
    try { cdp?.close(); await browser?.dispose(); }
    finally { await host.close(); }
  });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const evaluate = async code => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression: `(async () => {${code}})()`, awaitPromise: true, returnByValue: true,
    });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  async function wait(expression) {
    for (let attempt = 0; attempt < 160; attempt++) {
      if (await evaluate(`return Boolean(${expression});`)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(`Browser did not reach ${expression}`);
  }
  await send('Page.navigate', { url: host.url });
  await wait('window.ready');
  return { evaluate, wait };
}

test('Chrome exports the current view as typed XLSX without formulas or writes', { skip: !executable, timeout: 30000 }, async t => {
  const { evaluate, wait } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields = [
      { id:'title', title:'任务', type:'text' }, { id:'amount', title:'数量', type:'number' },
      { id:'confirmed', title:'确认', type:'checkbox' }, { id:'private', title:'仅内部', type:'text' },
      { id:'files', title:'证据', type:'attachment' }, { id:'total', title:'合计', type:'formula', formula:'=[@amount]*2' },
    ];
    table.views = [{ id:'filtered', title:'对外清单', type:'grid', options:{
      hiddenFieldIds:['private'], fieldOrder:['title','confirmed','amount','total','files','private'],
      filters:[{ fieldId:'amount', operator:'gte', value:1 }], sorts:[{ fieldId:'amount', direction:'desc' }],
    } }];
    table.records = [
      { id:'a', values:{ title:'  =1+2', amount:2, confirmed:false, private:'私密字段', files:[{
        url:'/api/projects/p_demo/assets/a_${'1'.repeat(32)}', name:'回执.png', mime:'image/png', size:16,
      }] } },
      { id:'b', values:{ title:'0017', amount:5, confirmed:true, private:'不应导出' } },
      { id:'c', values:{ title:'被筛选掉', amount:0, confirmed:true } },
    ];
    sample.tables.push({ id:'other', title:'季度数据', fields:[{ id:'code', title:'编码', type:'text' }],
      records:[{ id:'other-row', values:{ code:'其他表' } }], views:[{ id:'other-grid', title:'核对视图', type:'grid' }],
    });
    const makeUrl = URL.createObjectURL.bind(URL);
    const blobs = new Map();
    URL.createObjectURL = blob => { const url = makeUrl(blob); blobs.set(url, blob); return url; };
    HTMLAnchorElement.prototype.click = function () { window.xlsxDownload = { blob:blobs.get(this.href), name:this.download }; };
  `);

  for (const editable of [true, false]) {
    await evaluate(`await reopen(${editable}); window.xlsxDownload = null; window.beforeXlsx = JSON.stringify(editor.getDocument());`);
    const offered = await evaluate(`
      document.querySelector('#app [data-action=export]').click();
      return Boolean(document.querySelector('#app [data-action=export-xlsx]'));
    `);
    assert.equal(offered, true, 'existing export panel offers a local XLSX download');
    await evaluate(`document.querySelector('#app [data-action=export-xlsx]').click();`);
    await wait('window.xlsxDownload?.blob');
    const download = await evaluate(`
      const { blob, name } = window.xlsxDownload;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return { bytes: Array.from(bytes), name, mime:blob.type, unchanged:JSON.stringify(editor.getDocument()) === beforeXlsx, saves:persisted.length };
    `);
    assert.equal(download.mime, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.match(download.name, /\.xlsx$/u);
    assert.deepEqual([download.unchanged, download.saves], [true, 0]);
    const workbook = read(Uint8Array.from(download.bytes));
    assert.equal(workbook.SheetNames.length, 1);
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    assert.deepEqual(utils.sheet_to_json(sheet, { header:1, defval:null }), [
      ['任务', '确认', '数量', '合计', '证据'], ['0017', true, 5, 10, null], ['  =1+2', false, 2, 4, '回执.png'],
    ]);
    assert.equal(sheet.A3.t, 's');
    assert.equal(sheet.A3.f, undefined);
    assert.equal(sheet.D2.t, 'n');
    assert.equal(sheet.D2.f, undefined);

    await evaluate(`
      window.xlsxDownload = null;
      document.querySelector('#app [data-action=panel-cancel]').click();
      document.querySelector('#app [data-action=view-menu][data-table-id=other][data-view-id=other-grid]').click();
    `);
    const viewExport = await evaluate(`return Boolean(document.querySelector('#app [data-action=view-export]'));`);
    assert.equal(viewExport, true, 'a nonactive grid offers its own export menu');
    await evaluate(`
      document.querySelector('#app [data-action=view-export]').click();
      document.querySelector('#app [data-action=export-xlsx]').click();
    `);
    await wait('window.xlsxDownload?.blob');
    const other = await evaluate(`
      const { blob, name } = window.xlsxDownload;
      return { bytes:Array.from(new Uint8Array(await blob.arrayBuffer())), name,
        currentTable:editor.getDocument().activeTableId, unchanged:JSON.stringify(editor.getDocument()) === beforeXlsx };
    `);
    assert.match(other.name, /季度数据-核对视图\.xlsx$/u);
    assert.deepEqual([other.currentTable, other.unchanged], ['t', true]);
    const otherWorkbook = read(Uint8Array.from(other.bytes));
    assert.deepEqual(utils.sheet_to_json(otherWorkbook.Sheets[otherWorkbook.SheetNames[0]], { header:1 }), [['编码'], ['其他表']]);
  }

  await evaluate(`
    window.currentViewer = 'reader-one';
    await reopen(false, { readViewerContactId:() => window.currentViewer });
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      postMessage(message, ...args) {
        if (message.task === 'export-rows-xlsx') window.continueXlsx = () => super.postMessage(message, ...args);
        else super.postMessage(message, ...args);
      }
    };
    window.xlsxDownload = null;
    document.querySelector('#app [data-action=export]').click();
    document.querySelector('#app [data-action=export-xlsx]').click();
  `);
  await wait('window.continueXlsx');
  await evaluate(`window.currentViewer = 'reader-two'; window.continueXlsx();`);
  await wait(`document.querySelector('#app [data-panel-error]')?.textContent.includes('查看者已改变')`);
  assert.equal(await evaluate('return Boolean(window.xlsxDownload);'), false);
});

test('Chrome exports a selected view ZIP with typed Excel and authorized original attachments', { skip: !executable, timeout: 30000 }, async t => {
  const { evaluate, wait } = await setup(t);
  const original = Uint8Array.from([0, 17, 248, 13, 0, 255]);
  const projectAsset = digit => '/api/projects/p_demo/assets/a_' + digit.repeat(32);
  const external = 'https://example.invalid/report.docx';
  await evaluate(`
    const { createSmartAttachmentSource } = await import('/smart-document-attachment-source.js');
    const asset = (digit, name) => ({url:'/api/projects/p_demo/assets/a_' + digit.repeat(32),name,mime:'image/png',size:6});
    const include = filter => ({ fieldId:'amount',operator:'gte',value:filter });
    sample.tables.push({
      id:'proof',title:'归档表',
      fields:[{id:'title',title:'标题',type:'text'},{id:'amount',title:'金额',type:'number'},
        {id:'ready',title:'确认',type:'checkbox'},{id:'files',title:'附件',type:'attachment'},
        {id:'hidden',title:'隐藏附件',type:'attachment'}],
      records:[{id:'included',values:{title:'  =1+2',amount:7,ready:true,files:[asset('1','回执.png'),{url:${JSON.stringify(external)},name:'云端报告.docx'}],hidden:[asset('2','隐藏.png')]}},
        {id:'excluded',values:{title:'不导出',amount:0,ready:false,files:[asset('3','筛掉.png')]}}],
      views:[{id:'proof-grid',title:'公开清单',type:'grid',options:{hiddenFieldIds:['hidden'],filters:[include(1)]}},
        {id:'empty-grid',title:'空视图',type:'grid',options:{filters:[include(15)]}}],
    });
    window.exportViewer = 'reader-one';
    window.exportReads = [];
    window.exportSession = { room:{projectId:'p_demo',token:'fixture-token'} };
    const source = createSmartAttachmentSource(exportSession,
      {shared:true,projectId:'p_demo'}, () => {}, () => {});
    const nativeFetch = window.fetch;
    window.fetch = async (path, init) => {
      if (!String(path).startsWith('/api/projects/p_demo/assets/') && path !== ${JSON.stringify(external)}) return nativeFetch(path, init);
      exportReads.push([path,init.headers?.Authorization]);
      if (path !== ${JSON.stringify(projectAsset('1'))}) throw Error('unexpected attachment requested');
      if (window.delayExportRead) await new Promise(resolve => { window.releaseExportRead = resolve; });
      return new Response(Uint8Array.from(${JSON.stringify([...original])}), {headers:{'content-type':'image/png'}});
    };
    const createURL = URL.createObjectURL.bind(URL), blobs = new Map();
    URL.createObjectURL = blob => {const url=createURL(blob);blobs.set(url,blob);return url;};
    HTMLAnchorElement.prototype.click = function () {window.viewZip={blob:blobs.get(this.href),name:this.download};};
    await reopen(false,{exportAttachments:source.exportFiles,workbookPreview:source.workbookPreview,readViewerContactId:() => exportViewer});
    window.beforeZip = JSON.stringify(editor.getDocument());
    window.beforeViewTitle = document.querySelector('#app .sd-view-heading h2').textContent;
    window.openZipView = viewId => {
      const menu = document.querySelector('#app [data-action=view-menu][data-view-id="' + viewId + '"]');
      menu.focus(); menu.click();
      document.querySelector('#app [data-action=view-export]').click();
    };
    window.confirmZip = () => {
      document.querySelector('#app [data-action=export-view-zip]').click();
      document.querySelector('#app [data-panel-form]').requestSubmit();
    };
    openZipView('proof-grid');
  `);
  assert.equal(await evaluate("return document.querySelector('#app [data-action=export-view-zip]')?.textContent"), '压缩包（带附件）');
  await evaluate('confirmZip()');
  await wait('window.viewZip?.blob');
  const captureZip = async () => evaluate(`
    const {blob,name} = window.viewZip;
    return {bytes:Array.from(new Uint8Array(await blob.arrayBuffer())),name,
      sameView:document.querySelector('#app .sd-view-heading h2').textContent === beforeViewTitle,
      unchanged:JSON.stringify(editor.getDocument()) === beforeZip, saves:persisted.length,
      focusView:document.activeElement.dataset.viewId, reads:exportReads};
  `);
  const download = await captureZip();
  assert.match(download.name, /归档表-公开清单\.zip$/u);
  assert.deepEqual([download.sameView, download.unchanged, download.saves, download.focusView], [true, true, 0, 'proof-grid']);
  assert.deepEqual(download.reads, [[projectAsset('1'), 'Bearer fixture-token']]);
  const archive = await openPortableZip(new Blob([Uint8Array.from(download.bytes)]));
  const names = [...archive.entries.keys()];
  assert.equal(names.length, 3);
  assert.ok(names.includes('表格.xlsx'));
  const workbook = read(new Uint8Array(await (await archive.read('表格.xlsx')).arrayBuffer()));
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = utils.sheet_to_json(sheet, {header:1,defval:null});
  assert.deepEqual(rows[0], ['标题','金额','确认','附件']);
  assert.deepEqual(rows[1].slice(0,3), ['  =1+2',7,true]);
  assert.match(rows[1][3], /回执\.png/u);
  assert.equal(rows.length, 2);
  assert.equal(sheet.A2.f, undefined);
  assert.deepEqual(new Uint8Array(await (await archive.read(names.find(name => name.startsWith('attachments/')))).arrayBuffer()), original);
  assert.deepEqual(JSON.parse(await (await archive.read('云文档链接.json')).text()), [{name:'云端报告.docx',url:external}]);

  await evaluate(`
    window.viewZip=null; exportReads.length=0; openZipView('proof-grid');
    document.querySelector('#app [data-action=export-view-zip]').click();
  `);
  assert.equal(await evaluate("return document.querySelector('input[name=attachmentNaming][value=original-name]')?.labels[0].textContent"), '附件名称');
  await evaluate(`
    document.querySelector('input[name=attachmentNaming][value=original-name]').click();
    document.querySelector('#app [data-panel-form]').requestSubmit();
  `);
  await wait('window.viewZip?.blob');
  const originalNameDownload = await captureZip();
  assert.deepEqual([originalNameDownload.sameView, originalNameDownload.unchanged, originalNameDownload.saves], [true, true, 0]);
  assert.deepEqual(originalNameDownload.reads, [[projectAsset('1'), 'Bearer fixture-token']]);
  const originalNameArchive = await openPortableZip(new Blob([Uint8Array.from(originalNameDownload.bytes)]));
  assert.deepEqual([...originalNameArchive.entries.keys()], ['表格.xlsx', 'attachments/回执.png', '云文档链接.json']);
  assert.deepEqual(new Uint8Array(await (await originalNameArchive.read('attachments/回执.png')).arrayBuffer()), original);

  await evaluate(`
    window.viewZip=null; openZipView('empty-grid');
    document.querySelector('#app [data-action=export-view-zip]').click();
  `);
  assert.equal(await evaluate("return Boolean(document.querySelector('[name=attachmentNaming]'))"), false);
  assert.match(await evaluate("return document.querySelector('[data-panel-form]').textContent"), /仅包含 Excel/u);
  await evaluate("document.querySelector('#app [data-panel-form]').requestSubmit()");
  await wait('window.viewZip?.blob');
  const empty = await captureZip();
  const emptyArchive = await openPortableZip(new Blob([Uint8Array.from(empty.bytes)]));
  assert.deepEqual([...emptyArchive.entries.keys()], ['表格.xlsx']);
  assert.equal(empty.reads.length, 1, 'empty view does not read files');

  await evaluate(`
    window.viewZip=null;
    const toolbar = document.querySelector('#app [data-action=export]');
    toolbar.focus(); toolbar.click();
  `);
  assert.equal(await evaluate("return document.querySelector('#app [data-action=export-view-zip]')?.textContent"), '压缩包（带附件）');
  await evaluate('confirmZip()');
  await wait('window.viewZip?.blob');
  const toolbar = await captureZip();
  assert.deepEqual([toolbar.sameView, toolbar.unchanged, toolbar.saves, toolbar.reads.length], [true, true, 0, 1]);
  assert.equal(await evaluate("return document.activeElement.matches('#app [data-action=export]')"), true);
  const toolbarArchive = await openPortableZip(new Blob([Uint8Array.from(toolbar.bytes)]));
  assert.deepEqual([...toolbarArchive.entries.keys()], ['表格.xlsx']);

  await evaluate("window.viewZip=null; window.delayExportRead=true; openZipView('proof-grid'); confirmZip()");
  await wait('window.releaseExportRead');
  await evaluate("window.exportViewer='reader-two'; releaseExportRead()");
  await wait("document.querySelector('[data-attachment-export-status]')?.textContent.includes('查看者')");
  assert.equal(await evaluate('return Boolean(window.viewZip)'), false, 'a viewer change after the attachment request stops the download');

  await evaluate(`
    document.querySelector('[data-panel-form] [data-action=panel-cancel]').click();
    window.exportViewer='reader-one'; window.releaseExportRead=null;
    openZipView('proof-grid'); confirmZip();
  `);
  await wait('window.releaseExportRead');
  await evaluate("exportSession.room.token='new-session-token'; releaseExportRead()");
  await wait("document.querySelector('[data-attachment-export-status]')?.textContent.includes('授权')");
  assert.equal(await evaluate('return Boolean(window.viewZip)'), false, 'an old shared-session token cannot finish the archive');

  await evaluate(`
    document.querySelector('[data-panel-form] [data-action=panel-cancel]').click();
    window.releaseExportRead=null;
    openZipView('proof-grid'); confirmZip();
  `);
  await wait('window.releaseExportRead');
  await evaluate(`
    await editor.selectView('empty-grid', {tableId:'proof'});
    releaseExportRead();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  `);
  assert.equal(await evaluate("return Boolean(window.viewZip || document.querySelector('[data-attachment-export-status]'))"), false,
    'view navigation closes and aborts the export panel');

  await evaluate(`
    await editor.selectView(sample.tables[0].views[0].id, {tableId:sample.tables[0].id});
    window.NativeExportWorker = window.Worker;
    window.Worker = class extends NativeExportWorker {
      postMessage(message, ...args) {
        if (message.task === 'export-rows-xlsx') window.heldWorkbook = this;
        else super.postMessage(message, ...args);
      }
      terminate() { if (this === window.heldWorkbook) window.workbookTerminated = true; super.terminate(); }
    };
    openZipView('proof-grid'); confirmZip();
  `);
  await wait('window.heldWorkbook');
  await evaluate(`
    await editor.selectView('empty-grid', {tableId:'proof'});
    window.Worker = window.NativeExportWorker;
  `);
  assert.equal(await evaluate('return workbookTerminated && !window.viewZip'), true, 'view navigation cancels the Excel worker');

  await evaluate(`
    await editor.selectView(sample.tables[0].views[0].id, {tableId:sample.tables[0].id});
    window.releaseExportRead=null;
    openZipView('proof-grid'); confirmZip();
  `);
  await wait('window.releaseExportRead');
  await evaluate(`
    const revised=editor.getDocument();
    revised.tables.find(table=>table.id==='proof').views[0].options.hiddenFieldIds=['hidden','files'];
    editor.acknowledge(revised);
    releaseExportRead();
  `);
  await wait("document.querySelector('[data-attachment-export-status]')?.textContent.includes('视图设置已改变')");
  assert.equal(await evaluate('return Boolean(window.viewZip)'), false, 'view settings changes invalidate the in-progress snapshot');
});
