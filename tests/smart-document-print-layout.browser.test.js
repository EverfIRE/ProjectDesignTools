import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { readZipEntries, zipText } from '../public/core/spreadsheet-archive.js';
import { read as readXlsx } from '../public/vendor/spreadsheet/xlsx.mjs';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

async function openPrintSheet(t, { addRecord = false } = {}) {
  const host = await hostSmartDocument();
  let browser, connection;
  t.after(async () => { connection?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  connection = await connectCDP(browser.webSocketUrl);
  const { targetId } = await connection.send('Target.createTarget', { url:'about:blank' });
  const { sessionId } = await connection.send('Target.attachToTarget', { targetId, flatten:true });
  const send = (method, params = {}) => connection.send(method, params, sessionId);
  const run = async code => {
    const reply = await send('Runtime.evaluate', {
      expression:`(async () => {const find = selector => document.querySelector(selector); ${code}})()`,
      awaitPromise:true, returnByValue:true,
    });
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  };
  const wait = async expression => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await run(`return Boolean(${expression});`)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(`Missing UI: ${expression}`);
  };
  const click = selector => run(`find(${JSON.stringify(selector)}).click();`);
  const input = (selector, value) => run(`
    const control = find(${JSON.stringify(selector)});
    control.value = ${JSON.stringify(value)};
    control.dispatchEvent(new Event('input', { bubbles:true }));
    control.dispatchEvent(new Event('change', { bubbles:true }));
  `);
  const select = (row, column, shiftKey = false) =>
    run(`find('[data-print-grid-cell="${row}:${column}"]').dispatchEvent(new MouseEvent('click', { bubbles:true, shiftKey:${shiftKey} }));`);
  const submit = () => run(`find('[data-panel-form]').requestSubmit();`);

  await send('Page.navigate', { url:host.url });
  await wait('window.ready');
  if (addRecord) {
    await click('.sd-toolbar [data-action=add-record]');
    await wait('editor.getDocument().tables[0].records.length === 3');
  }
  await click('.sd-toolbar [data-action=custom-print]');
  await click('[data-action=print-template-add]');
  await wait(`find('[data-print-grid-cell="0:0"]')`);
  return { connection, send, run, wait, click, input, select, submit };
}

async function printDownloads(t, connection, run) {
  const directory = await mkdtemp(join(tmpdir(), 'wenshu-print-xlsx-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await connection.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
  return async name => {
    for (let attempt = 0; attempt < 120; attempt++) {
      try { return await readFile(join(directory, name)); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail(await run(`return find('[data-panel-error]').textContent || 'Missing Excel download';`));
  };
}

test('print preview exports the filtered records and fixed detail continuation as editable Excel cells', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { connection, run, wait, click, input } = await openPrintSheet(t);
  const readDownload = await printDownloads(t, connection, run);
  const before = await run(`
    const table = sample.tables[0];
    table.fields.push({ id:'parts', title:'明细', type:'recordLink', recordLinkSettings:{ tableId:'detail', multiple:true } });
    table.records[1].values.parts = ['p2', 'p1'];
    table.printTemplates = [{
      id:'excel_print', title:'领料表', orientation:'landscape', horizontalCenter:true,
      margins:{ top:12, right:13, bottom:14, left:15 }, fields:[],
      layout:{
        columnWidths:[100,200,13], rowHeights:[40,24,26], autoRowHeight:false, detailMode:'fixed',
        detailRows:[{ row:2, lastRow:2, linkFieldId:'parts' }],
        cells:[
          { row:0, column:0, text:'领料单', columnSpan:2, style:{
            bold:true, align:'center', background:'#b1dcc4', border:true, fontFamily:'Microsoft YaHei', fontSize:24,
          } },
          { row:1, column:0, text:'', pageNumber:true },
          { row:1, column:1, text:'', fieldId:'title' },
          { row:2, column:0, text:'', detail:{ordinal:true} },
          { row:2, column:1, text:'', detail:{fieldId:'label'} },
        ],
      },
    }];
    sample.tables.push({ id:'detail', title:'配件', fields:[{ id:'label', title:'配件编号', type:'text' }],
      records:[{ id:'p1', values:{label:'=001'} }, { id:'p2', values:{label:'0007'} }],
      views:[{ id:'parts_grid', title:'表格', type:'grid' }] });
    await reopen();
    return editor.getDocument();
  `);
  await click('.sd-toolbar [data-action=custom-print]');
  await click('[data-action=print-template][data-print-template-id=excel_print]');
  await input('[data-print-record-search]', '第二条');
  assert.deepEqual(await run(`return [...document.querySelectorAll('[data-print-record-row]:not([hidden])')].map(row => row.dataset.printRecordRow);`), ['b']);
  await click('[name=printRecord][value=b]');
  await run(`find('[data-panel-form]').requestSubmit();`);
  await wait(`find('[data-print-frame]')?.contentDocument?.querySelectorAll('article').length === 2`);
  assert.deepEqual(await run(`return [...find('[data-print-frame]').contentDocument.querySelectorAll('article')]
    .map(article => article.querySelector('tr:nth-child(2) td').textContent);`), ['2-1', '2-2']);
  await wait(`find('[data-print-export-excel]:enabled')`);
  const updated = structuredClone(before);
  updated.tables[1].records[1].values.label = '0008';
  await run(`editor.acknowledge(${JSON.stringify(updated)});`);
  await click('[data-print-export-excel]');
  assert.match(await run(`return find('[data-panel-error]').textContent;`), /已更新/);
  await wait(`find('[data-print-export-excel]:enabled') && find('[data-print-frame]').contentDocument?.body.textContent.includes('0008')`);
  updated.tables[1].fields[0].title = '配件编号（修订）<&';
  await run(`editor.acknowledge(${JSON.stringify(updated)});`);
  await click('[data-print-export-excel]');
  assert.match(await run(`return find('[data-panel-error]').textContent;`), /已更新/);
  await wait(`find('[data-print-export-excel]:enabled')`);
  await click('[data-print-page-next]');
  await wait(`find('[data-print-page-index]').textContent === '2 / 2'`);
  const previewFont = await run(`
    const preview = find('[data-print-frame]').contentDocument;
    const style = preview.defaultView.getComputedStyle(preview.querySelector('tr:nth-child(2) td:nth-child(2)'));
    return [style.fontFamily, parseFloat(style.fontSize), style.color];
  `);
  await click('[data-print-export-excel]');

  const bytes = await readDownload('领料表.xlsx');
  assert.equal(await run(`return find('[data-print-page-index]').textContent;`), '2 / 2');
  const book = readXlsx(bytes, { cellStyles:true, cellFormula:true, cellNF:true });
  assert.deepEqual(book.SheetNames, ['template', '打印内容']);
  const baseFont = book.Styles.Fonts[0];
  assert.deepEqual([baseFont.name, baseFont.sz, baseFont.color?.rgb], ['微软雅黑', 10, '000000']);
  const template = book.Sheets.template;
  assert.equal(template['!ref'], 'A1:C3');
  assert.deepEqual(template['!cols'].map(column => Math.round(column.width * 8)), [100, 200, 13]);
  assert.deepEqual(['A1', 'A2', 'B2', 'A3', 'B3'].map(address => template[address]?.v), [
    '领料单', '@记录分页编号（自动）', '@任务', "@明细'-'明细数据序号（自动）", "@明细'-'配件编号（修订）<&",
  ]);
  assert.equal(template.B3.t, 's');
  assert.equal(template.B3.f, undefined);
  assert.deepEqual([template.A1.z, template.A2.z, template.B2.z, template.A3.z, template.B3.z], ['General', '@', '@', '@', '@']);
  assert.equal(template.A1.s.fgColor.rgb.toUpperCase(), 'B1DCC4');
  assert.deepEqual(template['!merges'], [{ s:{r:0,c:0}, e:{r:0,c:1} }]);
  assert.deepEqual(template['!rows'].map(row => row.hpt), [30, 18, 19.5]);
  const sheet = book.Sheets['打印内容'];
  assert.deepEqual(template['!cols'], sheet['!cols']);
  assert.deepEqual([sheet.A1.v, sheet.A2.v, sheet.B2.v, sheet.B3.v, sheet.A5?.v, sheet.A6?.v, sheet.B6?.v, sheet.B7?.v],
    ['领料单', '2-1', '第二条', '0008', '领料单', '2-2', '第二条', '=001']);
  assert.deepEqual([sheet.A2.t, sheet.A6.t, sheet.B3.t, sheet.B7.t, sheet.B7.f], ['s', 's', 's', 's', undefined]);
  assert.deepEqual([sheet.A1.z, sheet.A2.z, sheet.B2.z, sheet.A3.z, sheet.B3.z, sheet.A6.z, sheet.B7.z],
    ['General', '@', '@', '@', '@', '@', '@']);
  assert.deepEqual(sheet['!merges'], [
    { s:{r:0,c:0}, e:{r:0,c:1} },
    { s:{r:4,c:0}, e:{r:4,c:1} },
  ]);
  assert.equal(sheet['!rows'][0].hpt, 30);
  assert.equal(sheet.A4, undefined);
  assert.equal(sheet.B4, undefined);
  assert.equal(sheet['!rows'][3].hpt, 30);
  const entries = await readZipEntries(bytes);
  const workbookXml = zipText(entries, 'xl/workbook.xml');
  assert.match(workbookXml, /<workbookView activeTab="1"/);
  const templateXml = zipText(entries, 'xl/worksheets/sheet1.xml');
  assert.match(templateXml, /<sheetPr><pageSetUpPr fitToPage="1"\/><\/sheetPr>/);
  assert.match(templateXml, /<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"\/>/);
  assert.doesNotMatch(templateXml, /<rowBreaks/);
  const xml = zipText(entries, 'xl/worksheets/sheet2.xml');
  const fontAt = (sheetXml, address) => {
    const styleId = new RegExp(`<c\\b[^>]*\\br="${address}"[^>]*\\bs="(\\d+)"`).exec(sheetXml)?.[1];
    const font = book.Styles.Fonts[book.Styles.CellXf[styleId]?.fontId];
    return [font?.name, font?.sz, font?.color?.rgb];
  };
  const expectedFonts = [['微软雅黑', 18, '000000'], ['微软雅黑', 10, '000000']];
  for (const sheetXml of [templateXml, xml]) {
    assert.deepEqual([fontAt(sheetXml, 'A1'), fontAt(sheetXml, 'B2')], expectedFonts);
  }
  assert.match(previewFont[0], /Microsoft YaHei/);
  assert.ok(Math.abs(previewFont[1] - 40 / 3) < 0.01);
  assert.equal(previewFont[2], 'rgb(0, 0, 0)');
  assert.match(xml, /<printOptions horizontalCentered="1"\/>/);
  assert.match(xml, /<pageSetup paperSize="9" orientation="landscape" scale="\d+"\/>/);
  assert.match(xml, /<rowBreaks count="1" manualBreakCount="1"><brk id="4" min="0" max="16383" man="1"\/><\/rowBreaks>/);
  assert.match(xml, /<\/rowBreaks><ignoredErrors>/);
  const styles = zipText(entries, 'xl/styles.xml');
  assert.match(styles, /rgb="FFB1DCC4"/i);
  assert.match(styles, /<left style="thin"><color rgb="FF000000"\/><\/left>/u);
  assert.deepEqual(await run('return editor.getDocument();'), updated);
  assert.equal(await run('return persisted.length;'), 0);
});

test('continuous Excel export separates different records and keeps fixed detail page breaks', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { connection, run, wait, click, submit } = await openPrintSheet(t);
  const readDownload = await printDownloads(t, connection, run);
  const original = await run(`
    const table = sample.tables[0];
    table.fields.push({ id:'parts', title:'明细', type:'recordLink', recordLinkSettings:{ tableId:'detail', multiple:true } });
    table.records[0].values.parts = ['p1'];
    table.records[1].values.parts = ['p2', 'p1'];
    table.printTemplates = [{
      id:'continuous', title:'连续打印', orientation:'portrait', recordPagination:'continuous',
      margins:{ top:25.4, right:19.05, bottom:25.4, left:19.05 }, fields:[],
      layout:{
        columnWidths:[460,380], rowHeights:[40,24,26], autoRowHeight:false, detailMode:'fixed',
        detailRows:[{ row:2, lastRow:2, linkFieldId:'parts' }],
        cells:[
          { row:1, column:0, text:'', pageNumber:true },
          { row:1, column:1, text:'', fieldId:'title' },
          { row:2, column:1, text:'', detail:{fieldId:'label'} },
        ],
      },
    }];
    sample.tables.push({ id:'detail', title:'配件', fields:[{ id:'label', title:'配件编号', type:'text' }],
      records:[{ id:'p1', values:{label:'001'} }, { id:'p2', values:{label:'007'} }],
      views:[{ id:'parts_grid', title:'表格', type:'grid' }] });
    await reopen();
    return editor.getDocument();
  `);
  await click('.sd-toolbar [data-action=custom-print]');
  await click('[data-action=print-template][data-print-template-id=continuous]');
  await click('[name=printRecord][value=a]');
  await click('[name=printRecord][value=b]');
  await submit();
  await wait(`find('[data-print-export-excel]:enabled')`);
  await click('[data-print-export-excel]');
  const bytes = await readDownload('连续打印.xlsx');
  const workbook = readXlsx(bytes, { cellStyles:true });
  const sheet = workbook.Sheets['打印内容'];
  const dataRows = [2, 3, 6, 7, 10, 11].map(row => [sheet['A' + row]?.v || '', sheet['B' + row]?.v || '']);
  assert.deepEqual(dataRows, [
    ['1-1', '第一条'], ['', '001'], ['2-1', '第二条'], ['', '007'], ['2-2', '第二条'], ['', '001'],
  ]);
  assert.equal(sheet.A4, undefined);
  assert.equal(sheet.B4, undefined);
  assert.equal(sheet['!rows'][3].hpt, 30, 'the independent separator uses the WPS worksheet row height');
  assert.equal(sheet.A8, undefined);
  assert.equal(sheet.B8, undefined);
  assert.equal(sheet['!rows'][7].hpt, 30);
  const fixedEntries = await readZipEntries(bytes);
  const xml = zipText(fixedEntries, 'xl/worksheets/sheet2.xml');
  const fixedWidths = sheet['!cols'].map(column => Math.round(column.width * 8)); // Microsoft YaHei 10 at 96 DPI.
  assert.ok(fixedWidths.every((width, index) => Math.abs(width - [460, 380][index]) <= 2), JSON.stringify(fixedWidths));
  assert.match(xml, /<pageSetup paperSize="9" orientation="portrait" scale="77"\/>/);
  assert.doesNotMatch(xml, /fitToPage="1"/);
  assert.match(xml, /<rowBreaks count="1" manualBreakCount="1"><brk id="8"/);

  const dynamic = structuredClone(original);
  const changed = dynamic.tables[0].printTemplates[0];
  changed.title = '动态明细';
  changed.layout.detailMode = 'dynamic';
  await run(`editor.acknowledge(${JSON.stringify(dynamic)});`);
  await click('[data-print-export-excel]');
  await wait(`find('[data-print-export-excel]:enabled') && find('[data-print-frame]').contentDocument?.querySelectorAll('article').length === 2`);
  await click('[data-print-export-excel]');
  const dynamicBytes = await readDownload('动态明细.xlsx');
  const dynamicBook = readXlsx(dynamicBytes, { cellStyles:true });
  assert.equal(dynamicBook.Sheets.template['!ref'], 'A1:B3');
  assert.equal(dynamicBook.Sheets.template.B3.v, "@明细'-'配件编号");
  assert.deepEqual(dynamicBook.Sheets.template['!rows'].map(row => row.hpt), [30, 18, 19.5]);
  const rendered = dynamicBook.Sheets['打印内容'];
  assert.deepEqual([rendered.A6.v, rendered.B7.v, rendered.B8.v], ['1-1', '007', '001']);
  assert.deepEqual(rendered['!cols'], sheet['!cols']);
  const dynamicXml = zipText(await readZipEntries(dynamicBytes), 'xl/worksheets/sheet2.xml');
  assert.match(dynamicXml, /<sheetPr><pageSetUpPr fitToPage="1"\/><\/sheetPr>/);
  assert.match(dynamicXml, /<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"\/>/);
  assert.doesNotMatch(dynamicXml, /<rowBreaks/);
});

test('Excel export from a record button carries legacy field labels and attachment filenames', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { connection, run, wait, click } = await openPrintSheet(t);
  const readDownload = await printDownloads(t, connection, run);
  await run(`
    const table = sample.tables[0];
    table.fields.push(
      { id:'files', title:'图样', type:'attachment' },
      { id:'print_button', title:'打印单据', type:'button', buttonSettings:{
        label:'打印此行', color:'blue', successMessage:'', action:{ type:'printRecord', templateId:'legacy_sheet' },
      } },
    );
    table.records[0].values.files = [
      { name:'示意图.png', url:'/assets/fixture001.png' },
      { name:'签收单.pdf', url:'/assets/fixture002.pdf' },
    ];
    table.printTemplates = [{
      id:'legacy_sheet', title:'字段清单', heading:'领料清单', orientation:'portrait',
      margins:{ top:10, right:11, bottom:12, left:13 },
      fields:[{ fieldId:'title', label:'事项' }, { fieldId:'files', label:'文件' }],
    }];
    await reopen();
  `);
  await click('[data-record-row=a] [data-action=run-smart-button][data-button-field-id=print_button]');
  await wait(`find('[data-print-export-excel]:enabled')`);
  await click('[data-print-export-excel]');
  const bytes = await readDownload('字段清单.xlsx');
  const book = readXlsx(bytes, { cellStyles:true });
  assert.deepEqual(book.SheetNames, ['打印内容']);
  const sheet = book.Sheets[book.SheetNames[0]];
  assert.deepEqual([sheet.A1.v, sheet.A2.v, sheet.B2.v, sheet.A3.v, sheet.B3.v],
    ['领料清单', '事项', '第一条', '文件', '示意图.png\n签收单.pdf']);
  assert.deepEqual(sheet['!merges'], [{ s:{r:0,c:0}, e:{r:0,c:1} }]);
  assert.deepEqual(sheet['!cols'].map(column => Math.round(column.width * 8)), [197, 506]);
  const xml = zipText(await readZipEntries(bytes), 'xl/worksheets/sheet1.xml');
  assert.match(xml, /<pageSetUpPr fitToPage="1"\/>/);
  assert.match(xml, /<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"\/>/);
  assert.doesNotMatch(xml, /<rowBreaks/);
  assert.equal(await run('return persisted.length;'), 0);
});

test('field-list Excel export keeps both columns on each explicitly separated record page', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { connection, run, wait, click, submit } = await openPrintSheet(t);
  const readDownload = await printDownloads(t, connection, run);
  await run(`
    sample.tables[0].printTemplates = [{
      id:'separate_lists', title:'逐条字段清单', heading:'项目记录', orientation:'portrait',
      margins:{ top:10, right:11, bottom:12, left:13 },
      fields:[{ fieldId:'title', label:'事项' }, { fieldId:'status', label:'状态' }],
    }];
    await reopen();
  `);
  await click('.sd-toolbar [data-action=custom-print]');
  await click('[data-action=print-template][data-print-template-id=separate_lists]');
  await click('[name=printRecord][value=a]');
  await click('[name=printRecord][value=b]');
  await submit();
  await wait(`find('[data-print-export-excel]:enabled')`);
  await click('[data-print-export-excel]');

  const bytes = await readDownload('逐条字段清单.xlsx');
  const sheet = readXlsx(bytes, { cellStyles:true }).Sheets['打印内容'];
  assert.deepEqual([sheet.A2.v, sheet.B2.v, sheet.A5.v, sheet.B5.v], ['事项', '第一条', '事项', '第二条']);
  assert.deepEqual(sheet['!cols'].map(column => Math.round(column.width * 8)), [197, 506]);
  const xml = zipText(await readZipEntries(bytes), 'xl/worksheets/sheet1.xml');
  assert.doesNotMatch(xml, /fitToPage="1"/);
  assert.match(xml, /<pageSetup paperSize="9" orientation="portrait" scale="99"\/>/);
  assert.match(xml, /<rowBreaks count="1" manualBreakCount="1"><brk id="3"/);
});

test('full-window print template editing and draft preview keep the same unsaved settings', {
  skip:!executable, timeout:60000,
}, async t => {
  const { send, run, wait, click, input, select } = await openPrintSheet(t);
  const viewport = (width, height) => send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor:1, mobile:false,
  });
  await viewport(1440, 960);
  await input('[name=templateTitle]', '领料业绩');
  await select(0, 0);
  await input('[data-print-grid-text]', '未保存的领料单');
  await select(1, 0);
  await click('[data-print-grid-field=title]');

  const fullscreen = '.sd-panel > header [data-print-fullscreen]';
  const frame = '[data-print-draft-frame]';
  const draft = `find('${frame}')?.contentDocument`;
  await click(fullscreen);
  assert.deepEqual(await run(`
    const button = find('${fullscreen}'), bounds = button.closest('.sd-panel').getBoundingClientRect();
    return [button.getAttribute('aria-pressed'), button.textContent.trim(), bounds.width, bounds.height];
  `), ['true', '退出全屏', 1440, 960]);
  await click('[data-print-template-preview]');
  await wait(`${draft}?.querySelector('article table')`);
  const expandedHeight = await run(`return find('${frame}').getBoundingClientRect().height;`);
  await run(`
    const body = ${draft}.body;
    body.tabIndex = -1;
    body.focus();
  `);
  assert.equal(await run(`return document.activeElement === find('${frame}');`), true);
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key:'Escape', code:'Escape', windowsVirtualKeyCode:27 });
  }
  await wait(`find('${fullscreen}')?.getAttribute('aria-pressed') === 'false'`);
  assert.equal(await run(`return document.activeElement === find('${fullscreen}');`), true);
  assert.ok(expandedHeight > await run(`return find('${frame}').getBoundingClientRect().height;`));
  assert.match(await run(`return ${draft}.body.textContent;`), /未保存的领料单[\s\S]*第一条/u);

  await viewport(390, 844);
  await click(fullscreen);
  await input('[name=templateMarginLeft]', '19');
  await wait(`${draft}?.querySelector('style')?.textContent.includes('15mm 15mm 15mm 19mm')`);
  assert.deepEqual(await run(`
    const panel = find('${fullscreen}').closest('.sd-panel');
    const bounds = panel.getBoundingClientRect();
    return [bounds.width, bounds.height, panel.querySelector('.sd-panel-body').scrollWidth <= bounds.width,
      find('${frame}').getBoundingClientRect().height >= 240];
  `), [390, 844, true, true]);
  await click('[data-print-draft-run]');
  const picker = 'dialog[data-print-draft-dialog=print-record-picker][open]';
  await wait(`find('${picker}')`);
  await run(`find('${picker}').dispatchEvent(new Event('cancel', { cancelable:true }));`);
  assert.equal(await run(`return find('${fullscreen}').getAttribute('aria-pressed');`), 'true');
  assert.equal(await run(`return document.activeElement === find('[data-print-draft-run]');`), true);

  await click('[data-print-template-edit-view]');
  await click(fullscreen);
  assert.deepEqual(await run(`
    return [find('[name=templateTitle]').value, find('[name=templateMarginLeft]').value,
      find('[data-print-grid-cell="0:0"]').textContent.trim(), (editor.getDocument().tables[0].printTemplates ?? []).length];
  `), ['领料业绩', '19', '未保存的领料单', 0]);
});

