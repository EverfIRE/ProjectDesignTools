import test from 'node:test';
import assert from 'node:assert/strict';
import { renderSmartPrintPage } from '../public/smart-document-print-preview.js';
import { defaultSmartButtonSettings } from '../public/core/smart-document-button.js';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

test('print layout resolves selected records and stable fields, escapes values and applies A4 settings', () => {
  const printTemplate = {
    id: 'invoice', title: '领料单模板', heading: '领料单 <草稿>',
    orientation: 'landscape', margins: { top: 11, right: 12, bottom: 13, left: 14 },
    fields: [{ fieldId: 'total', label: '计算量' }, { fieldId: 'title' }, { fieldId: 'material' }],
  };
  const doc = { version: 1, activeTableId: 'stock', tables: [{
    id: 'stock', title: '物料', printTemplates: [printTemplate],
    fields: [
      { id: 'title', type: 'text', title: '零件' },
      { id: 'quantity', type: 'number', title: '数量' },
      { id: 'total', type: 'formula', title: '合计', formula: '=[@quantity]*2' },
      { id: 'material', type: 'attachment', title: '图样' },
    ],
    records: [
      { id: 'first', values: { title: '部件 <img src=x>', quantity: 3, material: [
        { name: '局部.png', url: '/assets/project-part.png' },
        { name: '线稿.pdf', url: '/assets/project-part.pdf' },
        { name: '外部图.png', url: 'https://example.com/part.png' },
      ] } },
      { id: 'second', values: { title: '其他记录', quantity: 99 } },
    ],
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] };
  const { markup } = renderSmartPrintPage(doc, { tableId: 'stock', templateId: 'invoice', recordIds: ['first'] });
  assert.match(markup, /size:A4 landscape; margin:11mm 12mm 13mm 14mm/);
  assert.match(markup, /领料单 &lt;草稿&gt;/);
  assert.match(markup, /计算量<\/th><td>6<\/td>[\s\S]+部件 &lt;img src=x&gt;/);
  assert.doesNotMatch(markup, /其他记录|<img src=x>/);
  assert.match(markup, /<img src="\/assets\/project-part.png" alt="局部.png">/);
  assert.match(markup, /线稿.pdf[\s\S]+外部图.png/);
  assert.doesNotMatch(markup, /<img[^>]*src="(?:https:|[^"]+\.pdf)/);
  assert.throws(() => renderSmartPrintPage(doc, { tableId: 'stock', templateId: 'invoice', recordIds: ['missing'] }), /记录/);
  assert.throws(() => renderSmartPrintPage(doc, { tableId: 'stock', templateId: 'missing', recordIds: ['first'] }), /模板/);
});

test('print detail repeats rows in association order and calculates each linked row', () => {
  const table = { id:'orders', title:'领料单',
    printTemplates:[{ id:'paper', title:'领料单', orientation:'portrait',
      margins:{top:10,right:10,bottom:10,left:10}, fields:[{fieldId:'name'}],
      detail:{ linkFieldId:'materials', title:'用料明细', fields:[{fieldId:'name'},{fieldId:'need',label:'需求'}] } }],
    fields:[{id:'name',type:'text',title:'单号'},{id:'materials',type:'recordLink',title:'物料',recordLinkSettings:{tableId:'stock',multiple:true}}],
    records:[{id:'order',values:{name:'D-1',materials:['b','a']}},{id:'blank',values:{name:'D-2'}}],
    views:[{id:'grid',title:'表格',type:'grid'}],
  };
  const stock = { id:'stock', title:'库存',
    fields:[{id:'name',type:'text',title:'物料'},{id:'quantity',type:'number',title:'数量'},{id:'need',type:'formula',title:'用量',formula:'=[@quantity]*2'}],
    records:[{id:'a',values:{name:'甲料',quantity:2}},{id:'b',values:{name:'乙料',quantity:3}},{id:'other',values:{name:'未关联'}}],
    views:[{id:'grid',title:'表格',type:'grid'}],
  };
  const doc = { version:1, activeTableId:'orders', tables:[table,stock] };
  const { markup } = renderSmartPrintPage(doc, {tableId:'orders',templateId:'paper',recordIds:['order','blank']});
  assert.match(markup, /用料明细[\s\S]+需求[\s\S]+乙料<\/td><td>6<\/td>[\s\S]+甲料<\/td><td>4<\/td>/);
  assert.match(markup, /D-2[\s\S]+暂无关联记录/);
  assert.doesNotMatch(markup, /未关联/);
});

