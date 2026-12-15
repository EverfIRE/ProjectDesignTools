import assert from 'node:assert/strict';
import test from 'node:test';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('the text template editor saves a rich body with variables and prints the clicked record and its related rows', {
  skip: !executable, timeout: 60000,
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
    const result = await send('Runtime.evaluate', {
      expression:`(async () => { const find = selector => document.querySelector(selector); ${code} })()`,
      awaitPromise:true, returnByValue:true,
    });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  }
  async function wait(expression) {
    for (let i = 0; i < 100; i++) {
      if (await run('return Boolean(' + expression + ');')) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail('Missing UI: ' + expression);
  }
  const find = selector => 'find(' + JSON.stringify(selector) + ')';
  async function click(selector) {
    await wait(find(selector));
    await run(find(selector) + '.click();');
  }
  const manager = '.sd-toolbar [data-action=custom-print]';
  const body = '[data-smart-rich-text-dialog] [data-rich-text-content]';
  const setTitle = name => run('find("[name=templateTitle]").value = ' + JSON.stringify(name) + ';');
  function setCaret(selector) {
    return run(`
      const range = document.createRange();
      range.selectNodeContents(${find(selector)});
      range.collapse(false);
      const selection = document.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    `);
  }
  const submit = () => run('find("[data-panel-form]").requestSubmit();');
  const cancel = '[data-panel-form] [data-action=panel-cancel]';
  const savedTemplate = () => run('return sample.tables[0].printTemplates.find(template => template.textLayout);');

  await send('Page.navigate', { url:host.url });
  await wait('window.ready');
  await run(`
    const table = sample.tables[0];
    table.fields.push({ id:'parts_link', title:'关联配件', type:'recordLink', recordLinkSettings:{ tableId:'parts', multiple:true } });
    table.records[1].values.parts_link = ['p2','p1'];
    table.printTemplates = [{ id:'legacy', title:'旧字段清单', fields:[{ fieldId:'title' }], orientation:'portrait',
      margins:{ top:15, right:15, bottom:15, left:15 } }];
    sample.tables.push({ id:'parts', title:'配件目录', fields:[
      { id:'part_name', title:'配件名称', type:'text' }, { id:'photo', title:'实物图片', type:'attachment' },
    ], records:[
      { id:'p1', values:{ part_name:'底板' } },
      { id:'p2', values:{ part_name:'后装件', photo:[{ name:'样例.png', url:'/assets/knowledge-overview.png' }] } },
    ], views:[{ id:'parts_grid', title:'表格', type:'grid' }] });
    await reopen();
  `);
  await click(manager);
  await click('[data-action=print-template-add-text]');
  assert.equal(await run('return find("[name=templateLayoutMode]").value;'), 'text');
  assert.deepEqual(await run('return [...find("[name=templatePaperSize]").options].map(option => option.value);'),
    ['A4', 'A3', 'A5', 'B4', 'B5']);
  assert.equal(await run('return find("[name=templateMarginPreset]").selectedOptions[0].textContent;'), '普通');
  assert.deepEqual(await run('return ["Top","Right","Bottom","Left"].map(edge => find("[name=templateMargin" + edge + "]").valueAsNumber);'),
    [25.4, 31.75, 25.4, 31.75]);
  await run(`
    const paper = find('[name=templatePaperSize]');
    paper.value = 'B5';
    paper.dispatchEvent(new Event('input', { bubbles:true }));
    const margins = find('[name=templateMarginPreset]');
    margins.value = 'wide';
    margins.dispatchEvent(new Event('change', { bubbles:true }));
  `);
  await setTitle('文字领料单');
  await click('[data-print-text-edit]');
  await wait(find(body));
  await run(`
    const content = ${find(body)};
    content.innerHTML = '<h1>领料通知</h1><p><strong>单号：</strong></p><p>经办：</p><p>日期：</p>'
      + '<table><tbody><tr><td>配件</td><td>图片</td></tr><tr><td><p><br></p></td><td><p><br></p></td></tr></tbody></table>';
    content.dispatchEvent(new Event('input', { bubbles:true }));
  `);
  await setCaret(body + ' > p:nth-of-type(1)');
  await click('[data-print-variable-kind=field][data-print-variable-field=title]');
  await setCaret(body + ' > p:nth-of-type(2)');
  await click('[data-print-variable-kind=currentUser]');
  await setCaret(body + ' > p:nth-of-type(3)');
  await click('[data-print-variable-kind=currentDate]');
  await setCaret(body + ' tr:last-child td:first-child p');
  await run(`
    const binding = find('select[data-print-text-binding]');
    binding.value = 'parts_link';
    binding.dispatchEvent(new Event('change', { bubbles:true }));
  `);
  assert.equal(await run('return find("[data-print-repeat-toggle=parts_link]").ariaExpanded;'), 'true');
  await click('[data-print-variable-kind=detailField][data-print-variable-field=part_name]');
  await setCaret(body + ' tr:last-child td:last-child p');
  await click('[data-print-variable-kind=detailField][data-print-variable-field=photo]');
  await click('[data-smart-rich-text-dialog] [data-rich-text-apply]');
  await wait('!find("[data-smart-rich-text-dialog][open]")');
  assert.deepEqual(await run('return sample.tables[0].printTemplates.map(template => template.id);'), ['legacy']);

  await click('[data-print-template-preview]');
  await wait('find("[data-print-draft-frame]")?.contentDocument?.querySelector("article h1")');
  assert.match(await run('return find("[data-print-draft-frame]").contentDocument.body.textContent;'), /领料通知[\s\S]*第一条[\s\S]*测试者/);
  assert.match(await run('return find("[data-print-draft-frame]").contentDocument.querySelector("style").textContent;'),
    /size:182mm 257mm; margin:25\.4mm 50\.8mm 25\.4mm 50\.8mm/);
  await submit();
  await wait('find("[data-action=print-template-edit]:not([data-print-template-id=legacy])")');
  await click(cancel);
  assert.equal(await run('return await editor.save();'), true);
  const saved = await savedTemplate();
  assert.equal(saved.textLayout.format, 'wenshu-print-text');
  assert.equal(saved.paperSize, 'B5');
  assert.deepEqual(saved.margins, { top:25.4, right:50.8, bottom:25.4, left:50.8 });
  assert.deepEqual(saved.fields, []);
  assert.equal(saved.layout, undefined);
  assert.match(JSON.stringify(saved.textLayout.nodes), /"printRepeatLink":"parts_link"/);
  assert.equal(await run('return sample.tables[0].printTemplates[0].title;'), '旧字段清单');

  await run('await reopen();');
  await click(manager);
  await click('[data-action=print-template-edit][data-print-template-id=' + saved.id + ']');
  assert.equal(await run('return find("[name=templatePaperSize]").value;'), 'B5');
  assert.equal(await run('return find("[name=templateMarginPreset]").selectedOptions[0].textContent;'), '宽');
  await click('[data-print-text-edit]');
  await wait(find(body));
  assert.match(await run('return ' + find(body) + '.textContent;'), /领料通知[\s\S]*任务/);
  await run(find(body) + '.append("未提交正文"); ' + find(body) + '.dispatchEvent(new Event("input", { bubbles:true }));');
  await click('[data-smart-rich-text-dialog] [data-rich-text-close]');
  await wait('!find("[data-smart-rich-text-dialog][open]")');
  await submit();
  await wait('find("[data-action=print-template-edit]:not([data-print-template-id=legacy])")');
  await click(cancel);
  assert.equal(await run('return await editor.save();'), true);
  assert.deepEqual(await savedTemplate(), saved);

  await run(`
    sample.tables[0].fields.push({ id:'print_text', title:'打印本行', type:'button', buttonSettings:{
      label:'打印本行', color:'blue', successMessage:'', action:{ type:'printRecord', templateId:${JSON.stringify(saved.id)} },
    } });
    await reopen();
  `);
  await click('[data-record-row=b] [data-action=run-smart-button][data-button-field-id=print_text]');
  const frame = 'find("[data-print-frame]")?.contentDocument';
  await wait(frame + '?.querySelector("article table")');
  const result = await run(`
    const page = ${frame};
    return { body:page.querySelector('article').textContent, bold:page.querySelector('strong')?.textContent,
      rows:[...page.querySelector('article table').rows].map(row => [...row.cells].map(cell => cell.textContent.trim())),
      image:page.querySelector('article table img')?.alt };
  `);
  assert.match(result.body, /单号：第二条[\s\S]*经办：测试者[\s\S]*日期：\d{4}-\d{2}-\d{2}/);
  assert.equal(result.bold, '单号：');
  assert.deepEqual(result.rows.map(row => row[0]), ['配件','后装件','底板']);
  assert.equal(result.image, '样例.png');
  assert.equal(result.body.includes('第一条'), false);
});