test('print page settings switch regular and custom margins in preview and keep the saved values', {
  skip:!executable, timeout:60000,
}, async t => {
  const { run, wait, click, input, select, submit } = await openPrintSheet(t);
  const preset = '[name=templateMarginPreset]';
  const draft = `find('[data-print-draft-frame]')?.contentDocument`;
  const awaitMargins = margins => wait(`${draft}?.querySelector('style')?.textContent.includes(${JSON.stringify(`margin:${margins};`)})`);
  assert.equal(await run(`return find('${preset}')?.selectedOptions[0].textContent;`), '常规边距');
  assert.equal(await run("return find('[name=templateMarginLeft]').getClientRects().length;"), 0);
  await input('[name=templateTitle]', '边距验收');
  await select(0, 0);
  await click('[data-print-grid-field=title]');
  await click('[data-print-template-preview]');
  await awaitMargins('15mm 15mm 15mm 15mm');
  assert.equal(await run(`return !!find('[data-print-preview-paper] ${preset}');`), true);
  await input(preset, 'custom');
  assert.equal(await run("return find('[name=templateMarginLeft]').getClientRects().length > 0;"), true);
  await input('[name=templateMarginTop]', '12.5');
  await input('[name=templateMarginLeft]', '0');
  await awaitMargins('12.5mm 15mm 15mm 0mm');
  await input(preset, 'regular');
  await awaitMargins('15mm 15mm 15mm 15mm');
  await input(preset, 'custom');
  await awaitMargins('12.5mm 15mm 15mm 0mm');
  assert.equal(await run('return persisted.length;'), 0);
  await submit();
  await wait("find('[data-action=print-template-edit]')");
  await click('[data-panel-form] [data-action=panel-cancel]');
  assert.equal(await run('return await editor.save();'), true);
  const saved = { top:12.5, right:15, bottom:15, left:0 };
  assert.deepEqual(await run('return sample.tables[0].printTemplates[0].margins;'), saved);
  await run('await reopen();');
  await click('.sd-toolbar [data-action=custom-print]');
  await click('[data-action=print-template-edit]');
  assert.equal(await run(`return find('${preset}').value;`), 'custom');
  await input(preset, 'regular');
  await click('[data-panel-form] [data-action=panel-cancel]');
  assert.deepEqual(await run('return sample.tables[0].printTemplates[0].margins;'), saved);
});

