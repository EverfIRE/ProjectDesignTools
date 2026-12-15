import assert from 'node:assert/strict';
import test from 'node:test';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('the print sheet expands linked fields inside the form and respects fixed or dynamic rows and continuous output', {
  skip:!executable, timeout:60000,
}, async t => {
  const host = await hostSmartDocument();
  let browser, connection;
  t.after(async () => { connection?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  connection = await connectCDP(browser.webSocketUrl);
  const { targetId } = await connection.send('Target.createTarget', { url:'about:blank' });
  const { sessionId } = await connection.send('Target.attachToTarget', { targetId, flatten:true });
  const send = (method, params = {}) => connection.send(method, params, sessionId);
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
    const error = await run(`return find('[data-panel-error]')?.textContent || '';`);
    assert.fail(`Missing UI: ${expression}${error ? ` (${error})` : ''}`);
  }
  const query = selector => `find(${JSON.stringify(selector)})`;
  const click = async selector => { await wait(query(selector)); await run(`${query(selector)}.click();`); };
  const set = (selector, value) => run(`
    const control = ${query(selector)};
    control.value = ${JSON.stringify(value)};
    control.dispatchEvent(new Event('input', { bubbles:true }));
    control.dispatchEvent(new Event('change', { bubbles:true }));
  `);
  const select = (row, column, extend = false) => run(`
    ${query(`[data-print-grid-cell="${row}:${column}"]`)}.dispatchEvent(new MouseEvent('click', { bubbles:true, shiftKey:${extend} }));
  `);
  const setChoice = (name, value) => run(`
    const radio = ${query(`input[name=${name}][value=${value}]`)};
    if (radio) radio.click();
    else {
      const control = ${query(`select[name=${name}]`)};
      control.value = ${JSON.stringify(value)};
      control.dispatchEvent(new Event('change', { bubbles:true }));
    }
  `);
  const choice = name => run(`return (${query(`input[name=${name}]:checked`)} ?? ${query(`select[name=${name}]`)})?.value;`);
  const manager = '.sd-toolbar [data-action=custom-print]';
  const cancel = '[data-panel-form] [data-action=panel-cancel]';
  const text = '[data-print-grid-text]';
  const frame = `find('[data-print-frame]')?.contentDocument`;
  const title = '配件领料单';
  const footer = '仓管员签字';
  const detailToggle = '[data-print-grid-detail-toggle=parts_link]';
  const detailCells = '[data-print-grid-detail-link=parts_link]';
  const rowCount = '[data-print-grid-detail-rows]';
  const center = '[name=templateHorizontalCenter]';
  const autoHeight = '[name=templateAutoRowHeight]';
  const mainPrintButton = '[data-record-row=b] [data-action=run-smart-button][data-button-field-id=print_btn]';
  const legacy = {
    id:'legacy', title:'字段清单', heading:'旧版打印标题', orientation:'landscape',
    margins:{ top:12, right:12, bottom:12, left:12 }, fields:[{ fieldId:'title', label:'旧任务名称' }],
    detail:{ linkFieldId:'parts_link', title:'旧版明细', fields:[{ fieldId:'part_name', label:'旧式配件名称' }] },
  };
  const save = async () => {
    await run(`find('[data-panel-form]').requestSubmit();`);
    await wait(`find('[data-action=print-template-edit]:not([data-print-template-id=legacy])')`);
    await click(cancel);
    assert.equal(await run('return await editor.save();'), true);
  };

  await send('Page.navigate', { url:host.url });
  await wait('window.ready');
  await run(`
    const table = sample.tables[0];
    table.fields = [table.fields[0], { id:'parts_link', title:'关联配件', type:'recordLink', recordLinkSettings:{ tableId:'parts', multiple:true } }];
    table.views = [{ id:'grid', title:'表格', type:'grid', options:{ titleFieldId:'title' } }];
    table.records[0].values = { title:'第一条', parts_link:['p3'] };
    table.records[1].values = { title:'第二条', parts_link:['p2','p1'] };
    table.printTemplates = [${JSON.stringify(legacy)}];
    sample.tables.push({ id:'parts', title:'配件目录', fields:[
      { id:'part_name', title:'配件名称', type:'text' },
      { id:'qty', title:'数量', type:'number' },
      { id:'need', title:'用量', type:'formula', formula:'=[@qty]*2' },
    ], records:[
      { id:'p1', values:{ part_name:'底板', qty:2 } },
      { id:'p2', values:{ part_name:'后装件', qty:3 } },
      { id:'p3', values:{ part_name:'其他单的附件', qty:10 } },
      { id:'p4', values:{ part_name:'未关联项', qty:99 } },
    ], views:[{ id:'parts_grid', title:'表格', type:'grid' }] });
    await reopen();
  `);
  await click(manager);
  await click('[data-action=print-template-add]');
  assert.equal(await choice('templateLayoutMode'), 'grid');
  await set('[name=templateTitle]', title);
  await select(0, 1);
  await set('[data-print-grid-size=column]', '130');
  await click('[data-print-grid-command=add-column]');
  await select(0, 0);
  await click('[data-print-grid-field=title]');
  for (const [column, label] of ['序号','配件','用量'].entries()) {
    await select(1, column);
    await set(text, label);
  }
  await click(detailToggle);
  await select(2, 0);
  await click(`[data-print-grid-detail-ordinal]${detailCells}`);
  await select(2, 1);
  await click(`[data-print-grid-detail-field=part_name]${detailCells}`);
  await select(2, 2);
  await click(`[data-print-grid-detail-field=need]${detailCells}`);
  await wait(`find('[data-print-grid-cell="2:2"]').textContent.includes('用量') && !find('[data-print-grid-detail-capacity]').hidden`);
  await set(rowCount, '3');
  await select(5, 0);
  await set(text, footer);
  await select(5, 2, true);
  await click('[data-print-grid-command=merge]');
  await click('[data-print-grid-command=bold]');
  await set('[data-print-grid-style=background]', '#b1dcc4');
  await setChoice('templateDetailMode', 'fixed');
  await select(2, 2);
  await set(rowCount, '4');
  await wait(`find('[data-print-grid-status]').textContent.includes('预留行')`);
  assert.equal(await run(`return ${query(rowCount)}.valueAsNumber;`), 3);
  assert.equal(await run(`return find('[data-print-grid-cell="5:0"]').textContent.trim();`), footer);
  await setChoice('templateRecordPagination', 'continuous');
  await click(center);
  assert.equal(await run(`return ${query(autoHeight)}?.checked;`), true);
  await click(autoHeight);
  await save();

  const saved = await run(`return sample.tables[0].printTemplates.find(template => template.title === ${JSON.stringify(title)});`);
  assert.equal(saved.recordPagination, 'continuous');
  assert.equal(saved.horizontalCenter, true);
  assert.equal(saved.layout.autoRowHeight, false);
  assert.equal(saved.layout.detailMode ?? 'fixed', 'fixed');
  assert.deepEqual(saved.layout.detailRows, [{ row:2, lastRow:4, linkFieldId:'parts_link' }]);
  assert.deepEqual(saved.layout.cells.filter(cell => cell.row === 2).map(cell => cell.detail), [
    { ordinal:true }, { fieldId:'part_name' }, { fieldId:'need' },
  ]);
  assert.deepEqual(await run('return sample.tables[0].printTemplates.find(template => template.id === "legacy");'), legacy);

  const edit = async () => {
    await click(manager);
    await click(`[data-action=print-template-edit][data-print-template-id="${saved.id}"]`);
  };
  await run(`
    sample.tables[0].fields.push({ id:'print_btn', title:'打印', type:'button', buttonSettings:{
      label:'打印此行', color:'blue', successMessage:'', action:{ type:'printRecord', templateId:${JSON.stringify(saved.id)} },
    } });
    await reopen();
  `);
  await edit();
  assert.equal(await choice('templateDetailMode'), 'fixed');
  assert.equal(await choice('templateRecordPagination'), 'continuous');
  assert.equal(await run(`return ${query(center)}.checked;`), true);
  assert.equal(await run(`return ${query(autoHeight)}.checked;`), false);
  await click(autoHeight);
  await select(2, 1);
  assert.equal(await run(`return ${query(rowCount)}.valueAsNumber;`), 3);
  assert.match(await run(`return find('[data-print-grid-cell="2:1"]').textContent.trim();`), /配件名称/);
  await click(cancel);

  async function printedRows() {
    await click(mainPrintButton);
    await wait(`${frame}?.querySelector('article table')`);
    return run(`
      const table = ${frame}.querySelector('article table');
      const footer = [...table.querySelectorAll('td')].find(cell => cell.textContent.trim() === ${JSON.stringify(footer)});
      const article = table.closest('article');
      const sheet = table.getBoundingClientRect(), frameBox = article.getBoundingClientRect();
      const paperStyle = ${frame}.defaultView.getComputedStyle(article);
      const leftGap = sheet.left - frameBox.left - Number.parseFloat(paperStyle.paddingLeft);
      const rightGap = frameBox.right - sheet.right - Number.parseFloat(paperStyle.paddingRight);
      return {
        rows:[...table.rows].map(row => [...row.cells].map(cell => cell.textContent.trim())),
        footer:[footer.colSpan, footer.style.fontWeight, footer.style.backgroundColor],
        centered:leftGap > 4 && Math.abs(leftGap - rightGap) < 4,
      };
    `);
  }
  const fixed = await printedRows();
  assert.deepEqual(fixed.rows, [
    ['第二条','',''], ['序号','配件','用量'], ['1','后装件','6'], ['2','底板','4'], ['','',''], [footer],
  ]);
  assert.deepEqual(fixed.footer, [3, '700', 'rgb(177, 220, 196)']);
  assert.equal(fixed.centered, true);
  await click(cancel);

  await edit();
  await setChoice('templateDetailMode', 'dynamic');
  await save();
  const dynamic = await printedRows();
  assert.deepEqual(dynamic.rows, [
    ['第二条','',''], ['序号','配件','用量'], ['1','后装件','6'], ['2','底板','4'], [footer],
  ]);
  assert.deepEqual(dynamic.footer, fixed.footer);
  await click(cancel);

  await click(manager);
  await click(`[data-action=print-template][data-print-template-id="${saved.id}"]`);
  await click('[data-print-record-list] input[value=a]');
  await click('[data-print-record-list] input[value=b]');
  await run(`find('[data-panel-form]').requestSubmit();`);
  await wait(`${frame}?.querySelectorAll('article').length === 2`);
  const actual = await run(`
    return [...${frame}.querySelectorAll('article')].map(article => [...article.querySelectorAll('table tr')]
      .map(row => [...row.cells].map(cell => cell.textContent.trim())));
  `);
  assert.deepEqual(actual[0].slice(2), [['1','其他单的附件','20'], [footer]]);
  assert.deepEqual(actual[1], dynamic.rows);

  const printable = await run(`return find('[data-print-frame]').srcdoc;`);
  const { targetId:printTarget } = await connection.send('Target.createTarget', { url:'about:blank' });
  try {
    const { sessionId:paper } = await connection.send('Target.attachToTarget', { targetId:printTarget, flatten:true });
    const { frameTree } = await connection.send('Page.getFrameTree', {}, paper);
    await connection.send('Page.setDocumentContent', { frameId:frameTree.frame.id, html:printable }, paper);
    const { data } = await connection.send('Page.printToPDF', { preferCSSPageSize:true }, paper);
    assert.match(Buffer.from(data, 'base64').toString('latin1'), /\/Type\s*\/Pages[\s\S]*?\/Count\s+1\b/);
  } finally {
    await connection.send('Target.closeTarget', { targetId:printTarget });
  }

  const durable = await run(`
    window.remotePrintDocument = structuredClone(sample);
    await reopen(true, { getSavedPersonInfoDocument:() => remotePrintDocument });
    return sample.tables[0].printTemplates;
  `);
  await edit();
  await setChoice('templateDetailMode', 'fixed');
  await run(`
    remotePrintDocument = structuredClone(remotePrintDocument);
    const alternate = structuredClone(remotePrintDocument.tables.find(table => table.id === 'parts'));
    alternate.id = 'superseding_parts';
    alternate.title = '新数据源';
    remotePrintDocument.tables.push(alternate);
    remotePrintDocument.tables[0].fields.find(field => field.id === 'parts_link').recordLinkSettings.tableId = alternate.id;
    find('[data-panel-form]').requestSubmit();
  `);
  await wait(`find('[data-panel-error]').textContent.includes('来源已改变')`);
  assert.deepEqual(await run('return editor.getDocument().tables[0].printTemplates;'), durable);
  assert.deepEqual(await run('return sample.tables[0].printTemplates;'), durable);

  await run('await reopen();');
  await edit();
  await setChoice('templateDetailMode', 'fixed');
  await select(3, 2);
  await click('[data-print-grid-command=add-column]');
  await select(3, 3);
  assert.equal(await run(`return find('[data-print-grid-text]').readOnly;`), true);
  await select(4, 3, true);
  await click('[data-print-grid-command=merge]');
  assert.equal(await run(`return find('[data-print-grid-text]').readOnly;`), false);
  await set(text, '按批次核对');
  await click('[data-print-grid-command=unmerge]');
  await wait(`find('[data-print-grid-status]').textContent.includes('预留行')`);
  assert.equal(await run(`return find('[data-print-grid-cell="3:3"]').rowSpan;`), 2);
  await save();

  await click(mainPrintButton);
  await wait(`${frame}?.querySelector('td[rowspan="2"]')`);
  assert.equal(await run(`return [...${frame}.querySelectorAll('td[rowspan="2"]')].map(td => td.textContent).join(',');`), '按批次核对');
});