test('a worksheet template prints its merged and styled cells with the clicked record data', () => {
  const template = {
    id: 'worksheet', title: '内部模板名', orientation: 'portrait', margins: { top: 10, right: 10, bottom: 10, left: 10 },
    fields: [],
    layout: {
      columnWidths: [100, 200, 100],
      rowHeights: [40, 36, 32],
      cells: [
        { row: 0, column: 0, text: '领料 <明细>', columnSpan: 3,
          style: { bold: true, align: 'center', color: '#24344d', background: '#e6ecfa', border: true } },
        { row: 1, column: 0, text: '部件', rowSpan: 2 },
        { row: 1, column: 1, text: '', fieldId: 'title' },
        { row: 2, column: 2, text: '', fieldId: 'total' },
      ],
    },
  };
  const doc = { version: 1, activeTableId: 'stock', tables: [{
    id: 'stock', title: '物料', printTemplates: [template],
    fields: [
      { id: 'title', type: 'text', title: '零件' },
      { id: 'quantity', type: 'number', title: '数量' },
      { id: 'total', type: 'formula', title: '合计', formula: '=[@quantity]*2' },
    ],
    records: [
      { id: 'first', values: { title: '导轨 <实物>', quantity: 6 } },
      { id: 'second', values: { title: '未选中的部件', quantity: 43 } },
    ],
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] };
  const { markup } = renderSmartPrintPage(doc, { tableId: 'stock', templateId: 'worksheet', recordIds: ['first'] });
  assert.match(markup, /<table class="print-layout"[^>]*style="width:min\(100%,400px\)"/);
  assert.match(markup, /<col style="width:25%"><col style="width:50%"><col style="width:25%">/);
  assert.match(markup, /<tr style="height:40px"><td colspan="3"[^>]*>领料 &lt;明细&gt;<\/td><\/tr>/);
  assert.match(markup, /font-weight:700;[^"]*text-align:center;[^"]*color:#24344d;[^"]*background-color:#e6ecfa;[^"]*border:[^"]+/);
  assert.match(markup, /<tr style="height:36px"><td rowspan="2">部件<\/td><td data-print-value-cell>导轨 &lt;实物&gt;<\/td><td><\/td><\/tr>/);
  assert.match(markup, /<tr style="height:32px"><td><\/td><td data-print-value-cell>12<\/td><\/tr>/);
  assert.doesNotMatch(markup, /<h1>|未选中的部件/);
});

test('single-sheet records each print their own page number and apply only supported formatting', () => {
  const template = {
    id: 'worksheet', title: '模板', heading: '出库单', orientation: 'landscape',
    margins: { top: 10, right: 10, bottom: 10, left: 10 }, fields: [],
    layout: {
      columnWidths: [160, 120], rowHeights: [32],
      cells: [
        { row: 0, column: 0, text: '', fieldId: 'title', style: {
          italic: true, underline: true, strike: true, wrap: true,
          vertical: 'bottom', fontSize: 18, fontFamily: 'Arial', color: 'rebeccapurple',
        } },
        { row: 0, column: 1, text: '', pageNumber: true },
      ],
    },
  };
  const doc = { version: 1, activeTableId: 'stock', tables: [{
    id: 'stock', title: '物料', printTemplates: [template],
    fields: [{ id: 'title', type: 'text', title: '部件' }],
    records: [{ id: 'first', values: { title: '甲' } }, { id: 'second', values: { title: '乙' } }],
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] };
  const { markup } = renderSmartPrintPage(doc, { tableId: 'stock', templateId: 'worksheet', recordIds: ['second', 'first', 'second'] });
  const sheets = [...markup.matchAll(/<article>([\s\S]*?)<\/article>/g)].map(match => match[1]);
  assert.equal(sheets.length, 2);
  assert.match(sheets[0], /<h1>出库单<\/h1>[\s\S]*>乙<\/td><td data-print-value-cell>1-1<\/td>/);
  assert.match(sheets[1], /<h1>出库单<\/h1>[\s\S]*>甲<\/td><td data-print-value-cell>1-1<\/td>/);
  for (const style of ['font-style:italic', 'text-decoration:underline line-through', 'white-space:pre-wrap',
    'vertical-align:bottom', 'font-size:18px', 'font-family:Arial']) {
    assert.ok(sheets[0].includes(style), style);
  }
  assert.doesNotMatch(markup, /rebeccapurple/);
});

function detailWorksheet() {
  const view = { id: 'grid', title: '表格', type: 'grid' };
  const template = {
    id: 'paper', title: '领料单', orientation: 'portrait', margins: { top: 10, right: 10, bottom: 10, left: 10 }, fields: [],
    layout: {
      columnWidths: [65, 120, 85, 100, 90], rowHeights: [30, 32, 38, 31, 36, 30],
      detailRows: [{ row: 1, lastRow: 2, linkFieldId: 'materials' }, { row: 4, lastRow: 4, linkFieldId: 'spares' }],
      cells: [
        { row: 0, column: 0, text: '', fieldId: 'name', columnSpan: 5 },
        { row: 1, column: 0, text: '', detail: { ordinal: true }, style: { border: true } },
        { row: 1, column: 1, text: '', detail: { fieldId: 'name' } },
        { row: 1, column: 2, text: '', detail: { fieldId: 'need' }, style: { background: '#CCCCCC' } },
        { row: 1, column: 3, text: '', detail: { fieldId: 'photo' } },
        { row: 1, column: 4, text: '', detail: { fieldId: 'supplier' } },
        { row: 2, column: 2, text: '', style: { background: '#DDEEFF' } },
        { row: 3, column: 0, text: '备用件', columnSpan: 5 },
        { row: 4, column: 0, text: '', detail: { ordinal: true } },
        { row: 4, column: 1, text: '', detail: { fieldId: 'name' }, columnSpan: 2 },
        { row: 4, column: 3, text: '配件' },
        { row: 5, column: 0, text: '页尾', columnSpan: 4 },
        { row: 5, column: 4, text: '', pageNumber: true },
      ],
    },
  };
  const orders = {
    id: 'orders', title: '领料单', printTemplates: [template], views: [view],
    fields: [
      { id: 'name', type: 'text', title: '单号' },
      { id: 'materials', type: 'recordLink', title: '物料', recordLinkSettings: { tableId: 'stock', multiple: true } },
      { id: 'spares', type: 'recordLink', title: '备用件', recordLinkSettings: { tableId: 'stock', multiple: true } },
    ],
    records: [
      { id: 'order', values: { name: '领料编号-1', materials: ['b', 'c', 'a'], spares: ['a', 'b'] } },
      { id: 'blank', values: { name: '领料编号-2' } },
    ],
  };
  const stock = {
    id: 'stock', title: '库存', views: [view], fields: [
      { id: 'name', type: 'text', title: '物料' },
      { id: 'quantity', type: 'number', title: '数量' },
      { id: 'need', type: 'formula', title: '用量', formula: '=[@quantity]*2' },
      { id: 'photo', type: 'attachment', title: '照片' },
      { id: 'supplier', type: 'recordLink', title: '厂商', recordLinkSettings: { tableId: 'suppliers', multiple: true } },
    ],
    records: [
      { id: 'a', values: { name: '甲料', quantity: 2, photo: [{ name: '实物.png', url: '/assets/part-preview.png' }] } },
      { id: 'b', values: { name: '乙料 <零件>', quantity: 3, supplier: ['blue'] } },
      { id: 'c', values: { name: '丙料', quantity: 8 } },
      { id: 'other', values: { name: '未关联' } },
    ],
  };
  const suppliers = {
    id: 'suppliers', title: '厂商', views: [view], fields: [{ id: 'name', type: 'text', title: '名称' }],
    records: [{ id: 'blue', values: { name: '蓝厂' } }],
  };
  return { document: { version: 1, activeTableId: 'orders', tables: [orders, stock, suppliers] }, template };
}

function printedDetailSheets(markup) {
  return [...markup.matchAll(/<article>([\s\S]*?)<\/article>/g)].map(([, sheet]) => ({
    markup: sheet,
    rows: [...sheet.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(([, row]) =>
      [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(([, cell]) => cell)),
  }));
}

test('fixed worksheet detail slots continue without losing rows, repeat headers and reset row numbers', () => {
  const { document } = detailWorksheet();
  const { markup } = renderSmartPrintPage(document, { tableId: 'orders', templateId: 'paper', recordIds: ['order', 'blank'] });
  const sheets = printedDetailSheets(markup);
  assert.equal(sheets.length, 3);
  assert.deepEqual(sheets.map(sheet => sheet.rows.length), [6, 6, 6]);
  assert.deepEqual(sheets.map(({ rows }) => [rows[0][0], ...rows[5]]), [
    ['领料编号-1', '页尾', '2-1'], ['领料编号-1', '页尾', '2-2'], ['领料编号-2', '页尾', '1-1'],
  ]);
  assert.deepEqual(sheets[0].rows.slice(1, 3), [
    ['1', '乙料 &lt;零件&gt;', '6', '', '蓝厂'], ['2', '丙料', '16', '', ''],
  ]);
  assert.deepEqual(sheets[1].rows[1].slice(0, 3), ['1', '甲料', '4']);
  assert.match(sheets[1].rows[1][3], /<img src="\/assets\/part-preview.png" alt="实物.png">/);
  assert.deepEqual(sheets[1].rows[2], ['', '', '', '', '']);
  assert.deepEqual(sheets[2].rows.slice(1, 3), [['', '', '', '', ''], ['', '', '', '', '']]);
  assert.deepEqual(sheets.map(({ rows }) => rows[4]), [['1', '甲料', '配件', ''], ['1', '乙料 &lt;零件&gt;', '配件', ''], ['', '', '', '']]);
  assert.match(sheets[0].markup, /<tr style="height:38px">[^]*?background-color:#DDEEFF">16<\/td>/);
  assert.match(sheets[1].markup, /<tr style="height:38px">[^]*?background-color:#DDEEFF"><\/td>/);
  assert.doesNotMatch(markup, /未关联/);
});

test('fixed detail continuations keep other headers and omit the main cell for the expanded association', () => {
  const { document, template } = detailWorksheet();
  const [orders] = document.tables;
  orders.fields.push({ id:'review', type:'recordLink', title:'复核', recordLinkSettings:{ tableId:'stock', multiple:true } });
  orders.records[0].values.review = ['c'];
  template.layout.cells[0].columnSpan = 3;
  template.layout.cells.push(
    { row:0, column:3, fieldId:'materials' },
    { row:0, column:4, fieldId:'review' },
  );
  const { markup } = renderSmartPrintPage(document, { tableId:'orders', templateId:'paper', recordIds:['order'] });
  const sheets = printedDetailSheets(markup);
  assert.deepEqual(sheets.map(({ rows }) => rows[0]), [
    ['领料编号-1', '乙料 &lt;零件&gt;,丙料,甲料', '丙料'],
    ['领料编号-1', '', '丙料'],
  ]);
  assert.equal(sheets[1].rows[1][1], '甲料');
});

test('dynamic worksheet bands grow and shrink independently and move the following template rows', () => {
  const { document, template } = detailWorksheet();
  template.layout.detailMode = 'dynamic';
  const { markup } = renderSmartPrintPage(document, { tableId: 'orders', templateId: 'paper', recordIds: ['order', 'blank'] });
  const sheets = printedDetailSheets(markup);
  assert.deepEqual(sheets.map(sheet => sheet.rows.length), [8, 3]);
  assert.deepEqual(sheets[0].rows.slice(1, 4).map(row => row.slice(0, 3)),
    [['1', '乙料 &lt;零件&gt;', '6'], ['2', '丙料', '16'], ['3', '甲料', '4']]);
  assert.deepEqual(sheets[0].rows.slice(4), [
    ['备用件'], ['1', '甲料', '配件', ''], ['2', '乙料 &lt;零件&gt;', '配件', ''], ['页尾', '1-1'],
  ]);
  assert.deepEqual(sheets[1].rows, [['领料编号-2'], ['备用件'], ['页尾', '1-1']]);
  assert.doesNotMatch(markup, /height:38px|#DDEEFF|未关联/);
});

function detailWorksheetWithNotes() {
  const sample = detailWorksheet();
  sample.template.layout.columnWidths.push(100, 100);
  sample.template.layout.cells.push(
    { row: 1, column: 5, text: '规格 <备注>', rowSpan: 2, style: { border: true, wrap: true } },
    { row: 2, column: 6, text: '跨区备注', rowSpan: 4 },
  );
  return sample;
}

test('fixed detail continuations keep side notes on every sheet, including those with only blank slots', () => {
  const { document } = detailWorksheetWithNotes();
  const { markup } = renderSmartPrintPage(document, { tableId: 'orders', templateId: 'paper', recordIds: ['order', 'blank'] });
  const sheets = printedDetailSheets(markup);
  assert.equal(sheets.length, 3);
  assert.deepEqual(sheets.map(sheet => sheet.rows[5]), [
    ['页尾', '2-1', ''], ['页尾', '2-2', ''], ['页尾', '1-1', ''],
  ]);
  for (const sheet of sheets) {
    assert.equal(sheet.rows.length, 6);
    assert.equal(sheet.rows[1][5], '规格 &lt;备注&gt;');
    assert.equal(sheet.rows[2][5], '跨区备注');
    assert.match(sheet.markup, /<td rowspan="2" style="white-space:pre-wrap;border:[^"]+">规格 &lt;备注&gt;<\/td>/);
    assert.match(sheet.markup, /<td rowspan="4">跨区备注<\/td>/);
    assert.equal(sheet.markup.match(/规格 &lt;备注&gt;/g).length, 1);
    assert.equal(sheet.markup.match(/跨区备注/g).length, 1);
  }
  assert.deepEqual(sheets[2].rows[1].slice(0, 5), ['', '', '', '', '']);
});

test('dynamic detail expansion remaps side notes across bands and retains only the structural rows needed when empty', () => {
  const { document, template } = detailWorksheetWithNotes();
  template.layout.detailMode = 'dynamic';
  const { markup } = renderSmartPrintPage(document, { tableId: 'orders', templateId: 'paper', recordIds: ['order', 'blank'] });
  const [populated, blank] = printedDetailSheets(markup);
  assert.deepEqual([populated.rows.length, blank.rows.length], [8, 6]);
  assert.match(populated.markup, /<td rowspan="3" [^>]+>规格 &lt;备注&gt;<\/td>/);
  assert.match(populated.markup, /<td rowspan="6">跨区备注<\/td>/);
  assert.match(blank.markup, /<td rowspan="2" [^>]+>规格 &lt;备注&gt;<\/td>/);
  assert.match(blank.markup, /<td rowspan="4">跨区备注<\/td>/);
  for (const sheet of [populated, blank]) {
    assert.equal(sheet.markup.match(/规格 &lt;备注&gt;/g).length, 1);
    assert.equal(sheet.markup.match(/跨区备注/g).length, 1);
    assert.equal(sheet.rows.at(-1)[0], '页尾');
  }
  assert.deepEqual(populated.rows.slice(1, 4).map(row => row.slice(0, 3)),
    [['1', '乙料 &lt;零件&gt;', '6'], ['2', '丙料', '16'], ['3', '甲料', '4']]);
  assert.doesNotMatch(blank.markup, /甲料|乙料|丙料/);
});

test('a style merge repeated from the prototype leaves room for a vertical note in a reserved row', () => {
  const { document, template } = detailWorksheetWithNotes();
  const crossing = template.layout.cells.find(cell => cell.text === '跨区备注');
  crossing.column = 7;
  crossing.text = '';
  crossing.fieldId = 'name';
  template.layout.columnWidths.push(50);
  template.layout.cells.push({ row: 1, column: 6, columnSpan: 2, text: '', style: { background: '#FABADA' } });
  const { markup } = renderSmartPrintPage(document, { tableId: 'orders', templateId: 'paper', recordIds: ['order', 'blank'] });
  const [first, , blank] = printedDetailSheets(markup);
  assert.match(first.markup, /colspan="2" style="background-color:#FABADA"/);
  assert.match(first.markup, /<td style="background-color:#FABADA"><\/td><td rowspan="4" data-print-value-cell>领料编号-1<\/td>/);
  assert.match(blank.markup, /<td style="background-color:#FABADA"><\/td><td rowspan="4" data-print-value-cell>领料编号-2<\/td>/);
});

test('printing the clicked row and a searched batch opens isolated previews without saving a document', {
  skip: !process.env.WENSHU_TEST_BROWSER_PATH, timeout: 60000,
}, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => {
    cdp?.close();
    await browser?.dispose();
    await host.close();
  });
  browser = await launchChromium({ executable: process.env.WENSHU_TEST_BROWSER_PATH });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  async function evaluate(code) {
    const response = await send('Runtime.evaluate', {
      expression: `(async () => {${code}})()`, returnByValue: true, awaitPromise: true,
    });
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    return response.result.value;
  }
  async function waitFor(expression) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate(`return Boolean(${expression})`)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(`Timed out waiting for ${expression}`);
  }
  await send('Page.navigate', { url: host.url });
  await waitFor('window.ready');
  const resizeViewport = width => send('Emulation.setDeviceMetricsOverride', { width, height:760, deviceScaleFactor:1, mobile:false });
  await resizeViewport(405);
  const settings = { ...defaultSmartButtonSettings(), label: '打印', action: { type: 'printRecord', templateId: 'taskPrint' } };
  await evaluate(`
    const table = sample.tables[0];
    table.printTemplates = [{ id:'taskPrint', title:'任务单', orientation:'landscape',
      margins:{ top:12,right:12,bottom:12,left:12 }, fields:[{fieldId:'title'},{fieldId:'clock'}],
      detail:{linkFieldId:'parts',title:'领料明细',fields:[{fieldId:'name'},{fieldId:'need'}]} }];
    table.fields.push({id:'parts',title:'物料关联',type:'recordLink',recordLinkSettings:{tableId:'stock',multiple:true}});
    table.records[1].values.parts = ['bb','aa'];
    sample.tables.push({id:'stock',title:'库存',fields:[{id:'name',title:'名称',type:'text'},{id:'qty',title:'数量',type:'number'},
      {id:'need',title:'用量',type:'formula',formula:'=[@qty]*2'}],
      records:[{id:'aa',values:{name:'甲料',qty:2}},{id:'bb',values:{name:'乙料',qty:3}}],
      views:[{id:'grid',title:'表格',type:'grid'}]});
    table.fields.push({id:'clock',title:'取样时间',type:'formula',formula:'=NOW()'},
      {id:'print', title:'打印按钮',type:'button', buttonSettings:${JSON.stringify(settings)}});
    await reopen();
    window.q = selector => document.querySelector(selector);
    q('[data-button-field-id="print"][data-record-id="b"]').click();
  `);
  await waitFor('q("[data-print-frame]")?.contentDocument?.querySelector("article") && !q("[data-print-execute]").disabled');
  assert.deepEqual(await evaluate(`return [...q('[data-print-frame]').contentDocument.querySelectorAll('article td')].map(td => td.textContent).slice(0,1)`), ['第二条']);
  assert.deepEqual(await evaluate(`return [...q('[data-print-frame]').contentDocument.querySelectorAll('article section td')].map(td => td.textContent)`),
    ['乙料', '6', '甲料', '4']);
  const screen = () => evaluate(`
    const frame = q('[data-print-frame]');
    const dialog = frame.closest('.sd-panel');
    const paper = frame.contentDocument.querySelector('article');
    const bounds = dialog.getBoundingClientRect();
    return { width:paper.getBoundingClientRect().width, viewport:frame.contentDocument.documentElement.clientWidth,
      fit:q('[data-print-fit]')?.getAttribute('aria-pressed'), full:q('[data-print-fullscreen]')?.getAttribute('aria-pressed'),
      expanded: bounds.left === 0 && bounds.top === 0 && bounds.width === innerWidth && bounds.height === innerHeight };
  `);
  await evaluate(`window.originalPrintFrame = q('[data-print-frame]'); window.originalPrintMarkup = originalPrintFrame.srcdoc;`);
  const initial = await screen();
  assert.equal(initial.fit, 'false');
  assert.ok(initial.width > initial.viewport * 2, 'the formal preview starts at actual size');
  assert.equal(await evaluate(`return q('[data-print-fit]').textContent;`), '适应屏幕');
  await evaluate(`q('[data-print-fit]').click()`);
  assert.equal(await evaluate(`return q('[data-print-fit]').textContent;`), '实际大小');
  const fitted = await screen();
  assert.deepEqual([fitted.fit, fitted.full, fitted.width <= fitted.viewport], ['true', 'false', true]);
  await resizeViewport(550);
  await waitFor(`originalPrintFrame.contentDocument.querySelector('article').getBoundingClientRect().width > ${fitted.width}`);
  const wider = await screen();
  assert.ok(wider.width <= wider.viewport, 'fit follows the live frame width');
  await resizeViewport(405);
  await waitFor(`originalPrintFrame.contentDocument.querySelector('article').getBoundingClientRect().width < ${wider.width}`);
  const narrowed = await screen();
  assert.ok(narrowed.width <= narrowed.viewport, 'fit stays within the frame after it narrows');
  await evaluate(`q('[data-print-fit]').click()`);
  const actualSize = await screen();
  assert.equal(actualSize.fit, 'false');
  assert.ok(actualSize.width > actualSize.viewport * 2, 'actual-size preview retains the physical paper width');
  await evaluate(`q('[data-print-fit]').click(); q('[data-print-fullscreen]').click();`);
  await waitFor(`q('[data-print-fullscreen]').getAttribute('aria-pressed') === 'true'`);
  const expanded = await screen();
  assert.deepEqual([expanded.full, expanded.expanded, expanded.width <= expanded.viewport], ['true', true, true]);
  await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 });
  await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 });
  assert.equal(await evaluate(`return q('[data-print-fullscreen]').getAttribute('aria-pressed') === 'false' && document.activeElement === q('[data-print-fullscreen]')`), true);
  assert.equal(await evaluate(`return q('[data-print-frame]') === originalPrintFrame && q('[data-print-frame]').srcdoc === originalPrintMarkup`), true);
  await send('Emulation.clearDeviceMetricsOverride');
  await evaluate(`
    const frame = q('[data-print-frame]');
    window.printWasCalled = false;
    frame.contentWindow.print = () => { window.printWasCalled = true; };
    Date.now = () => 1811221000000;
    q('[data-print-execute]').click();
  `);
  assert.equal(await evaluate('return window.printWasCalled'), true, 'the snapshot time stays stable until confirmation');
  await evaluate(`
    q('[data-panel-form] [data-action=panel-cancel]').click();
    q('[data-action=custom-print]').click();
  `);
  await waitFor('q("[data-action=print-template][data-print-template-id=taskPrint]")');
  await evaluate(`q('[data-action=print-template][data-print-template-id=taskPrint]').click();`);
  await waitFor('q("[data-print-record-search]")');
  await evaluate(`
    const search = q('[data-print-record-search]');
    search.value = '第一';
    search.dispatchEvent(new Event('input', {bubbles:true}));
  `);
  assert.equal(await evaluate(`return q('[data-print-record-list] input[value=b]').closest('tr').hidden`), true);
  await evaluate(`
    q('[data-print-record-list] input[value=a]').click();
    q('[data-print-record-search]').value = '';
    q('[data-print-record-search]').dispatchEvent(new Event('input', {bubbles:true}));
    q('[data-print-record-list] input[value=b]').click();
    q('[data-panel-form]').requestSubmit();
  `);
  await resizeViewport(405);
  await waitFor('q("[data-print-frame]")?.contentDocument?.querySelectorAll("article").length === 2');
  assert.deepEqual(await evaluate(`
    return [...q('[data-print-frame]').contentDocument.querySelectorAll('article')]
      .map(page => page.querySelector('td').textContent);
  `), ['第一条', '第二条']);
  await evaluate(`q('[data-print-fit]').click();`);
  const fittedWidths = await evaluate(`
    const frame = q('[data-print-frame]');
    const paper = frame.contentDocument;
    return [...paper.querySelectorAll('article')].map(page =>
      page.getBoundingClientRect().width < paper.documentElement.clientWidth);
  `);
  assert.deepEqual(fittedWidths, [true, true], 'fit scales all pages');
  assert.equal(await evaluate('return persisted.length'), 0);
  const printable = await evaluate(`return q('[data-print-frame]').srcdoc`);
  const { targetId: paperId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: paperSession } = await cdp.send('Target.attachToTarget', { targetId: paperId, flatten: true });
  t.after(() => cdp.send('Target.closeTarget', { targetId: paperId }).catch(() => {}));
  const { frameTree } = await cdp.send('Page.getFrameTree', {}, paperSession);
  await cdp.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: printable }, paperSession);
  const { data } = await cdp.send('Page.printToPDF', { preferCSSPageSize: true }, paperSession);
  const pdf = Buffer.from(data, 'base64').toString('latin1');
  assert.match(pdf, /\/Type\s*\/Pages[\s\S]*?\/Count\s+2\b/);
  const [, width, height] = /\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/.exec(pdf);
  assert.ok(Number(width) > Number(height), 'the browser PDF uses the landscape setting');

  await evaluate(`
    const table = sample.tables[0];
    table.records = [1, 2, 3].map(number => ({
      id:'order_' + number, values:{ title:'Work order ' + number },
    }));
    Object.assign(table.printTemplates[0], {
      orientation:'portrait', recordPagination:'continuous', fields:[],
      layout:{ columnWidths:[350], rowHeights:Array(9).fill(150), autoRowHeight:false,
        cells:Array.from({length:9}, (_, row) => row === 0
          ? { row, column:0, text:'', fieldId:'title' }
          : { row, column:0, text:'Line ' + row }) },
    });
    delete table.printTemplates[0].detail;
    await reopen();
    q('[data-action=custom-print]').click();
  `);
  await waitFor('q("[data-action=print-template][data-print-template-id=taskPrint]")');
  await evaluate(`q('[data-action=print-template][data-print-template-id=taskPrint]').click();`);
  await waitFor('q("[data-print-record-list] input[name=printRecord]")');
  await evaluate(`
    for (const input of document.querySelectorAll('[data-print-record-list] input[name=printRecord]')) input.click();
    q('[data-panel-form]').requestSubmit();
  `);
  await waitFor('q("[data-print-frame]")?.contentDocument?.querySelectorAll(".print-group > article").length === 3');
  await waitFor('!q("[data-print-execute]").disabled');
  const tallPrintable = await evaluate(`
    const frame = q('[data-print-frame]');
    let printed;
    frame.contentWindow.print = () => { printed = frame.contentDocument.documentElement.outerHTML; };
    q('[data-print-execute]').click();
    return printed;
  `);
  assert.ok(tallPrintable, 'the regular print action supplies the tall batch');
  await cdp.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html:`<!doctype html>${tallPrintable}` }, paperSession);
  const tallOutput = await cdp.send('Page.printToPDF', { preferCSSPageSize:true }, paperSession);
  const tallPdf = Buffer.from(tallOutput.data, 'base64').toString('latin1');
  assert.equal(Number(/\/Type\s*\/Pages[\s\S]*?\/Count\s+(\d+)\b/.exec(tallPdf)[1]), 5,
    'three oversized records share the unused space on continuation pages');
  const readPdfPages = output => evaluate(`
    const { getDocument, GlobalWorkerOptions } = await import('/vendor/pdfjs/pdf.mjs');
    GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.mjs';
    const bytes = Uint8Array.from(atob(${JSON.stringify(output.data)}), char => char.charCodeAt(0));
    const task = getDocument({ data:bytes, useWasm:false, isEvalSupported:false });
    try {
      const pdf = await task.promise;
      const pages = [];
      for (let index = 1; index <= pdf.numPages; index++) {
        const page = await pdf.getPage(index);
        pages.push((await page.getTextContent()).items.map(item => item.str).join(' '));
      }
      return pages;
    } finally { await task.destroy(); }
  `);
  const pageText = await readPdfPages(tallOutput);
  assert.match(pageText[1], /Line 6[\s\S]*Line 8[\s\S]*Work order 2[\s\S]*Line 2/);
  assert.deepEqual(pageText.join(' ').match(/Work order \d|Line \d/g),
    [1, 2, 3].flatMap(number => [
      'Work order ' + number, ...Array.from({ length:8 }, (_, row) => 'Line ' + (row + 1)),
    ]));

  await evaluate(`
    const template = sample.tables[0].printTemplates[0];
    template.margins = { top:25.4, right:19.05, bottom:25.4, left:19.05 };
    template.layout = {
      columnWidths:[350], rowHeights:[35, 38, ...Array(41).fill(35)], autoRowHeight:false,
      cells:[
        { row:0, column:0, text:'', pageNumber:true },
        { row:1, column:0, text:'', fieldId:'title' },
        ...Array.from({length:5}, (_, row) => ({ row:row + 2, column:0, text:'Field ' + (row + 1) })),
        ...Array.from({length:36}, (_, row) => ({ row:row + 7, column:0, text:'Mark ' + (row + 1) })),
      ],
    };
    await reopen();
    q('[data-action=custom-print]').click();
  `);
  await waitFor('q("[data-action=print-template][data-print-template-id=taskPrint]")');
  await evaluate(`q('[data-action=print-template][data-print-template-id=taskPrint]').click();`);
  await waitFor('q("[data-print-record-list] input[name=printRecord]")');
  await evaluate(`
    for (const input of document.querySelectorAll('[data-print-record-list] input[name=printRecord]')) input.click();
    q('[data-panel-form]').requestSubmit();
  `);
  await waitFor('q("[data-print-execute]") && !q("[data-print-execute]").disabled');
  const vertical = await evaluate(`
    return CSS.supports('column-wrap','wrap') && CSS.supports('column-height','100px');
  `);
  const screenPages = await evaluate(`
    const frame = q('[data-print-frame]');
    const doc = frame.contentDocument;
    const body = doc.body;
    const ids = [...doc.querySelectorAll('tr')].filter(row => row.textContent.startsWith('Mark '));
    const bounds = body.getBoundingClientRect();
    const pitch = (${vertical ? '297 * 96 / 25.4' : 'body.offsetWidth'} + 12) * bounds.width / body.offsetWidth;
    const direction = ${JSON.stringify(vertical ? 'top' : 'left')};
    const first = ${vertical ? 'bounds.top' : 'ids[0].getBoundingClientRect().left'};
    const result = [];
    for (const row of ids) {
      const page = Math.floor((row.getBoundingClientRect()[direction] - first + 2) / pitch);
      (result[page] ??= []).push(Number(row.textContent.slice(5)));
    }
    return result;
  `);
  const measuredPrintable = await evaluate(`
    const frame = q('[data-print-frame]');
    let printed;
    frame.contentWindow.print = () => { printed = frame.contentDocument.documentElement.outerHTML; };
    q('[data-print-execute]').click();
    return printed;
  `);
  await cdp.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html:`<!doctype html>${measuredPrintable}` }, paperSession);
  const measuredOutput = await cdp.send('Page.printToPDF', { preferCSSPageSize:true }, paperSession);
  const measuredPages = await readPdfPages(measuredOutput);
  const marks = (first, last) => Array.from({ length:last - first + 1 }, (_, i) => first + i);
  const measuredMarkers = [
    marks(1, 19), [...marks(20, 36), 1], marks(2, 27), [...marks(28, 36), ...marks(1, 9)], marks(10, 35), [36],
  ];
  assert.deepEqual(measuredPages.map(page => [...page.matchAll(/Mark (\d+)/g)].map(match => Number(match[1]))),
    measuredMarkers, 'WPS-sized rows and record separators produce the same per-page marker ranges');
  assert.deepEqual(measuredPages.map(page => page.match(/\b1-1\b/g)?.length ?? 0), [1, 1, 0, 1, 0, 0],
    'the record number prints once per record, even when its paper output spans multiple pages');
  assert.deepEqual(screenPages, measuredMarkers, 'the in-app preview shows the same six sheets before printing');
  await resizeViewport(1280);
  await evaluate(`q('[data-print-fullscreen]').click();`);
  assert.equal(await evaluate(`return q('[data-print-page-index]').textContent;`), '1 / 6');
  assert.equal(await evaluate(`return q('[data-print-page-previous]').disabled;`), true);
  await evaluate(`q('[data-print-page-next]').click();`);
  await waitFor(`q('[data-print-page-index]').textContent === '2 / 6'`);
  const axis = vertical ? 'scrollTop' : 'scrollLeft';
  assert.ok(await evaluate(`return q('[data-print-frame]').contentDocument.documentElement.${axis} > 0;`));
  if (vertical) {
    await send('Page.bringToFront');
    const frame = await evaluate(`const {x,y,width,height}=q('[data-print-frame]').getBoundingClientRect(); return {x:x+width/2,y:y+height/2};`);
    const start = await evaluate(`return q('[data-print-frame]').contentDocument.documentElement.scrollTop;`);
    await send('Input.dispatchMouseEvent', { type:'mouseWheel', ...frame, deltaX:0, deltaY:150 });
    await waitFor(`q('[data-print-frame]').contentDocument.documentElement.scrollTop > ${start + 100}`);
    assert.equal(await evaluate(`return q('[data-print-page-index]').textContent;`), '2 / 6');
  }
  const pageSize = () => evaluate(`
    const { body, documentElement } = q('[data-print-frame]').contentDocument;
    const bounds = body.getBoundingClientRect();
    const pageHeight = ${vertical ? '297 * 96 / 25.4 * bounds.width / body.offsetWidth' : 'bounds.height'};
    return [bounds.width, pageHeight, documentElement.clientWidth, documentElement.clientHeight];
  `);
  const [paperWidth, paperHeight, viewportWidth, viewportHeight] = await pageSize();
  assert.ok(paperWidth < viewportWidth && paperHeight > viewportHeight, 'height alone limits the full sheet');
  await evaluate(`q('[data-print-fit]').click();`);
  const [fittedWidth, fittedHeight, fittedViewportWidth, fittedViewportHeight] = await pageSize();
  assert.ok(fittedWidth < fittedViewportWidth && fittedHeight < fittedViewportHeight, 'fit displays the whole sheet');
  assert.ok(Math.abs(fittedWidth / paperWidth - fittedHeight / paperHeight) < 0.01, 'fit preserves the paper aspect ratio');
  assert.equal(await evaluate(`return q('[data-print-page-index]').textContent;`), '2 / 6', 'zoom preserves the current sheet');
  const scrollPosition = () => evaluate(`return q('[data-print-frame]').contentDocument.documentElement.${axis};`);
  const fittedPosition = await scrollPosition();
  await evaluate(`q('[data-print-fit]').click();`);
  assert.equal((await pageSize())[1], paperHeight, 'actual size restores the original paper dimensions');
  if (vertical) {
    assert.ok(Math.abs(await scrollPosition() - fittedPosition) <= 1, 'returning to actual size keeps the vertical scroll offset');
    assert.equal(await evaluate(`return q('[data-print-page-index]').textContent;`), '1 / 6', 'the displayed page follows the actual scroll position');
  } else {
    await evaluate(`q('[data-print-page-previous]').click();`);
    await waitFor(`q('[data-print-page-index]').textContent === '1 / 6'`);
  }
  await evaluate(`for (let i = 0; i < 5; i++) q('[data-print-page-next]').click();`);
  assert.equal(await evaluate(`return q('[data-print-page-index]').textContent;`), '6 / 6');
  assert.equal(await evaluate(`return q('[data-print-page-next]').disabled;`), true);

  await evaluate(`
    q('[data-panel-form] [data-action=panel-cancel]').click();
    q('[data-action=custom-print]').click();
  `);
  await waitFor('q("[data-action=print-template-edit][data-print-template-id=taskPrint]")');
  await evaluate(`q('[data-action=print-template-edit][data-print-template-id=taskPrint]').click();`);
  await waitFor('q("[data-print-template-preview]")');
  await evaluate(`q('[data-print-template-preview]').click();`);
  await waitFor('q("[data-print-draft-actions] [data-print-page-index]")?.textContent === "1 / 2"');
  await evaluate(`q('[data-print-draft-actions] [data-print-page-next]').click();`);
  assert.equal(await evaluate(`return q('[data-print-draft-actions] [data-print-page-index]').textContent;`), '2 / 2');
});