test('a saved print sheet prints the clicked record in the configured cells', { skip:!executable, timeout:60000 }, async t => {
  const { send, run, wait, click, input, select, submit } = await openPrintSheet(t);
  const frame = `find('[data-print-frame]')?.contentDocument`;
  const portrait = 'input[type=radio][name=templateOrientation][value=portrait]';
  const landscape = 'input[type=radio][name=templateOrientation][value=landscape]';
  assert.equal(await run(`return find('[name=templateLayoutMode]')?.value;`), 'grid');
  await input('[name=templateTitle]', '检验记录');
  await select(0, 0);
  await input('[data-print-grid-text]', '领料单');
  await select(0, 1, true);
  await click('[data-print-grid-command=merge]');
  await click('[data-print-grid-command=bold]');
  await input('[data-print-grid-style=align]', 'center');
  await input('[data-print-grid-style=background]', '#b1dcc4');
  await input('[data-print-grid-size=row]', '42');

  await select(1, 0);
  await run(`
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '事项\\t待绑定\\r\\n金额\\t待绑定');
    find('[data-print-grid-cell="1:0"]').dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles:true, cancelable:true }));
  `);
  await select(1, 1);
  await click('[data-print-grid-field=title]');
  await input('[data-print-grid-size=column]', '300');
  await select(2, 1);
  await click('[data-print-grid-field=amount]');
  await select(3, 1);
  await click('[data-print-grid-field][data-print-grid-page-number]');

  const draftFrame = `find('[data-print-draft-frame]')?.contentDocument`;
  await click('[data-print-template-preview]');
  await wait(`${draftFrame}?.querySelector('article table')`);
  assert.equal(await run(`return find('[data-print-template-edit-body]').hidden;`), true);
  assert.match(await run(`return ${draftFrame}.body.textContent;`), /领料单[\s\S]*第一条/u);
  assert.equal(await run(`return (editor.getDocument().tables[0].printTemplates ?? []).length;`), 0);
  assert.equal(await run(`return find('[data-print-draft-preview] [data-print-paper-size]').textContent;`), 'A4');
  assert.deepEqual(await run(`return ['${portrait}', '${landscape}'].map(selector => {
    const radio = find(selector);
    return [Boolean(radio?.getClientRects().length), radio?.labels[0]?.textContent.trim(), radio?.checked];
  });`), [[true, '纵向', true], [true, '横向', false]]);
  await run(`find('${portrait}').focus();`);
  await send('Input.dispatchKeyEvent', { type:'rawKeyDown', key:'ArrowRight', code:'ArrowRight', windowsVirtualKeyCode:39 });
  await send('Input.dispatchKeyEvent', { type:'keyUp', key:'ArrowRight', code:'ArrowRight', windowsVirtualKeyCode:39 });
  await wait(`find('${landscape}').checked && ${draftFrame}?.querySelector('style')?.textContent.includes('size:A4 landscape')`);
  await input('[name=templateMarginLeft]', '-1');
  assert.equal(await run(`return find('[data-print-draft-frame]').hidden;`), true);
  assert.equal(await run(`return Boolean(find('[data-print-draft-run]').closest('[hidden]'));`), true);
  assert.match(await run(`return find('[data-print-draft-status]').textContent;`), /页边距|边距/u);
  await input('[name=templateMarginLeft]', '24');
  await click('[name=templateHorizontalCenter]');
  await wait(`${draftFrame}?.querySelector('body.print-center') && ${draftFrame}.querySelector('style').textContent.includes('size:A4 landscape; margin:15mm 15mm 15mm 24mm')`);
  await click('[data-print-draft-fit]');
  assert.equal(await run(`return ${draftFrame}.body.style.getPropertyValue('--print-preview-scale');`), '1');

  const draftPicker = 'dialog[data-print-draft-dialog=print-record-picker][open]';
  const selectedPreview = 'dialog[data-print-draft-dialog=print-preview][open]';
  const selectedFrame = `find('${selectedPreview} [data-print-frame]')?.contentDocument`;
  await click('[data-print-draft-run]');
  await wait(`find('${draftPicker} [data-print-record-search]')`);
  await run(`find('${draftPicker}').dispatchEvent(new Event('cancel', { cancelable:true }));`);
  assert.equal(await run(`return find('${draftPicker}') === null && !find('[data-print-draft-preview]').hidden;`), true);
  assert.equal(await run(`return document.activeElement === find('[data-print-draft-run]');`), true);

  await click('[data-print-draft-run]');
  await wait(`find('${draftPicker} [data-print-record-search]')`);
  await input(`${draftPicker} [data-print-record-search]`, '第二条');
  assert.deepEqual(await run(`return [...document.querySelectorAll('${draftPicker} [data-print-record-row]:not([hidden])')].map(row => row.dataset.printRecordRow);`), ['b']);
  await click(`${draftPicker} [name=printRecord][value=b]`);
  await run(`find('${draftPicker} form').requestSubmit();`);
  await wait(`${selectedFrame}?.querySelector('article table') && !find('${selectedPreview} [data-print-execute]').disabled`);
  const printing = await run(`
    const source = ${selectedFrame};
    window.printInvocations = 0;
    source.defaultView.print = () => { window.printInvocations++; };
    return [source.querySelectorAll('article').length, source.body.textContent.includes('第一条'),
      source.body.textContent.includes('第二条'), source.querySelector('style').textContent.includes('size:A4 landscape; margin:15mm 15mm 15mm 24mm')];
  `);
  assert.deepEqual(printing, [1, false, true, true]);
  await click(`${selectedPreview} [data-print-execute]`);
  assert.equal(await run('return window.printInvocations;'), 1);
  await click(`${selectedPreview} [data-print-draft-close]`);
  assert.equal(await run(`return (editor.getDocument().tables[0].printTemplates ?? []).length;`), 0);
  assert.equal(await run('return persisted.length;'), 0);
  await click('[data-print-template-edit-view]');
  assert.equal(await run(`return find('[data-print-draft-preview]').hidden;`), true);
  assert.equal(await run(`return find('${landscape}').checked;`), true);
  assert.equal(await run(`return find('[data-print-grid-cell="1:1"]').textContent.trim();`), '@任务');

  await submit();
  await wait(`find('[data-action=print-template-edit]')`);
  await click('[data-panel-form] [data-action=panel-cancel]');
  assert.equal(await run('return await editor.save();'), true);
  const saved = await run('return sample.tables[0].printTemplates[0];');
  assert.equal(saved.orientation, 'landscape');
  assert.equal(saved.margins.left, 24);
  assert.equal(saved.horizontalCenter, true);
  assert.equal(saved.layout.rowHeights[0], 42);
  assert.equal(saved.layout.columnWidths[1], 300);
  assert.deepEqual(saved.layout.cells.find(cell => cell.row === 0 && cell.column === 0), {
    row:0, column:0, text:'领料单', columnSpan:2, style:{ bold:true, align:'center', background:'#b1dcc4' },
  });
  assert.deepEqual(saved.layout.cells.find(cell => cell.row === 2 && cell.column === 0), {
    row:2, column:0, text:'金额', style:{ border:true },
  });

  await run('await reopen();');
  await click('.sd-toolbar [data-action=custom-print]');
  await click('[data-action=print-template-edit]');
  assert.equal(await run(`return find('${landscape}').checked;`), true);
  assert.equal(await run(`return find('[data-print-grid-cell="1:1"]').textContent.trim();`), '@任务');
  await select(1, 1);
  await input('[data-print-grid-text]', '未保存内容');
  await click('[data-print-template-preview]');
  await wait(`${draftFrame}?.body?.textContent.includes('未保存内容')`);
  await click(`${portrait} + span`);
  await wait(`find('${portrait}').checked && ${draftFrame}?.querySelector('style')?.textContent.includes('size:A4 portrait')`);
  await input('[name=templateMarginLeft]', '30');
  await click('[data-panel-form] [data-action=panel-cancel]');
  assert.deepEqual(await run('return sample.tables[0].printTemplates[0];'), saved);

  await run(`
    sample.tables[0].fields.push({ id:'print_btn', title:'打印', type:'button', buttonSettings:{
      label:'打印此行', color:'blue', successMessage:'', action:{ type:'printRecord', templateId:${JSON.stringify(saved.id)} },
    } }, { id:'write_btn', title:'修改', type:'button', buttonSettings:{
      label:'修改此行', color:'blue', successMessage:'', action:{ type:'updateRecord', fieldId:'amount', value:99 },
    } });
    window.allowReaderPrint = true;
    await reopen(true, { assertPrintButtonReadable() {
      if (!allowReaderPrint) throw Error('工程会话已失效');
    } });
  `);
  await click('[data-record-row=b] [data-action=run-smart-button][data-button-field-id=print_btn]');
  await wait(`${frame}?.querySelector('article table')`);
  const preview = await run(`
    const rows = [...${frame}.querySelector('article table').rows];
    return rows.slice(0, 4).map(row => [...row.cells].map(cell => [cell.textContent.trim(), cell.colSpan]));
  `);
  assert.deepEqual(preview.slice(0, 3), [[['领料单',2]], [['事项',1],['第二条',1]], [['金额',1],['5',1]]]);
  assert.deepEqual(preview[3].at(-1), ['1-1',1]);
  assert.equal(await run(`return ${frame}.body.textContent.includes('第一条');`), false);

  await click('[data-panel-form] [data-action=panel-cancel]');
  await input('[data-record-row=b] [data-cell-field=title]', '未保存的行标题');
  await run('await editor.flush(); window.beforeReaderPrint = persisted.length; editor.setEditable(false);');
  assert.equal(await run('return editor.getDocument().tables[0].records[1].values.title;'), '未保存的行标题');
  assert.equal(await run(`return find('[data-record-row=b] [data-action=run-smart-print]')?.disabled;`), false);
  await click('[data-record-row=b] [data-action=run-smart-print]');
  await wait(`${frame}?.querySelector('article table')`);
  assert.equal(await run(`return ${frame}.body.textContent.includes('第二条') && !${frame}.body.textContent.includes('未保存的行标题');`), true);
  assert.equal(await run('return persisted.length === beforeReaderPrint && editor.getDocument().tables[0].records[1].values.amount === 5;'), true);
  await run(`
    window.readerPrinted = false;
    find('[data-print-frame]').contentWindow.print = () => { readerPrinted = true; };
    window.allowReaderPrint = false;
    find('[data-print-execute]').click();
  `);
  assert.equal(await run('return readerPrinted;'), false);
  assert.match(await run('return find("[data-panel-error]").textContent;'), /工程会话已失效/u);
  await click('[data-panel-form] [data-action=panel-cancel]');
  assert.equal(await run(`return Array.from(find('[data-record-row=b]').querySelectorAll('[data-smart-button]')).find(button => button.textContent === '修改此行').disabled;`), true);
});

