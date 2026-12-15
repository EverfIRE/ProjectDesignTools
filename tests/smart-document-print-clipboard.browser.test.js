import assert from 'node:assert/strict';
import test from 'node:test';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

async function openPrintEditor(t, setup = '') {
  const host = await hostSmartDocument();
  let browser, connection;
  t.after(async () => { connection?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  connection = await connectCDP(browser.webSocketUrl);
  const { targetId } = await connection.send('Target.createTarget', { url:'about:blank' });
  const { sessionId } = await connection.send('Target.attachToTarget', { targetId, flatten:true });
  const send = (method, params = {}) => connection.send(method, params, sessionId);
  const markerRequests = [];
  connection.on('Network.requestWillBeSent', ({ request }) => {
    if (request.url.includes('print-paste-marker')) markerRequests.push(request.url);
  });
  await send('Network.enable');
  async function run(code) {
    const reply = await send('Runtime.evaluate', {
      expression:`(async () => { const find = selector => document.querySelector(selector); ${code} })()`,
      awaitPromise:true, returnByValue:true,
    });
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  }
  async function wait(expression) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await run(`return Boolean(${expression});`)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(`Missing UI: ${expression}`);
  }
  const query = selector => `find(${JSON.stringify(selector)})`;
  const click = async selector => { await wait(query(selector)); await run(`${query(selector)}.click();`); };
  const cellAt = (row, column) => query(`[data-print-grid-cell="${row}:${column}"]`);
  const select = (row, column, extend = false) => run(`
    ${cellAt(row, column)}.dispatchEvent(new MouseEvent('click', { bubbles:true, shiftKey:${extend} }));
  `);
  const set = (selector, value) => run(`
    const control = ${query(selector)};
    control.value = ${JSON.stringify(value)};
    control.dispatchEvent(new Event('input', { bubbles:true }));
    control.dispatchEvent(new Event('change', { bubbles:true }));
  `);
  const paste = async (row, column, { html, plain }) => {
    await select(row, column);
    await run(`
      const clipboardData = new DataTransfer();
      ${html !== undefined ? `clipboardData.setData('text/html', ${JSON.stringify(html)});` : ''}
      ${plain !== undefined ? `clipboardData.setData('text/plain', ${JSON.stringify(plain)});` : ''}
      ${cellAt(row, column)}.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles:true, cancelable:true }));
    `);
  };
  const status = () => run("return find('[data-print-grid-status]').textContent;");
  const commit = async () => {
    await run("find('[data-panel-form]').requestSubmit();");
    await wait("find('[data-action=print-template-edit]')");
    await click('[data-panel-form] [data-action=panel-cancel]');
    assert.equal(await run('return await editor.save();'), true);
    return run('return sample.tables[0].printTemplates[0];');
  };
  await send('Page.navigate', { url:host.url });
  await wait('window.ready');
  if (setup) await run(setup);
  await click('.sd-toolbar [data-action=custom-print]');
  await click(setup ? '[data-action=print-template-edit]' : '[data-action=print-template-add]');
  await wait(cellAt(0, 0));
  return { run, wait, click, set, paste, select, cellAt, status, commit, markerRequests };
}

test('external spreadsheet clipboard preserves table layout and displayed values without loading clipboard resources', {
  skip:!executable, timeout:60000,
}, async t => {
  const { run, wait, click, set, paste, select, cellAt, status, commit, markerRequests } = await openPrintEditor(t);
  await set('[name=templateTitle]', '外部工作表模板');
  const html = '<html><head><style>' +
    "@import url('/print-paste-marker.css');" +
    '.xlTitle { text-align:center; background-color:#b1dcc4; }' +
    "td.xlCode { color:#004890; background-color:#f6ddb7; border:1px solid black; text-align:right; vertical-align:bottom; font-size:10.5pt; font-family:Arial; background-image:url('/print-paste-marker-background.png'); }" +
    '</style></head><body><table><colgroup><col style="width:66pt"><col width="112"><col style="width:72pt"></colgroup>' +
    '<tr style="height:30pt"><td colspan="3" class="xlTitle" style="color:#112233"><b>领料 &amp; 检验</b></td></tr>' +
    '<tr height="37"><td rowspan="2" class="xlCode" x:num="7">0007</td>' +
    '<td x:f="=SUM(1,2)">4.20<script>fetch("/print-paste-marker-script")</script><img src="/print-paste-marker.png"><iframe src="/print-paste-marker.html"></iframe></td>' +
    '<td style="white-space:pre-wrap">第一行<br>第二行</td></tr>' +
    '<tr height="28"><td>待签</td><td style="font-style:italic;text-decoration:underline">定稿</td></tr></table></body></html>';
  await paste(0, 0, { html, plain:'不应覆盖表格结构' });
  assert.equal(await run('return ' + cellAt(0,0) + '.textContent;'), '领料 & 检验');
  assert.equal(await run('return ' + cellAt(0,0) + '.colSpan;'), 3);
  assert.equal(await run('return ' + cellAt(1,0) + '.rowSpan;'), 2);
  assert.equal(await run('return ' + cellAt(1,1) + '.textContent;'), '4.20');

  await paste(4, 0, { html:'<table><tr><td>仅 HTML</td><td>标题 &lt;总表&gt;</td></tr></table>' });
  assert.equal(await run('return ' + cellAt(4,1) + '.textContent;'), '标题 <总表>');
  await paste(4, 2, { html:'<p>忽略的段落</p>', plain:'文本回退' });
  assert.equal(await run('return ' + cellAt(4,2) + '.textContent;'), '文本回退');

  await paste(0, 0, { html:'<table><tr><td>重叠</td><td>第二列</td></tr></table>' });
  assert.match(await status(), /合并/);
  assert.equal(await run('return ' + cellAt(0,0) + '.textContent;'), '领料 & 检验');
  await paste(3, 0, { html:'<table><tr><td colspan="21">超限</td></tr></table>', plain:'不应回退后写入' });
  assert.match(await status(), /上限|超|范围|列/);
  assert.equal(await run('return ' + cellAt(3,0) + '.textContent;'), '数量');

  await select(3, 0);
  await select(3, 1, true);
  await run('window.clipboard = new DataTransfer();' + cellAt(3,1) +
    ".dispatchEvent(new ClipboardEvent('copy', { clipboardData:window.clipboard, bubbles:true, cancelable:true }));" +
    "window.clipboard.setData('text/html', '<table><tr><td>优先使用内部数据</td></tr></table>');");
  await select(5, 0);
  await run(cellAt(5,0) + ".dispatchEvent(new ClipboardEvent('paste', { clipboardData:window.clipboard, bubbles:true, cancelable:true }));");
  const saved = await commit();
  assert.deepEqual(saved.layout.columnWidths, [88,112,96]);
  assert.deepEqual(saved.layout.rowHeights.slice(0, 3), [40,37,28]);
  const readCell = (row, column) => saved.layout.cells.find(cell => cell.row === row && cell.column === column);
  assert.deepEqual(readCell(0,0), { row:0, column:0, text:'领料 & 检验', columnSpan:3,
    style:{ bold:true, align:'center', color:'#112233', background:'#b1dcc4' } });
  assert.deepEqual(readCell(1,0), { row:1, column:0, text:'0007', rowSpan:2,
    style:{ border:true, align:'right', vertical:'bottom', color:'#004890', background:'#f6ddb7', fontSize:14, fontFamily:'Arial' } });
  assert.equal(readCell(1,1).text, '4.20');
  assert.equal(readCell(1,2).text, '第一行\n第二行');
  assert.equal(readCell(1,2).style.wrap, true);
  assert.equal(readCell(2,2).style.italic, true);
  assert.equal(readCell(2,2).style.underline, true);
  assert.equal(readCell(5,1).fieldId, 'amount');

  await run("sample.tables[0].fields.push({ id:'print_btn', title:'打印按钮', type:'button', buttonSettings:{" +
    "label:'打印此行', color:'blue', successMessage:'', action:{ type:'printRecord', templateId:" + JSON.stringify(saved.id) +
    ' } } });await reopen();');
  await click('[data-record-row=b] [data-action=run-smart-button][data-button-field-id=print_btn]');
  const frame = "find('[data-print-frame]')?.contentDocument";
  await wait(frame + "?.querySelector('article table')");
  const actual = await run(`
    const table = ${frame}.querySelector('article table');
    const title = table.rows[0].cells[0], code = table.rows[1].cells[0];
    return {
      title:[title.textContent, title.colSpan, title.style.backgroundColor, title.style.fontWeight],
      code:[code.textContent, code.rowSpan, code.style.fontSize, code.style.textAlign, code.style.verticalAlign],
      displayed:table.rows[1].cells[1].textContent,
      explicitBreak:table.rows[1].cells[2].textContent,
      activeNodes:table.querySelectorAll('script,iframe,img,link,style').length,
    };
  `);
  assert.deepEqual(actual, {
    title:['领料 & 检验',3,'rgb(177, 220, 196)','700'], code:['0007',2,'14px','right','bottom'],
    displayed:'4.20', explicitBreak:'第一行\n第二行', activeNodes:0,
  });
  assert.deepEqual(markerRequests, []);
});

test('pasting external spreadsheet range across reserved associated rows leaves the printable layout intact', {
  skip:!executable, timeout:60000,
}, async t => {
  const layout = {
    columnWidths:[120,180], rowHeights:[30,30,30,30],
    detailRows:[{ row:1, lastRow:2, linkFieldId:'parts_link' }],
    cells:[{ row:0, column:0, text:'原单据' }, { row:1, column:0, text:'', detail:{ fieldId:'part' } },
      { row:3, column:0, text:'签字栏', style:{ bold:true } }],
  };
  const { paste, status, commit } = await openPrintEditor(t,
    "sample.tables[0].fields.push({ id:'parts_link', title:'配件', type:'recordLink', recordLinkSettings:{ tableId:'parts', multiple:true } });" +
    "sample.tables[0].printTemplates = [{ id:'sheet', title:'保留明细', orientation:'portrait', margins:{ top:15, right:15, bottom:15, left:15 }, fields:[], layout:" + JSON.stringify(layout) + " }];" +
    "sample.tables.push({ id:'parts', title:'配件', fields:[{ id:'part', title:'配件名称', type:'text' }], records:[], views:[{ id:'parts_grid', title:'表格', type:'grid' }] });" +
    "await reopen();");
  await paste(1, 0, { html:'<table><tr><td>尝试替换绑定</td></tr><tr height="50"><td>尝试覆盖预留行</td></tr></table>' });
  assert.match(await status(), /明细|预留|区域/);
  assert.deepEqual((await commit()).layout, layout);
});