test('actual A4 printing respects linked detail pagination and fixed or adaptive row heights', {
  skip: !process.env.WENSHU_TEST_BROWSER_PATH, timeout: 60000,
}, async t => {
  const browser = await launchChromium({ executable: process.env.WENSHU_TEST_BROWSER_PATH });
  let cdp;
  t.after(async () => {
    cdp?.close();
    await browser.dispose();
  });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  const { frameTree } = await send('Page.getFrameTree');
  await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false });

  const { document, template } = detailWorksheetWithNotes();
  template.horizontalCenter = true;
  for (const [detailMode, recordPagination, expectedPages, expectedSpans] of [
    ['fixed', 'newPage', 3, [2, 2, 2]],
    ['fixed', 'continuous', 2, [2, 2, 2]],
    ['dynamic', 'newPage', 2, [3, 2]],
  ]) {
    template.layout.detailMode = detailMode;
    template.recordPagination = recordPagination;
    const { markup } = renderSmartPrintPage(document, { tableId: 'orders', templateId: 'paper', recordIds: ['order', 'blank'] });
    await send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: markup });
    const geometry = await send('Runtime.evaluate', {
      expression: `(() => {
        const sheets = [...document.querySelectorAll('.print-layout')];
        const rect = sheets[0].getBoundingClientRect();
        return { left: rect.left, right: rect.right, width: rect.width,
          paperHeight: document.body.firstElementChild.offsetHeight,
          clientWidth: document.documentElement.clientWidth, notes: sheets.map(sheet => {
            const row = sheet.rows[1];
            const note = row.cells[5], span = note.rowSpan;
            const box = note.getBoundingClientRect();
            const last = sheet.rows[row.rowIndex + span - 1].getBoundingClientRect();
            return {
              span, text: note.textContent, nextToDetail: box.left >= row.cells[4].getBoundingClientRect().right - 1,
              coversRows: Math.abs(box.bottom - last.bottom) < 1 && Math.abs(box.top - row.getBoundingClientRect().top) < 1,
            };
          }) };
      })()`,
      returnByValue: true,
    });
    assert.equal(geometry.exceptionDetails, undefined, geometry.exceptionDetails?.exception?.description);
    const { left, right, clientWidth, notes } = geometry.result.value;
    assert.ok(Math.abs(left - (clientWidth - right)) < 1, JSON.stringify(geometry.result.value));
    assert.equal(geometry.result.value.width, 660);
    assert.ok(geometry.result.value.paperHeight >= 1122, 'portrait preview reserves the height of an A4 sheet');
    assert.deepEqual(notes, expectedSpans.map(span => ({ span, text: '规格 <备注>', nextToDetail: true, coversRows: true })));
    const output = await send('Page.printToPDF', { preferCSSPageSize: true });
    const pdf = Buffer.from(output.data, 'base64').toString('latin1');
    assert.equal(Number(/\/Type\s*\/Pages[\s\S]*?\/Count\s+(\d+)\b/.exec(pdf)[1]), expectedPages);
    const [, paperWidth, paperHeight] = /\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/.exec(pdf).map(Number);
    assert.ok(Math.abs(paperWidth - 595.3) < 0.5 && Math.abs(paperHeight - 841.9) < 0.5);
  }

  const notes = Array.from({ length:23 }, (_, index) => `Long note line ${index + 1}`).join('\n');
  const grid = {
    columnWidths: [180, 190],
    rowHeights: [28, 34, 28, 28, 32],
    cells: [
      { row:0, column:0, rowSpan:2, text:notes, style:{ wrap:true, border:true } },
      ...[0, 1, 2, 3].map(row => ({ row, column:1, text:notes, style:{ wrap:true, border:true } })),
      { row:4, column:0, columnSpan:2, text:'Record footer', style:{ border:true } },
    ],
  };
  template.layout = grid;
  for (const autoRowHeight of [false, true]) {
    grid.autoRowHeight = autoRowHeight;
    const { markup } = renderSmartPrintPage(document, { tableId:'orders', templateId:'paper', recordIds:['order'] });
    await send('Page.setDocumentContent', { frameId:frameTree.frame.id, html:markup });
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression: `(() => {
        const table = document.querySelector('.print-layout');
        const roundedHeight = row => Math.round(row.getBoundingClientRect().height);
        const merged = table.rows[0].cells[0];
        return { heights:[...table.rows].map(roundedHeight), merged:roundedHeight(merged),
          footer:table.rows[4].textContent };
      })()`,
      returnByValue:true,
    });
    assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
    assert.equal(result.value.footer, 'Record footer');
    if (autoRowHeight) assert.ok(result.value.heights.slice(0, 4).every(height => height > 300));
    else {
      assert.deepEqual(result.value.heights, grid.rowHeights);
      assert.equal(result.value.merged, grid.rowHeights[0] + grid.rowHeights[1]);
    }
    const output = await send('Page.printToPDF', { preferCSSPageSize:true });
    const pdf = Buffer.from(output.data, 'base64').toString('latin1');
    const count = Number(/\/Type\s*\/Pages[\s\S]*?\/Count\s+(\d+)\b/.exec(pdf)[1]);
    if (autoRowHeight) assert.ok(count > 1, 'wrapped content expands across pages');
    else assert.equal(count, 1, 'fixed rows keep the record within one physical page');
  }

  const orderIds = ['card_a', 'card_b', 'card_c', 'card_d'];
  document.tables[0].records = orderIds.map((id, index) => ({ id, values:{name:'Work order ' + (index + 1)} }));
  template.recordPagination = 'continuous';
  for (const [height, rows, ids, pages] of [
    [50, 4, orderIds, 1],
    [110, 5, orderIds, 4],
    [150, 9, orderIds.slice(0, 1), 2],
  ]) {
    template.layout = {
      columnWidths:[350], rowHeights:Array(rows).fill(height), autoRowHeight:false,
      cells:Array.from({length:rows}, (_, row) => row === 0
        ? {row, column:0, text:'', fieldId:'name', style:{border:true}}
        : {row, column:0, text:'Line ' + row, style:{border:true}}),
    };
    const { markup } = renderSmartPrintPage(document, {tableId:'orders',templateId:'paper',recordIds:ids});
    await send('Page.setDocumentContent', {frameId:frameTree.frame.id, html:markup});
    const output = await send('Page.printToPDF', {preferCSSPageSize:true});
    const pdf = Buffer.from(output.data, 'base64').toString('latin1');
    const count = Number(/\/Type\s*\/Pages[\s\S]*?\/Count\s+(\d+)\b/.exec(pdf)[1]);
    assert.equal(count, pages, `${ids.length} continuous record(s), ${rows * height}px per record`);
  }
});