test('copying a print-template range preserves field bindings and formatting when pasted into the grid', {
  skip:!executable, timeout:60000,
}, async t => {
  const { run, wait, click, input, select, submit } = await openPrintSheet(t);
  await input('[name=templateTitle]', '复制模板字段');
  await select(1, 1);
  await click('[data-print-grid-command=bold]');
  await input('[data-print-grid-style=background]', '#b1dcc4');
  await select(5, 0);
  await click('[data-print-grid-command=add-row]');

  await select(1, 0);
  await select(1, 1, true);
  const contents = await run(`
    window.printClipboard = new DataTransfer();
    find('[data-print-grid-cell="1:1"]').dispatchEvent(new ClipboardEvent('copy', {
      clipboardData: window.printClipboard, bubbles: true, cancelable: true,
    }));
    return window.printClipboard.getData('text/plain');
  `);
  assert.equal(contents, '任务\t@任务');
  await select(6, 0);
  await run(`
    find('[data-print-grid-cell="6:0"]').dispatchEvent(new ClipboardEvent('paste', {
      clipboardData: window.printClipboard, bubbles: true, cancelable: true,
    }));
  `);
  await submit();
  await wait(`find('[data-action=print-template-edit]')`);
  const pasted = await run('return editor.getDocument().tables[0].printTemplates[0].layout.cells.filter(cell => cell.row === 6);');
  assert.deepEqual(pasted, [
    { row:6, column:0, text:'任务', style:{ border:true } },
    { row:6, column:1, text:'', fieldId:'title', style:{ border:true, bold:true, background:'#b1dcc4' } },
  ]);
});

test('a print-template range crossing a merged cell copies the whole merge and its anchor', { skip:!executable, timeout:60000 }, async t => {
  const { run, click, input, select } = await openPrintSheet(t);
  await select(0, 1);
  await click('[data-print-grid-command=add-column]');
  await select(0, 1);
  await select(2, 1, true);
  await click('[data-print-grid-command=clear]');
  await select(0, 1);
  await input('[data-print-grid-text]', '跨行标题');
  await select(2, 1, true);
  await click('[data-print-grid-command=merge]');

  await select(1, 0);
  await select(1, 2, true);
  const contents = await run(`
    const clipboardData = window.mergedClipboard = new DataTransfer();
    find('[data-print-grid-cell="1:2"]').dispatchEvent(new ClipboardEvent('copy', {
      clipboardData, bubbles: true, cancelable: true,
    }));
    return clipboardData.getData('text/plain');
  `);
  assert.equal(contents, '\t跨行标题\t\n任务\t\t\n状态\t\t');
  await select(4, 0);
  const pasted = await run(`
    find('[data-print-grid-cell="4:0"]').dispatchEvent(new ClipboardEvent('paste', {
      clipboardData:window.mergedClipboard, bubbles:true, cancelable:true,
    }));
    const anchor = find('[data-print-grid-cell="4:1"]');
    return { title:anchor?.textContent, rows:anchor?.rowSpan, covered:Boolean(find('[data-print-grid-cell="5:1"]')) };
  `);
  assert.deepEqual(pasted, { title:'跨行标题', rows:3, covered:false });
});

test('print layout undo and redo stay within the template when its toolbar has focus', { skip:!executable, timeout:60000 }, async t => {
  const { run, select } = await openPrintSheet(t, { addRecord:true });
  await select(1, 1);
  const recordCountAfterFormatting = await run(`
    const bold = find('[data-print-grid-command=bold]');
    bold.focus();
    bold.click();
    const steps = [];
    for (const shiftKey of [false, false, true, true, false]) {
      bold.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'z', ctrlKey:true, shiftKey, bubbles:true, cancelable:true,
      }));
      steps.push(bold.getAttribute('aria-pressed'));
    }
    return {
      count: editor.getDocument().tables[0].records.length,
      steps,
    };
  `);
  assert.deepEqual(recordCountAfterFormatting, { count:3, steps:['false','false','true','true','false'] });
});

test('converting an existing field list to a print sheet preserves every selected field and custom label', {
  skip:!executable, timeout:60000,
}, async t => {
  const { run, wait, click, input, submit } = await openPrintSheet(t);
  await run(`
    const table = sample.tables[0];
    for (let index = 0; index < 95; index++) table.fields.push({
      id:'extra_' + index, title:'字段 ' + index, type:'text',
    });
    table.printTemplates = [{
      id:'legacy_print', title:'宽字段清单', orientation:'landscape', margins:{ top:15, right:15, bottom:15, left:15 },
      fields:table.fields.map(field => ({ fieldId:field.id, label:'打印 ' + field.title })),
    }];
    await reopen();
  `);
  await click('.sd-toolbar [data-action=custom-print]');
  await click('[data-action=print-template-edit]');
  await input('[name=templateLayoutMode]', 'grid');
  await submit();
  await wait(`find('[data-action=print-template-edit]')`);
  const layout = await run('return editor.getDocument().tables[0].printTemplates[0].layout;');
  assert.equal(new Set(layout.cells.filter(cell => cell.fieldId).map(cell => cell.fieldId)).size, 100);
  const lastField = layout.cells.find(cell => cell.fieldId === 'extra_94');
  assert.ok(lastField);
  assert.equal(layout.cells.find(cell => cell.row === lastField.row && cell.column === lastField.column - 1)?.text, '打印 字段 94');
});
