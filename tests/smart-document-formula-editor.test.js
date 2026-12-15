import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

async function setup(t) {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  async function evaluate(code) {
    const result = await cdp.send('Runtime.evaluate', {
      expression: `(async () => {${code}})()`, awaitPromise: true, returnByValue: true,
    }, sessionId);
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function waitFor(expression) {
    for (let i = 0; i < 100; i++) {
      if (await evaluate(`return Boolean(${expression})`)) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`Timed out waiting for ${expression}`);
  }
  await cdp.send('Page.navigate', { url: host.url }, sessionId);
  await waitFor('window.ready');
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push({ id: 'rate', title: '单价', type: 'number' }, { id: 'double', title: '原有公式', type: 'formula', formula: '={amount} * [rate]' });
    table.records[0].values.rate = 2.5;
    table.records[1].values.rate = 4;
    await reopen();
    window.fieldForm = () => document.querySelector('[data-panel-form]');
    window.formulaDialog = () => document.querySelector('dialog[data-formula-editor][open]');
    window.openFormula = () => fieldForm().querySelector('[data-formula-edit]').click();
    window.inFormula = selector => formulaDialog().querySelector(selector);
    window.clickFormula = selector => inFormula(selector).click();
    window.inputValue = (node, value) => { node.value = value; node.dispatchEvent(new Event('input', {bubbles:true})); };
  `);
  const send = (method, params) => cdp.send(method, params, sessionId);
  const screenshot = async name => {
    const directory = process.env.WENSHU_SMART_SCREENSHOT_DIR;
    if (!directory) return;
    await mkdir(directory, { recursive: true });
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(directory, `${name}.png`), Buffer.from(data, 'base64'));
  };
  return { evaluate, waitFor, send, screenshot };
}

test('advanced formula library follows the observed WPS groups and keeps compatible functions searchable', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate("document.querySelector('thead [data-action=field-edit][data-field-id=double]').click()");
  await waitFor('fieldForm()');
  await evaluate(`openFormula();`);
  assert.deepEqual(await evaluate(`
    return [...formulaDialog().querySelectorAll('[data-formula-group]')].slice(1).map(section => [
      section.querySelector('h4').textContent,
      [...section.querySelectorAll('[data-formula-item]:not([hidden])')].map(item => item.textContent.trim()).join(' '),
    ]);
  `), [
    ['日期函数', 'TODAY MONTH DATEDIF DAY HOUR MINUTE NOW SECOND WEEKDAY WEEKNUM WORKDAY YEAR DATE DAYS360 NETWORKDAYS NETWORKDAYS.PLUS EDATE EOMONTH DATEVALUE DAYS TIME TIMEVALUE WORKDAY.INTL YEARFRAC'],
    ['逻辑函数', 'OR IF AND NOT IFERROR IFS FALSE TRUE IFNA'],
    ['文本函数', 'MID CONCAT LEFT FIND LEN REPLACE RIGHT SEARCH SUBSTITUTE TRIM CHAR CONCATENATE T UPPER TEXT NUMBERSTRING MIDB FINDB SEARCHB VALUE LOWER REPT TEXTJOIN ASC CLEAN ENCODEURL EXACT FIXED FORMULATEXT NUMBERVALUE TEXTAFTER TEXTBEFORE UNICHAR UNICODE'],
    ['数值函数', 'MAXIFS MINIFS SUM SUMIFS ROUNDDOWN ROUND ROUNDUP INT MOD EVEN ODD EXP LOG POWER SQRT ABS CEILING FLOOR SIN SUMIF'],
    ['信息函数', 'ERROR.TYPE ISBLANK ISERROR ISNUMBER ISTEXT SHEET SHEETSNAME'],
    ['统计函数', 'AVERAGE AVERAGEIF AVERAGEIFS COUNT COUNTA COUNTBLANK COUNTIF COUNTIFS LARGE MAX MIN RANK SMALL'],
    ['查找与引用函数', 'FILTER SORT SORTBY UNIQUE XLOOKUP'],
  ]);
  await evaluate(`inputValue(inFormula('[data-formula-search]'), '统计函数')`);
  assert.deepEqual(await evaluate(`
    return [...formulaDialog().querySelectorAll('[data-formula-group]:not([hidden]) h4')].map(heading => heading.textContent);
  `), ['统计函数']);
  assert.equal(await evaluate(`return inFormula('[data-formula-item="function:AVG"]').hidden;`), true);
  assert.equal(await evaluate(`
    inputValue(inFormula('[data-formula-search]'), 'LOOKUP');
    return inFormula('[data-formula-item="function:LOOKUP"]').hidden;
  `), false);
  assert.equal(await evaluate(`
    inputValue(inFormula('[data-formula-search]'), 'INDEX');
    return inFormula('[data-formula-item="function:INDEX"]').hidden;
  `), false);
  await evaluate(`clickFormula('[data-formula-cancel]');`);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), '={amount} * [rate]');
});

test('advanced formulas show the enclosing function signature while typing and moving the caret', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor, send } = await setup(t);
  await evaluate("document.querySelector('thead [data-action=field-edit][data-field-id=double]').click()");
  await waitFor('fieldForm()');
  await evaluate(`
    openFormula();
    window.expression = inFormula('[data-formula-expression]');
    expression.select();
    window.callHint = () => {
      const hint = inFormula('[data-formula-call-hint]');
      return hint?.getClientRects().length ? hint.textContent : '';
    };
  `);
  await send('Input.insertText', { text: 'IFERROR( INDEX(' });
  assert.match(await evaluate('return callHint()'), /^INDEX\(/u);

  const formula = 'IFERROR(INDEX([列(SUM())], 2), "备用值\"\"COUNT(")';
  await evaluate(`inputValue(expression, ${JSON.stringify(formula)});`);
  await waitFor("callHint() === ''");
  await evaluate(`expression.setSelectionRange(expression.value.indexOf('2'), expression.value.indexOf('2'));`);
  await waitFor("callHint().startsWith('INDEX(')");
  await evaluate(`const end = expression.value.indexOf('COUNT(') + 'COUNT('.length; expression.setSelectionRange(end, end);`);
  await waitFor("callHint().startsWith('IFERROR(')");
  const searchTop = await evaluate(`return inFormula('[data-formula-search]').getBoundingClientRect().top`);
  await evaluate(`inFormula('[data-formula-search]').focus();`);
  assert.equal(await evaluate('return callHint()'), '');
  assert.equal(await evaluate(`return inFormula('[data-formula-search]').getBoundingClientRect().top`), searchTop);
  assert.equal(await evaluate('return expression.value'), formula);
});

test('advanced formulas filter the shared list while typing and insert with Ctrl+Enter', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor, send } = await setup(t);
  await evaluate("document.querySelector('thead [data-action=field-edit][data-field-id=double]').click()");
  await waitFor('fieldForm()');
  await evaluate(`
    openFormula();
    window.expression = inFormula('[data-formula-expression]');
    window.suggested = () => [...formulaDialog().querySelectorAll('[data-formula-item]')]
      .filter(node => !node.closest('[hidden]')).map(node => node.textContent.trim());
    expression.select();
  `);
  await send('Input.insertText', { text:'IF(ro' });
  assert.deepEqual(await evaluate('return suggested()'), ['ROUND', 'ROUNDDOWN', 'ROUNDUP']);
  assert.equal(await evaluate(`return inFormula('[data-formula-error]').textContent`), '');
  await evaluate(`
    for (const key of ['ArrowDown', 'Tab', 'Enter']) expression.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles:true, cancelable:true }));
  `);
  assert.equal(await evaluate('return expression.value'), 'IF(ro');
  await evaluate(`expression.dispatchEvent(new KeyboardEvent('keydown', { key:'Enter', ctrlKey:true, bubbles:true, cancelable:true }));`);
  assert.deepEqual(await evaluate(`return [expression.value, expression.selectionStart, document.activeElement === expression]`),
    ['IF(ROUNDDOWN()', 'IF(ROUNDDOWN('.length, true]);
  await evaluate(`
    inputValue(expression, 'IF(XX(3.4,0)>1,1,0)');
    expression.setSelectionRange(3,5);
  `);
  await send('Input.insertText', { text:'rou' });
  const option = await evaluate(`
    const bounds = inFormula('[data-formula-item="function:ROUND"]').getBoundingClientRect();
    return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
  `);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { ...option, type, button:'left', clickCount:1 });
  }
  assert.equal(await evaluate('return expression.value'), 'IF(ROUND(3.4,0)>1,1,0)');
  assert.equal(await evaluate('return document.activeElement === expression'), true);
  for (const value of ['IF(1,"+su', 'SUM([@数量+su']) {
    await evaluate(`expression.select();`);
    await send('Input.insertText', { text:value });
    assert.ok((await evaluate('return suggested()')).length > 4);
  }
  await evaluate('expression.select()');
  await send('Input.insertText', { text:'SU' });
  assert.deepEqual(await evaluate('return suggested()'), ['SUM', 'SUMIF', 'SUMIFS', 'SUBSTITUTE']);
  await evaluate('expression.select()');
  await send('Input.insertText', { text:'开始日期' });
  assert.deepEqual(await evaluate('return suggested()'), ['@开始日期']);
  await evaluate(`expression.dispatchEvent(new KeyboardEvent('keydown', { key:'Enter', ctrlKey:true, bubbles:true, cancelable:true }));`);
  assert.equal(await evaluate('return expression.value'), '[@开始日期]');
  await evaluate(`expression.dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', bubbles:true, cancelable:true }));`);
  assert.equal(await evaluate('return Boolean(formulaDialog())'), false);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), '={amount} * [rate]');
});

test('advanced formula reference controls apply to one occurrence and preserve the draft until saved', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor, send, screenshot } = await setup(t);
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
  await evaluate(`
    const table = sample.tables[0];
    table.fields.splice(-1, 0, { id: 'alternate', title: '数量', type: 'number' });
    table.records[0].values.alternate = 90;
    table.records[1].values.alternate = 100;
    table.fields.at(-1).formula = '={amount} + SUM([amount]) + [rate] + LEN("[@数量]") + SUM(stock![qty])';
    sample.tables.push({ id: 'stock', title: '备件 库存', fields: [{ id: 'qty', title: '剩余量', type: 'number' }],
      records: [{ id: 'part', values: { qty: 10 } }], views: [{ id: 'list', title: '表格', type: 'grid' }] });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
    window.formulaControlLayout = () => {
      const mirror = inFormula('[data-formula-mirror-text]');
      const textRects = [];
      const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
      for (let node; node = walker.nextNode();) {
        const range = document.createRange();
        range.selectNodeContents(node);
        textRects.push(...range.getClientRects());
      }
      const chips = [...mirror.querySelectorAll('[data-formula-reference-chip]:not([data-formula-reference-chip=table])')];
      const markers = [...formulaDialog().querySelectorAll('[data-formula-scope-button]')];
      const visible = markers.map((marker, index) => {
        const box = marker.getBoundingClientRect();
        const last = [...chips[index].getClientRects()].at(-1);
        return { box, last };
      }).filter(({ box }) => box.width);
      return {
        wrapped: chips.some(chip => chip.getClientRects().length > 1),
        anchors: visible.every(({ box, last }) => box.top >= last.bottom && box.top - last.bottom < 3 && Math.abs(box.right - last.right) < 5),
        clear: visible.every(({ box }) => textRects.every(text => box.right <= text.left || box.left >= text.right || box.top >= text.bottom || box.bottom <= text.top)),
        count: visible.length,
      };
    };
  `);
  await waitFor('fieldForm()');
  await evaluate('openFormula()');
  const draft = `[@数量（amount）] + SUM([@数量（amount）]) + [@单价] + LEN("[@数量]") + SUM('备件 库存'![剩余量])`;
  assert.equal(await evaluate(`return inFormula('[data-formula-equals]')?.textContent.trim()`), '=');
  assert.equal(await evaluate(`return inFormula('[data-formula-expression]').value`), draft);
  assert.equal(await evaluate(`return inFormula('[data-formula-table-toggle="stock"]').getAttribute('aria-expanded')`), 'false');
  assert.match(await evaluate(`return inFormula('[data-formula-table-toggle="stock"]').textContent`), /备件 库存/);
  await evaluate(`inputValue(inFormula('[data-formula-search]'), '剩余量')`);
  assert.equal(await evaluate(`return inFormula('[data-formula-table-toggle="stock"]').getAttribute('aria-expanded')`), 'true');
  await evaluate(`inputValue(inFormula('[data-formula-search]'), '数量')`);
  assert.deepEqual(await evaluate(`
    return [...formulaDialog().querySelectorAll('[data-formula-item^="field:"]:not([hidden])')].map(item => item.textContent.trim());
  `), ['@数量（amount）', '@数量（alternate）']);
  await evaluate(`inputValue(inFormula('[data-formula-search]'), '')`);
  assert.equal(await evaluate(`return inFormula('[data-formula-table-toggle="stock"]').getAttribute('aria-expanded')`), 'false');
  assert.equal(await evaluate(`return formulaDialog().querySelectorAll('[data-formula-scope-button]').length`), 3);
  await evaluate(`
    const textarea = inFormula('[data-formula-expression]');
    inputValue(textarea, '[@数量（amount）]+[@单价]+[@数量（alternate）]');
  `);
  assert.deepEqual(await evaluate('return formulaControlLayout()'), { wrapped: false, anchors: true, clear: true, count: 3 });
  await evaluate(`inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(draft)})`);
  const desktop = await evaluate('return formulaControlLayout()');
  assert.deepEqual(desktop, { wrapped: false, anchors: true, clear: true, count: 3 });
  await evaluate(`formulaDialog().querySelectorAll('[data-formula-scope-button]')[1].click()`);
  assert.deepEqual(await evaluate(`
    return [...formulaDialog().querySelectorAll('[data-formula-scope-choice]')].map(item =>
      [item.querySelector('span').textContent, item.getAttribute('aria-checked')]);
  `), [['引用本行记录的字段内容', 'true'], ['引用整列字段的内容', 'false']]);
  await screenshot('wenshu-formula-reference-desktop');
  await evaluate(`clickFormula('[data-formula-scope-choice="column"]')`);
  const changed = draft.replace('SUM([@数量（amount）])', 'SUM([数量（amount）])');
  assert.equal(await evaluate(`return inFormula('[data-formula-expression]').value`), changed);
  assert.equal(await evaluate(`document.execCommand('undo'); return inFormula('[data-formula-expression]').value`), draft);
  assert.equal(await evaluate(`document.execCommand('redo'); return inFormula('[data-formula-expression]').value`), changed);

  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 720, deviceScaleFactor: 1, mobile: false });
  await evaluate(`
    const textarea = inFormula('[data-formula-expression]');
    textarea.focus(); textarea.setSelectionRange(textarea.value.indexOf('SUM(') + 6, textarea.value.indexOf('SUM(') + 6);
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true }));
  `);
  assert.equal(await evaluate(`
    const b = inFormula('[data-formula-reference-menu]').getBoundingClientRect();
    return b.width > 0 && b.left >= 0 && b.right <= innerWidth;
  `), true);
  assert.deepEqual(await evaluate('return formulaControlLayout()'), { wrapped: true, anchors: true, clear: true, count: 3 });
  await screenshot('wenshu-formula-reference-narrow');
  await evaluate(`inFormula('[data-formula-scope-choice="column"]').dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true}));`);
  assert.equal(await evaluate(`return inFormula('[data-formula-reference-menu]').hidden && document.activeElement === inFormula('[data-formula-expression]')`), true);
  await evaluate(`clickFormula('[data-formula-cancel]')`);
  const original = '={amount} + SUM([amount]) + [rate] + LEN("[@数量]") + SUM(stock![qty])';
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), original);
  assert.equal(await evaluate('return persisted.length'), 0);

  await evaluate(`
    openFormula();
    const textarea = inFormula('[data-formula-expression]');
    textarea.select();
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', ${JSON.stringify('=' + changed)});
    textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  `);
  assert.equal(await evaluate(`return inFormula('[data-formula-expression]').value`), changed);
  await evaluate(`clickFormula('[data-formula-confirm]'); fieldForm().requestSubmit()`);
  await waitFor('!fieldForm()');
  const stored = '=[@amount] + SUM([#amount]) + [@rate] + LEN("[@数量]") + SUM(stock![qty])';
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate(`return persisted.at(-1).tables[0].fields.at(-1).formula`), stored);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['26.5', '31'], ['26.5', '31']]);
});

test('advanced formulas keep native IME composition and validate after the field name is committed', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor, send } = await setup(t);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=double]').click()`);
  await waitFor('fieldForm()');
  await evaluate(`
    openFormula();
    inFormula('[data-formula-expression]').select();
  `);
  await send('Input.imeSetComposition', { text: '[@数', selectionStart: 3, selectionEnd: 3 });
  assert.deepEqual(await evaluate(`
    const textarea = inFormula('[data-formula-expression]');
    return [textarea.value, textarea.getAttribute('aria-invalid'), textarea === document.activeElement];
  `), ['[@数', 'false', true]);
  await send('Input.insertText', { text: '[@数量]' });
  assert.deepEqual(await evaluate(`
    const textarea = inFormula('[data-formula-expression]');
    return [textarea.value, textarea.getAttribute('aria-invalid'), formulaDialog().querySelectorAll('[data-formula-scope-button]').length];
  `), ['[@数量]', 'false', 1]);
  await evaluate(`clickFormula('[data-formula-confirm]')`);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), '=[@amount]');
});

test('text extraction functions can be found, saved and reopened for an attachment field in Chrome', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.splice(-1, 0, { id: 'files', title: '电子图纸', type: 'attachment' });
    table.records[0].values.files = [{ name: 'A1001-001.png', url: 'https://example.test/file', size: 120, mime: 'image/png' }];
    table.records[1].values.files = [{ name: '无后缀', url: 'https://example.test/note' }];
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula();`);
  for (const name of ['TEXTBEFORE', 'TEXTAFTER']) {
    assert.deepEqual(await evaluate(`
      inputValue(inFormula('[data-formula-search]'), '${name}');
      const item = inFormula('[data-formula-item="function:${name}"]');
      return item?.hidden === false ? [item.textContent.trim(), item.closest('[data-formula-group]').querySelector('h4').textContent] : null;
    `), [name, '文本函数']);
    assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), /分隔符/);
  }
  const authored = '=IFERROR(TEXTBEFORE([@电子图纸],".") & " / " & TEXTAFTER([@电子图纸],".",-1),"")';
  const stored = '=IFERROR(TEXTBEFORE([@files],".") & " / " & TEXTAFTER([@files],".",-1),"")';
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate(`return persisted.at(-1).tables[0].fields.find(field => field.id === 'double').formula`), stored);
  await evaluate('await reopen(); showReader();');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['A1001-001 / png', ''], ['A1001-001 / png', '']]);
});

test('advanced editor explains the WPS age formula functions and reopens the evaluated text and number results', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    Date.now = () => Date.parse('2025-12-31T16:00:00.000Z');
    const table = sample.tables[0];
    table.fields.splice(-1, 0, { id: 'code', title: '身份证号', type: 'text' });
    table.records[0].values.code = '000000200103150000';
    table.records[1].values.code = '短码';
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula();`);
  for (const [name, help] of [['MID', /从 1 开始/], ['LEFT', /左侧/], ['RIGHT', /右侧/], ['VALUE', /转换为数值/], ['TODAY', /上海/]]) {
    await evaluate(`inputValue(inFormula('[data-formula-search]'), '${name}')`);
    assert.equal(await evaluate(`return inFormula('[data-formula-item="function:${name}"]')?.textContent.trim()`), name);
    assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), help);
  }
  const authored = '=IF(LEN([@身份证号])=18,VALUE(YEAR(TODAY())-MID([@身份证号],7,4)),"非18位身份证")';
  const stored = '=IF(LEN([@code])=18,VALUE(YEAR(TODAY())-MID([@code],7,4)),"非18位身份证")';
  await evaluate(`inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)}); clickFormula('[data-formula-confirm]')`);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['25', '非18位身份证'], ['25', '非18位身份证']]);
  assert.equal(await evaluate(`return persisted.at(-1).tables[0].records[0].values.double`), null);
});

test('advanced editor can save the WPS DATEDIF birthday formula and reopen its results', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    Date.now = () => Date.parse('2026-03-14T16:00:00.000Z');
    const table = sample.tables[0];
    table.fields.splice(-1, 0, { id: 'birth', title: '生日', type: 'date' });
    table.fields.splice(-1, 0, { id:'signedDays', title:'剩余天数', type:'formula', formula:'=DATEDIF([@start],DATE(2026,11,7),"D")' });
    table.records[0].values.birth = '2001-03-15';
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); inputValue(inFormula('[data-formula-search]'), 'DATEDIF');`);
  assert.equal(await evaluate(`return inFormula('[data-formula-item="function:DATEDIF"]')?.textContent.trim()`), 'DATEDIF');
  const authored = '=IFERROR(DATEDIF([@生日],TODAY(),"Y"),"")';
  const stored = '=IFERROR(DATEDIF([@birth],TODAY(),"Y"),"")';
  await evaluate(`inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)}); clickFormula('[data-formula-confirm]')`);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['25', ''], ['25', '']]);
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:nth-last-child(2) .sd-cell-value').textContent.trim()));
  `), [['1', '-1'], ['1', '-1']]);
  await evaluate("document.querySelector('thead [data-action=field-edit][data-field-id=double]').click()");
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); inputValue(inFormula('[data-formula-search]'), 'DATEDIF');`);
  assert.match(await evaluate("return inFormula('[data-formula-help] p')?.textContent"), /MD.*YD/);
  const remainder = '=DATEDIF(DATE(2024,1,31),DATE(2024,3,1),"MD") & "/" & DATEDIF(DATE(2020,2,29),DATE(2021,2,28),"YD")';
  await evaluate(`inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(remainder)}); clickFormula('[data-formula-confirm]')`);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), remainder);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root =>
      document.querySelector(root + ' [data-record-row=a] td:last-child .sd-cell-value').textContent.trim());
  `), ['-1/365', '-1/365']);
});

test('advanced editor finds the WPS workday function and preserves the date expression through save and reopen', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.splice(-1, 0, { id: 'day', title: '日期', type: 'date' });
    table.records[0].values.day = '2026-01-04';
    table.records[1].values.day = '2026-01-03';
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); inputValue(inFormula('[data-formula-search]'), 'networkdays.plus');`);
  assert.equal(await evaluate(`return inFormula('[data-formula-item="function:NETWORKDAYS.PLUS"]')?.textContent.trim()`), 'NETWORKDAYS.PLUS');
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), '=NETWORKDAYS.PLUS([@日期]-1,[@日期])');
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), '=NETWORKDAYS.PLUS([@day]-1,[@day])');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['1', '0'], ['1', '0']]);
});

test('workday calendar can cancel, save and reopen document-level settings on a narrow screen', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor, send, screenshot } = await setup(t);
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 720, deviceScaleFactor: 1, mobile: false });
  await evaluate(`
    Date.now = () => Date.parse('2026-11-24T02:00:00Z');
    const formula = '=NETWORKDAYS.PLUS([@start],[@start])';
    sample.tables[0].fields.at(-1).formula = formula;
    sample.tables[0].records[0].values.start = '2026-11-24';
    sample.tables[0].records[1].values.start = '2026-11-22';
    sample.tables.push({ id: 'secondTable', title: '第二张表', fields: [{ id: 'title', title: '任务', type: 'text' },
      { id: 'start', title: '开始日期', type: 'date' }, { id: 'check', title: '工作日', type: 'formula', formula }],
      records: [{ id: 'c', values: { title: '另一表的记录', start: '2026-11-24' } }],
      views: [{ id: 'grid', title: '表格', type: 'grid' }] });
    await reopen();
    window.openWorkdayFormula = () => {
      openFormula();
      inputValue(inFormula('[data-formula-search]'), 'networkdays.plus');
    };
    window.calendar = selector => document.querySelector('dialog[data-workday-calendar][open]')?.querySelector(selector);
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate('openWorkdayFormula()');
  assert.equal(await evaluate(`return inFormula('[data-workday-calendar-open]')?.textContent.trim()`), '自定义假期');
  await evaluate(`
    const textarea = inFormula('[data-formula-expression]');
    inputValue(textarea, textarea.value + ' + 7');
    window.expressionDraft = textarea.value;
    clickFormula('[data-workday-calendar-open]');
  `);
  assert.deepEqual(await evaluate(`
    return [calendar('[data-workday-statutory]').checked,
      ...[...calendar('[data-workday-weekdays]').querySelectorAll(':checked')].map(input => input.value)];
  `), [true, '6', '0']);
  await evaluate(`
    calendar('[data-workday-date-toggle]').click();
    calendar('[data-workday-date="2026-11-24"]').click();
    calendar('[data-workday-cancel]').click();
  `);
  assert.deepEqual(await evaluate(`
    return [inFormula('[data-formula-expression]').value === expressionDraft, persisted.length,
      Boolean(document.querySelector('dialog[data-workday-calendar][open]'))];
  `), [true, 0, false]);

  await evaluate(`
    const cell = document.querySelector('#app [data-cell-record="a"][data-cell-field="amount"]');
    inputValue(cell, '12');
    clickFormula('[data-workday-calendar-open]');
    calendar('[data-workday-statutory]').click();
    calendar('[data-workday-weekdays] input[value="5"]').click();
    calendar('[data-workday-date-toggle]').click();
    calendar('[data-workday-date="2026-11-24"]').click();
    calendar('[data-workday-date="2026-11-22"]').click();
  `);
  assert.equal(await evaluate(`
    const dialog = calendar('[data-workday-date-toggle]').closest('dialog');
    const bounds = dialog.getBoundingClientRect();
    return bounds.left >= 0 && bounds.right <= innerWidth && dialog.scrollWidth <= dialog.clientWidth;
  `), true);
  assert.deepEqual(await evaluate(`
    return [calendar('[data-workday-added="workdays"]').textContent, calendar('[data-workday-added="restDays"]').textContent]
      .map(text => text.trim());
  `), ['2026-11-22', '2026-11-24']);
  await screenshot('wenshu-workday-calendar-narrow');
  await evaluate(`
    calendar('[data-workday-date="2026-11-22"]').click();
    if (calendar('[data-workday-date="2026-11-22"]').getAttribute('aria-pressed') !== 'false') throw Error('日期未取消');
    calendar('[data-workday-date="2026-11-22"]').click();
    calendar('[data-workday-confirm]').click();
  `);
  await waitFor('!calendar("[data-workday-confirm]")');
  assert.equal(await evaluate(`return inFormula('[data-formula-expression]').value === expressionDraft`), true);
  assert.deepEqual(await evaluate('return persisted.at(-1).workdayCalendar'), {
    statutoryHolidays: false, weekendDays: [0, 5, 6], workdays: ['2026-11-22'], restDays: ['2026-11-24'],
  });
  assert.deepEqual(await evaluate(`
    return [persisted.length, persisted[0].tables[0].records[0].values.amount,
      persisted[0].tables[0].fields.at(-1).formula,
      document.querySelector('#app [data-cell-record="a"][data-cell-field="amount"]').value];
  `), [1, 2, '=NETWORKDAYS.PLUS([@start],[@start])', '12']);
  await evaluate(`clickFormula('[data-formula-cancel]'); fieldForm().querySelector('footer [data-action="panel-cancel"]').click();`);
  await waitFor('!fieldForm()');
  await evaluate(`await reopen(); showReader();`);
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['0', '1'], ['0', '1']]);
  await evaluate(`document.querySelector('button[data-select-table=secondTable]').click();`);
  await waitFor('document.querySelector("#app [data-record-row=c]")');
  assert.equal(await evaluate(`return document.querySelector('#app [data-record-row=c] td:last-child .sd-cell-value').textContent.trim()`), '0');
  await evaluate(`document.querySelector('button[data-select-table=t]').click();`);
  await waitFor('document.querySelector("#app [data-record-row=a]")');
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();`);
  await waitFor('fieldForm()');
  await evaluate(`openWorkdayFormula(); clickFormula('[data-workday-calendar-open]');`);
  assert.deepEqual(await evaluate(`
    return [calendar('[data-workday-statutory]').checked, calendar('[data-workday-added="workdays"]').textContent.trim(),
      calendar('[data-workday-added="restDays"]').textContent.trim()];
  `), [false, '2026-11-22', '2026-11-24']);
  await evaluate(`editor.setEditable(false)`);
  assert.equal(await evaluate(`
    return [calendar('[data-workday-confirm]').disabled, calendar('[data-workday-cancel]').disabled].join('/');
  `), 'true/false');
  await evaluate(`calendar('[data-workday-cancel]').click(); clickFormula('[data-formula-cancel]'); await reopen(false);`);
  assert.deepEqual(await evaluate(`
    return [Boolean(document.querySelector('thead [data-action=field-edit]')), persisted.length];
  `), [false, 1]);
});

test('a rejected workday calendar save preserves the last saved rules until the draft is retried', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    sample.tables[0].fields.at(-1).formula = '=NETWORKDAYS.PLUS([@start],[@start])';
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-search]'), 'networkdays.plus');
    clickFormula('[data-workday-calendar-open]');
    window.calendar = selector => document.querySelector('dialog[data-workday-calendar][open]')?.querySelector(selector);
    window.fail = true;
    calendar('[data-workday-weekdays] input[value="5"]').click();
    calendar('[data-workday-confirm]').click();
  `);
  await waitFor('calendar("[data-workday-error]")?.textContent === "服务器版本冲突"');
  assert.deepEqual(await evaluate(`
    return [persisted.length, calendar('[data-workday-weekdays] input[value="5"]').checked,
      Boolean(editor.getDocument().workdayCalendar), calendar('[data-workday-confirm]').disabled];
  `), [0, true, false, false]);
  await evaluate(`window.fail = false; calendar('[data-workday-confirm]').click();`);
  await waitFor('!calendar("[data-workday-confirm]")');
  assert.deepEqual(await evaluate('return persisted.at(-1).workdayCalendar.weekendDays'), [0, 5, 6]);
});

test('advanced editor stores a month-boundary formula and displays the dates after reopening', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    sample.tables[0].records[0].values.start = '2026-06-30';
    sample.tables[0].records[1].values.start = '2026-07-01';
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula();`);
  for (const name of ['EDATE', 'EOMONTH', 'CEILING']) {
    assert.equal(await evaluate(`
      inputValue(inFormula('[data-formula-search]'), '${name}');
      return inFormula('[data-formula-item="function:${name}"]')?.textContent.trim();
    `), name);
  }
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'),
      '=IF(CEILING(MONTH([@开始日期])/3,1)=2,EDATE([@开始日期],6),EOMONTH([@开始日期],0))');
    clickFormula('[data-formula-confirm]');
    inputValue(fieldForm().elements.formulaResultKind, 'date');
    inputValue(fieldForm().elements.formulaDatePattern, 'YYYY-MM-DD');
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['2026-12-30', '2026-07-31'], ['2026-12-30', '2026-07-31']]);
});

test('a new month-offset formula reveals its date format after confirmation and preserves an explicit display choice', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`document.querySelector('[data-action=field-add]').click()`);
  await waitFor('fieldForm()');
  await evaluate(`
    fieldForm().querySelector('[data-field-type-toggle]').click();
    fieldForm().querySelector('[data-choose-type=formula]').click();
    fieldForm().elements.title.value = '下月到期';
    window.formulaFormatVisible = () => fieldForm().elements.formulaResultKind.getClientRects().length > 0;
  `);
  assert.equal(await evaluate('return formulaFormatVisible()'), false);
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), '=EDATE([@开始日期],1)');
    clickFormula('[data-formula-cancel]');
  `);
  assert.equal(await evaluate('return formulaFormatVisible()'), false);
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), '=EDATE([@开始日期],1)');
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return formulaFormatVisible()'), true);
  assert.equal(await evaluate('return fieldForm().elements.formulaResultKind.value'), 'date');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate("return sample.tables[0].fields.find(field => field.title === '下月到期').formulaResultFormat.kind"), 'date');
  await evaluate(`
    await reopen();
    const id = sample.tables[0].fields.find(field => field.title === '下月到期').id;
    document.querySelector('thead [data-action=field-edit][data-field-id=' + id + ']').click();
  `);
  await waitFor('fieldForm()');
  assert.equal(await evaluate('return formulaFormatVisible()'), true);
  await evaluate(`
    inputValue(fieldForm().elements.formulaDatePattern, 'MM-DD');
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate("return sample.tables[0].fields.find(field => field.title === '下月到期').formulaResultFormat"),
    { kind: 'date', pattern: 'MM-DD' });
});

test('advanced editor finds SWITCH, FIND and CONCATENATE and saves the WPS category expression', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.records[0].values.title = '电脑/笔记本';
    table.records[1].values.title = '';
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula();`);
  for (const name of ['SWITCH', 'FIND', 'CONCATENATE']) {
    assert.equal(await evaluate(`
      inputValue(inFormula('[data-formula-search]'), ${JSON.stringify(name)});
      return inFormula('[data-formula-item="function:${name}"]')?.textContent.trim();
    `), name);
  }
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), '=SWITCH([@title],,"待分类",CONCATENATE("类别 ",LEFT([@title],FIND("/",[@title])-1)))');
    clickFormula('[data-formula-confirm]');
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['类别 电脑', '待分类'], ['类别 电脑', '待分类']]);
});

test('advanced editor saves the WPS parent-level formula with an empty SUBSTITUTE replacement', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.splice(-1, 0, { id:'parent', title:'父记录', type:'parentRecord' });
    table.records[0].values.title = '1级';
    table.records[1].values.title = '2级';
    table.records[1].parentId = 'a';
    table.records.push({ id:'c', parentId:'b', values:{ title:'子事项' } });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  const authored = '=IF(ISBLANK([@父记录]),1&"级",1--SUBSTITUTE([@父记录],"级",)&"级")';
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), authored.replaceAll('父记录', 'parent'));
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b', 'c'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['1级', '2级', '3级'], ['1级', '2级', '3级']]);
});

test('advanced editor keeps the WPS DBNum1 tree-level formula through save and reopen', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields[0].title = '树编号';
    table.records[0].values.title = '1.';
    table.records[1].values.title = '1.1.2.';
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  const authored = '=TEXT(LEN([@树编号])-LEN(SUBSTITUTE([@树编号],".",)),"[dbnum1]")&"级"';
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), authored.replaceAll('树编号', 'title'));
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['一级', '三级'], ['一级', '三级']]);
});

test('advanced editor saves a workday calculation using another table’s holiday dates', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.splice(-1, 0, { id: 'orderStart', title: '起始日期', type: 'date' });
    table.records[0].values.orderStart = '2026-01-02';
    sample.tables.push({ id: 'calendar', title: '假期表', fields: [{ id: 'day', title: '日期', type: 'date' }],
      records: [{id: 'holiday', values: {day: '2026-01-05'}}], views: [{id: 'grid', title: '表格', type: 'grid'}] });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); inputValue(inFormula('[data-formula-search]'), 'WORKDAY.INTL');`);
  assert.equal(await evaluate(`return inFormula('[data-formula-item="function:WORKDAY.INTL"]')?.textContent.trim()`), 'WORKDAY.INTL');
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), '=IF(ISBLANK([@起始日期]),"",TEXT(WORKDAY.INTL([@起始日期],1,,假期表![日期]),"YYYY-MM-DD"))');
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), '=IF(ISBLANK([@orderStart]),"",TEXT(WORKDAY.INTL([@orderStart],1,,calendar![day]),"YYYY-MM-DD"))');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => document.querySelector(root +
      ' [data-record-row=a] td:last-child .sd-cell-value').textContent.trim());
  `), ['2026-01-06', '2026-01-06']);
});

test('advanced editor saves NOW with a date-time format and recalculates after a cell edit', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    Date.now = () => Date.parse('2026-01-01T01:02:03.000Z');
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); inputValue(inFormula('[data-formula-search]'), 'NOW');`);
  assert.equal(await evaluate(`return inFormula('[data-formula-item="function:NOW"]')?.textContent.trim()`), 'NOW');
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), '=NOW()');
    clickFormula('[data-formula-confirm]');
    inputValue(fieldForm().elements.formulaResultKind, 'date');
    inputValue(fieldForm().elements.formulaDatePattern, 'YYYY/MM/DD HH:mm:ss');
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  const rendered = `return ['#app', '#reader'].map(root => document.querySelector(root +
    ' [data-record-row=a] td:last-child .sd-cell-value').textContent.trim());`;
  assert.deepEqual(await evaluate(rendered), ['2026/01/01 09:02:03', '2026/01/01 09:02:03']);
  await evaluate(`
    Date.now = () => Date.parse('2026-01-01T02:03:04.000Z');
    inputValue(document.querySelector('#app [data-cell-record=a][data-cell-field=title]'), '已更新');
  `);
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal((await evaluate(rendered))[0], '2026/01/01 10:03:04');
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(rendered), ['2026/01/01 10:03:04', '2026/01/01 10:03:04']);
  assert.equal(await evaluate(`return persisted.at(-1).tables[0].records[0].values.double`), null);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();`);
  await waitFor('fieldForm()');
  assert.equal(await evaluate('return fieldForm().elements.formulaDatePattern.value'), 'YYYY/MM/DD HH:mm:ss');
});

test('imported clock, currency and hyphenated date settings survive the editor and update in the reader', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await setup(t);
  const clock = (16 * 3600 + 5 * 60 + 7) / 86400;
  const snapshot = {
    format:'wenshu-wps-dbsheet-snapshot', version:1, name:'结果格式',
    schema:{ sheets:[{ id:7, name:'计划', sheet_type:'xlEtDataBaseSheet', primary_field_id:'T', records_count:1,
      fields:[
        { id:'T', name:'任务', type:'MultiLineText' }, { id:'H', name:'小时', type:'Number' },
        { id:'A', name:'单价', type:'Number' },
        { id:'F', name:'开始时间', type:'Formula', data:{ formula:'=TIME([@小时],5,7)', number_format:'[$-409]h:mm:ss AM/PM;@' } },
        { id:'C', name:'总额', type:'Formula', data:{ formula:'=[@单价]*2', number_format:'£#,##0.000_ ' } },
        { id:'D', name:'完整时间', type:'Formula', data:{ formula:'=46352+[@开始时间]', number_format:'yyyy-mm-dd hh:mm:ss' } },
      ], views:[{ id:'grid', name:'表格', type:'Grid', records_count:1 }],
    }] },
    recordsBySheet:{ 7:[{ id:'r1', fields:JSON.stringify({ T:'例行检查', H:16, A:617.284, F:clock, C:1234.568, D:46352 + clock }) }] },
  };
  await evaluate(`
    const { parseStandaloneResourceFile } = await import('/resource-import.js');
    window.sample = parseStandaloneResourceFile('wps.snapshot.json', ${JSON.stringify(JSON.stringify(snapshot))}).smartTable;
    window.openResult = id => document.querySelector('#app thead [data-action=field-edit][data-field-id='+id+']').click();
    window.resultCells = scope => [...document.querySelectorAll(scope+' [data-record-row=r1] .sd-cell-value')].slice(-3).map(cell=>cell.textContent.trim());
    await reopen(); showReader();
  `);
  const original = ['4:05:07 PM', '£1,234.568', '2026-11-26 16:05:07'];
  assert.deepEqual(await evaluate(`return ['#app','#reader'].map(resultCells)`), [original, original]);
  for (const [id, controls, expected] of [
    ['F', ['formulaResultKind','formulaTimePattern'], ['time','h:mm:ss AM/PM']],
    ['C', ['formulaResultKind','formulaCurrencyCode','formulaCurrencyPrecision'], ['currency','GBP','3:1']],
    ['D', ['formulaResultKind','formulaDatePattern'], ['date','YYYY-MM-DD HH:mm:ss']],
  ]) {
    await evaluate(`openResult('${id}')`);
    await waitFor('fieldForm()');
    assert.deepEqual(await evaluate(`return ${JSON.stringify(controls)}.map(name=>fieldForm().elements[name].value)`), expected);
    await evaluate(`fieldForm().requestSubmit()`);
    await waitFor('!fieldForm()');
  }
  await evaluate(`
    inputValue(document.querySelector('#app [data-cell-record=r1][data-cell-field=H]'), '4');
    inputValue(document.querySelector('#app [data-cell-record=r1][data-cell-field=A]'), '700.125');
  `);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`await reopen(); showReader()`);
  const revised = ['4:05:07 AM', '£1,400.250', '2026-11-26 04:05:07'];
  assert.deepEqual(await evaluate(`return ['#app','#reader'].map(resultCells)`), [revised, revised]);
  assert.deepEqual(await evaluate(`return ['F','C','D'].map(id=>sample.tables[0].records[0].values[id])`), [null,null,null]);
});

test('a new formula creates one blank field when entering the editor or confirming field settings', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    window.formulaColumn = name => editor.getDocument().tables[0].fields.find(field => field.title === name);
    window.formulaCount = () => editor.getDocument().tables[0].fields.length;
    window.originalCount = formulaCount();
    window.openBlankFormulaDraft = () => {
      fieldForm().querySelector('[data-field-type-toggle]').click();
      fieldForm().querySelector('[data-choose-type=formula]').click();
    };
    document.querySelector('[data-action=field-add]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openBlankFormulaDraft(); inputValue(fieldForm().elements.title, '公式创建核验');`);
  assert.equal(await evaluate('return formulaCount() === originalCount'), true);
  await evaluate('openFormula()');
  await waitFor('formulaDialog()');
  assert.equal(await evaluate("return formulaColumn('公式创建核验')?.formula"), '');
  await evaluate(`clickFormula('[data-formula-cancel]'); fieldForm().querySelector('footer [data-action=panel-cancel]').click();`);
  assert.equal(await evaluate("return formulaColumn('公式创建核验')?.formula"), '');
  await evaluate("document.querySelector('[data-action=undo]').click()");
  assert.equal(await evaluate('return formulaCount() === originalCount'), true);

  await evaluate("document.querySelector('[data-action=field-add]').click()");
  await waitFor('fieldForm()');
  await evaluate('openBlankFormulaDraft(); fieldForm().requestSubmit()');
  await waitFor('formulaDialog()');
  assert.equal(await evaluate("return formulaColumn('公式')?.formula"), '');
  await evaluate(`clickFormula('[data-formula-confirm]')`);
  await waitFor('!formulaDialog() && fieldForm()');
  await evaluate(`fieldForm().querySelector('footer [data-action=panel-cancel]').click();`);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.equal(await evaluate("return formulaColumn('公式')?.formula"), '');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => document.querySelector(root + ' [data-record-row=a] td:last-child').textContent.trim());
  `), ['', '']);
});

test('simple formula drafts transfer to the searchable advanced editor and save stable ID expressions', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`document.querySelector('[data-action=field-add]').click()`);
  await waitFor('fieldForm()');
  await evaluate(`
    fieldForm().querySelector('[data-field-type-toggle]').click();
    fieldForm().querySelector('[data-choose-type=formula]').click();
    fieldForm().elements.title.value = '应收金额';
  `);
  assert.equal(await evaluate("return fieldForm().querySelector('[data-formula-edit]')?.textContent.trim()"), '编辑公式');
  await evaluate('openFormula()');
  await evaluate(`clickFormula('[data-formula-switch]')`);
  assert.deepEqual(await evaluate(`return [formulaDialog().dataset.formulaMode, inFormula('[data-formula-heading]').textContent]`), ['simple', '简易运算']);
  assert.deepEqual(await evaluate(`
    return [...inFormula('[data-formula-operator]').options].map(option => [option.value, option.textContent]);
  `), [['', '选择运算符'], ['+', '+ 加'], ['-', '− 减'], ['*', '× 乘'], ['/', '÷ 除']]);
  const labels = await evaluate(`return [...inFormula('[data-formula-left]').options].map(option => option.textContent)`);
  assert.ok(labels.includes('数量') && labels.includes('单价'));
  assert.ok(labels.includes('开始日期'));
  await evaluate(`
    inputValue(inFormula('[data-formula-left]'), 'amount');
    inputValue(inFormula('[data-formula-right]'), 'rate');
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate(`return inFormula('[data-formula-operator]').value`), '');
  assert.equal(await evaluate(`return inFormula('[data-formula-error]').textContent`), '请选择运算符号');
  await evaluate(`
    inputValue(inFormula('[data-formula-operator]'), '*');
    clickFormula('[data-formula-switch]');
  `);
  assert.deepEqual(await evaluate(`return [formulaDialog().dataset.formulaMode, inFormula('[data-formula-heading]').textContent, inFormula('[data-formula-expression]').value]`), ['advanced', '高级函数运算', '[@数量] * [@单价]']);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), '');

  await evaluate(`inputValue(inFormula('[data-formula-search]'), 'round')`);
  assert.deepEqual(await evaluate(`
    return [...formulaDialog().querySelectorAll('[data-formula-item]')].filter(button => button.offsetWidth).map(button => button.textContent.trim());
  `), ['ROUNDDOWN', 'ROUND', 'ROUNDUP']);
  assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), /四舍五入.*ROUND/s);
  await evaluate(`
    const editor = inFormula('[data-formula-expression]');
    inputValue(editor, ''); editor.setSelectionRange(0, 0);
    inFormula('[data-formula-search]').dispatchEvent(new KeyboardEvent('keydown', { key:'Enter', ctrlKey:true, cancelable:true, bubbles:true }));
  `);
  assert.deepEqual(await evaluate(`const editor = inFormula('[data-formula-expression]'); return [editor.value, editor.selectionStart]`), ['ROUND()', 6]);
  await evaluate(`
    inputValue(inFormula('[data-formula-search]'), '数量');
    clickFormula('[data-formula-item="field:amount"]');
  `);
  assert.equal(await evaluate(`return inFormula('[data-formula-expression]').value`), 'ROUND([@数量])');

  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), 'NOT_SUPPORTED([amount])');
    clickFormula('[data-formula-confirm]');
  `);
  assert.match(await evaluate(`return inFormula('[data-formula-error]').textContent`), /不支持的公式函数 NOT_SUPPORTED/);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), '');
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), 'ROUND([amount] * [rate], 1)');
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return formulaDialog() === null'), true);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), 'ROUND([amount] * [rate], 1)');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate("return persisted.at(-1).tables[0].fields.find(field => field.title === '应收金额').formula"), 'ROUND([amount] * [rate], 1)');
});

test('existing expressions survive mode switches and cancel without rewriting the persisted formula', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=double]').click()`);
  await waitFor('fieldForm()');
  await evaluate('openFormula()');
  await evaluate(`clickFormula('[data-formula-switch]')`);
  assert.deepEqual(await evaluate(`return [formulaDialog().dataset.formulaMode, inFormula('[data-formula-left]').value, inFormula('[data-formula-right]').value]`), ['simple', 'amount', 'rate']);
  await evaluate(`clickFormula('[data-formula-switch]')`);
  assert.equal(await evaluate(`return inFormula('[data-formula-expression]').value`), '[@数量] * [@单价]');
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), 'CONCAT([title], "：", [missing])');
    clickFormula('[data-formula-switch]');
  `);
  assert.equal(await evaluate('return formulaDialog().dataset.formulaMode'), 'advanced');
  assert.match(await evaluate(`return inFormula('[data-formula-error]').textContent`), /四则运算/);
  await evaluate(`clickFormula('[data-formula-confirm]')`);
  assert.match(await evaluate(`return inFormula('[data-formula-error]').textContent`), /missing/);
  await evaluate(`
    inFormula('[data-formula-expression]').dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true}));
  `);
  assert.deepEqual(await evaluate(`return [formulaDialog() === null, fieldForm().elements.formula.value, document.activeElement.hasAttribute('data-formula-edit')]`), [true, '={amount} * [rate]', true]);
  await evaluate(`
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true}));
  `);
  assert.equal(await evaluate('return fieldForm() === null'), true, 'cancelled formula drafts do not make the outer field panel dirty');
  assert.equal(await evaluate(`return sample.tables[0].fields.find(field => field.id === 'double').formula`), '={amount} * [rate]');

  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=double]').click()`);
  await waitFor('fieldForm()');
  await evaluate('openFormula(); editor.setEditable(false)');
  assert.deepEqual(await evaluate(`return [inFormula('[data-formula-confirm]').disabled, inFormula('[data-formula-cancel]').disabled]`), [true, false]);
  await evaluate(`clickFormula('[data-formula-cancel]')`);
  assert.equal(await evaluate('return formulaDialog() === null && fieldForm().elements.formula.value === "={amount} * [rate]"'), true);
});

test('confirming an existing formula commits it independently of the outer field settings', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=double]').click()`);
  await waitFor('fieldForm()');
  await evaluate(`
    window.confirmedFormulaCell = root =>
      document.querySelector(root + ' [data-record-row=a] td:last-child .sd-cell-value').textContent.trim();
    inputValue(fieldForm().elements.title, '未提交的名称');
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), 'DATE(2026,11,30)');
    clickFormula('[data-formula-confirm]');
  `);
  await waitFor('!formulaDialog() && fieldForm()');
  assert.equal(await evaluate("return confirmedFormulaCell('#app')"), '2026-11-30');
  await evaluate(`
    inputValue(fieldForm().elements.formulaDatePattern, 'YYYY/MM/DD');
    fieldForm().querySelector('footer [data-action=panel-cancel]').click();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    const field = sample.tables[0].fields.find(({id}) => id === 'double');
    return [field.title, field.formula.replace(/^=/, ''), field.formulaResultFormat];
  `), ['原有公式', 'DATE(2026,11,30)', { kind: 'date', pattern: 'YYYY-MM-DD' }]);
  assert.deepEqual(await evaluate("return ['#app', '#reader'].map(confirmedFormulaCell)"), ['2026-11-30', '2026-11-30']);

  await evaluate(`document.querySelector('#app [data-action=field-edit][data-field-id=double]').click()`);
  await waitFor('fieldForm()');
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), '');
    clickFormula('[data-formula-confirm]');
  `);
  await waitFor('!formulaDialog() && fieldForm()');
  assert.deepEqual(await evaluate(`
    const field = editor.getDocument().tables[0].fields.find(item => item.id === 'double');
    return [field.type, field.formula, field.formulaResultFormat ?? null];
  `), ['formula', '', null]);
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))`);
  assert.deepEqual(await evaluate("return [confirmedFormulaCell('#app'), fieldForm() === null]"), ['2026-11-30', true]);
});

test('formula modes remember the confirmed editor and guard changes to an existing expression', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    window.openExistingFormula = () => document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
    window.switchFormulaMode = () => clickFormula('[data-formula-switch]');
    window.confirmFormulaMode = () => clickFormula('[data-formula-confirm]');
    window.cancelOuterFormula = () => fieldForm().querySelector('footer [data-action="panel-cancel"]').click();
    window.simpleValues = () => ['left', 'operator', 'right'].map(part => inFormula('[data-formula-' + part + ']').value);
    openExistingFormula();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); switchFormulaMode();`);
  assert.deepEqual(await evaluate('return simpleValues()'), ['amount', '*', 'rate']);
  await evaluate(`
    inputValue(inFormula('[data-formula-operator]'), '-');
    switchFormulaMode();
  `);
  assert.equal(await evaluate('return formulaDialog().dataset.formulaMode'), 'simple');
  assert.match(await evaluate(`return inFormula('[data-formula-error]').textContent`), /先确定或取消/);
  await evaluate(`confirmFormulaMode(); cancelOuterFormula(); openExistingFormula();`);
  await waitFor('fieldForm()');
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), '[@数量] + [@单价]');
    switchFormulaMode();
  `);
  assert.equal(await evaluate('return formulaDialog().dataset.formulaMode'), 'advanced');
  assert.match(await evaluate(`return inFormula('[data-formula-error]').textContent`), /先确定或取消/);
  await evaluate(`confirmFormulaMode(); cancelOuterFormula();`);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`await reopen(); openExistingFormula();`);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); switchFormulaMode();`);
  assert.deepEqual(await evaluate('return simpleValues()'), ['', '', '']);
  await evaluate(`switchFormulaMode();`);
  assert.equal(await evaluate(`return inFormula('[data-formula-expression]').value`), '[@数量] + [@单价]');
  await evaluate(`
    switchFormulaMode();
    inputValue(inFormula('[data-formula-left]'), 'amount');
    inputValue(inFormula('[data-formula-operator]'), '+');
    inputValue(inFormula('[data-formula-right]'), 'rate');
    confirmFormulaMode();
    cancelOuterFormula();
  `);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`await reopen(); openExistingFormula();`);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); switchFormulaMode();`);
  assert.deepEqual(await evaluate('return simpleValues()'), ['amount', '+', 'rate']);
  await evaluate(`switchFormulaMode(); confirmFormulaMode(); cancelOuterFormula();`);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`await reopen(); openExistingFormula();`);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); switchFormulaMode();`);
  assert.deepEqual(await evaluate('return simpleValues()'), ['amount', '+', 'rate']);
});

test('a personal formula template rebinds same-name fields and preserves the saved result format', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    sample.tables[0].fields.push({
      id: 'date_only', title: '计划日', type: 'formula', formula: 'DATE(YEAR([@start]),MONTH([@start]),DAY([@start]))',
      formulaEditorMode: 'advanced', formulaResultFormat: { kind: 'date', pattern: 'YYYY/MM/DD' },
    });
    sample.tables.push({
      id: 'next', title: '新表', fields: [
        { id: 'task', type: 'text', title: '事项' },
        { id: 'start', type: 'date', title: '无关日期' },
        { id: 'new_date', type: 'date', title: '开始日期' },
      ],
      records: [{ id: 'n1', values: {task:'测试',start:'2026-01-01',new_date:'2026-12-02'} }],
      views: [{ id: 'grid', title: '表格', type: 'grid' }],
    });
    await reopen(true, { fieldTemplateStorageKey: 'fixture-formula-template' });
    document.querySelector('[data-action=field-edit][data-field-id=date_only]').click();
  `);
  await waitFor('fieldForm()');
  assert.equal(await evaluate("return fieldForm().querySelector('[data-field-template-save]')?.textContent"), '存为模板');
  await evaluate(`fieldForm().querySelector('[data-field-template-save]').click();`);
  await waitFor('!fieldForm()');
  await evaluate(`document.querySelector('[data-select-table=next][data-select-view=grid]').click()`);
  await waitFor("document.querySelector('[data-record-row=n1]')");
  await evaluate(`document.querySelector('[data-action=field-add]').click()`);
  await waitFor('fieldForm()');
  await evaluate(`
    window.useFormulaTemplate = () => {
      document.querySelector('[data-field-center-toggle]').click();
      document.querySelector('[data-field-center-category="我的模板"]').click();
      document.querySelector('[data-field-template-use]').click();
    };
    useFormulaTemplate();
  `);
  assert.deepEqual(await evaluate(`
    return [
      [...document.querySelectorAll('thead th[data-field-id]')].some(header => header.textContent.includes('计划日')),
      fieldForm().elements.formula.value,
      formulaDialog()?.dataset.formulaMode,
      formulaDialog()?.querySelector('[data-formula-expression]')?.value,
    ];
  `), [true, '', 'advanced', 'DATE(YEAR([@开始日期]),MONTH([@开始日期]),DAY([@开始日期]))']);
  await evaluate(`
    clickFormula('[data-formula-cancel]');
    fieldForm().querySelector('[data-action=panel-cancel]').click();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate(`
    const {title, type, formula, formulaResultFormat} = sample.tables.at(-1).fields.at(-1);
    return [title, type, formula, formulaResultFormat ?? null];
  `), ['计划日', 'formula', '', null]);

  await evaluate(`document.querySelector('[data-action=field-add]').click()`);
  await waitFor('fieldForm()');
  await evaluate(`useFormulaTemplate(); clickFormula('[data-formula-confirm]');`);
  assert.deepEqual(await evaluate(`
    const {title, formula, formulaDatePattern} = fieldForm().elements;
    return [title.value, formula.value, formulaDatePattern.value];
  `), ['计划日2', 'DATE(YEAR([@new_date]),MONTH([@new_date]),DAY([@new_date]))', 'YYYY/MM/DD']);
  await evaluate(`fieldForm().querySelector('[data-action=panel-cancel]').click()`);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate("return document.querySelector('[data-record-row=n1] td:last-child .sd-cell-value').textContent.trim()"), '2026/12/02');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate("return sample.tables.at(-1).fields.at(-1).formulaEditorMode"), 'advanced');
});

test('a personal formula template preserves default precision for an unchanged legacy expression', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    sample.tables[0].fields.push({ id: 'unrounded', title: '原始精度', type: 'formula', formula: '1/3' });
    await reopen(true, { fieldTemplateStorageKey: 'fixture-formula-template' });
    document.querySelector('[data-action=field-edit][data-field-id=unrounded]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`fieldForm().querySelector('[data-field-template-save]').click()`);
  await waitFor('!fieldForm()');
  await evaluate(`document.querySelector('[data-action=field-add]').click()`);
  await waitFor('fieldForm()');
  await evaluate(`
    document.querySelector('[data-field-center-toggle]').click();
    document.querySelector('[data-field-center-category="我的模板"]').click();
    document.querySelector('[data-field-template-use]').click();
    clickFormula('[data-formula-confirm]');
  `);
  await waitFor('!formulaDialog()');
  await evaluate(`fieldForm().querySelector('[data-action=panel-cancel]').click()`);
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate(`
    const columns = sample.tables[0].fields.filter(field => field.title.startsWith('原始精度'));
    return columns.map(field => [field.title, field.formula, field.formulaResultFormat ?? null]);
  `), [['原始精度', '1/3', null], ['原始精度2', '1/3', null]]);
});

test('advanced editor inserts cross-table fields and resolves WPS-style named row and column references', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    sample.tables.push({ id: 'stock', title: '备件 库存', fields: [{ id: 'qty', title: '库存量', type: 'number' }],
      records: [{ id: 'stock_1', values: { qty: 12 } }], views: [{ id: 'grid', title: '表格', type: 'grid', options: {} }] });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`
    openFormula();
    clickFormula('[data-formula-table-toggle="stock"]');
    const textarea = inFormula('[data-formula-expression]');
    inputValue(textarea, 'SUM()'); textarea.setSelectionRange(4, 4);
    clickFormula('[data-formula-item="table:stock:qty"]');
  `);
  assert.equal(await evaluate(`return inFormula('[data-formula-expression]').value`), "SUM('备件 库存'![库存量])");
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), "SUM('备件 库存'![库存量]) + SUM([数量]) + [@单价]");
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), '=SUM(stock![qty]) + SUM([#amount]) + [@rate]');
  assert.match(await evaluate(`return fieldForm().querySelector('[data-formula-preview]').textContent`), /'备件 库存'!\[库存量\].*\[数量\].*\[@单价\]/);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate(`
    const { projectSmartTable } = await import('/core/smart-document-query.js');
    const doc = persisted.at(-1);
    return projectSmartTable(doc).records[0].values.double ===
      12 + doc.tables[0].records.reduce((sum, record) => sum + record.values.amount, 0) + 2.5;
  `), true);
});

test('advanced editor explains TEXT and saves the WPS date and time formula as stable references', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'start').title = '日期2';
    table.fields.push({ id: 'clock', title: '时间', type: 'time' });
    table.records[0].values.clock = '14:03:07';
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-search]'), 'TEXT');
  `);
  assert.equal(await evaluate(`return inFormula('[data-formula-item="function:TEXT"]').textContent.trim()`), 'TEXT');
  assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), /日期.*时间.*YYYY-MM-DD.*hh:mm:ss.*aaaa.*星期/s);
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), 'TEXT([@日期2],"0.00")');
    clickFormula('[data-formula-confirm]');
  `);
  assert.match(await evaluate(`return inFormula('[data-formula-error]').textContent`), /TEXT.*格式/);
  const tutorial = '=CONCAT(TEXT([@日期2],"YYYY-mm-DD")," ",TEXT([@时间],"hh:mm:ss"))';
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(tutorial)});
    clickFormula('[data-formula-confirm]');
  `);
  const stored = '=CONCAT(TEXT([@start],"YYYY-mm-DD")," ",TEXT([@clock],"hh:mm:ss"))';
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate(`return persisted.at(-1).tables[0].fields.find(field => field.id === 'double').formula`), stored);
  assert.match(await evaluate(`return document.querySelector('[data-record-row=a]').textContent`), /2026-11-06 14:03:07/);
});

test('advanced editor saves elapsed TEXT for date fields separated by more than one day', {
  skip: !executable, timeout:60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.splice(-1, 0, { id:'started', title:'开始时间', type:'date' },
      { id:'ended', title:'结束时间', type:'date' });
    Object.assign(table.records[0].values, { started:'2026-11-25T06:00:00', ended:'2026-11-26T09:05:07' });
    Object.assign(table.records[1].values, { started:'2026-11-26T09:00:00', ended:'2026-11-25T06:00:00' });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  const authored = '=TEXT([@结束时间]-[@开始时间],"[h]:mm:ss")';
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), '=TEXT([@ended]-[@started],"[h]:mm:ss")');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader();');
  const read = `return ['#app', '#reader'].map(root => ['a','b'].map(id =>
    document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));`;
  assert.deepEqual(await evaluate(read), [['27:05:07','-27:00:00'], ['27:05:07','-27:00:00']]);
  await evaluate(`
    sample.tables[0].records[0].values.ended = '2026-11-27T06:01:00';
    await reopen(); showReader();
  `);
  assert.deepEqual(await evaluate(read), [['48:01:00','-27:00:00'], ['48:01:00','-27:00:00']]);
});

test('elapsed clock-time formula displays after save and reopen for the editor and reader', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push({ id: 'tripStart', title: '开始时间', type: 'time' }, { id: 'tripEnd', title: '结束时间', type: 'time' });
    Object.assign(table.records[0].values, { tripStart: '06:50:00', tripEnd: '11:10:00' });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  const authored = '=TEXT([@结束时间]-[@开始时间],"HH:MM")';
  const stored = '=TEXT([@tripEnd]-[@tripStart],"HH:MM")';
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader();');
  assert.equal(await evaluate(`return persisted.at(-1).tables[0].fields.find(field => field.id === 'double').formula`), stored);
  for (const root of ['#app', '#reader']) {
    assert.match(await evaluate(`return document.querySelector('${root} [data-record-row=a]').textContent`), /04:20/u);
  }
});

test('advanced editor saves and reopens the WPS day-age TEXT formula', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    Date.now = () => Date.parse('2026-07-07T12:00:00.000Z');
    const table = sample.tables[0];
    table.fields.splice(-1, 0, { id:'created', title:'创建时间', type:'createdAt' });
    table.records[0].createdAt = '2026-07-06T00:00:00.000Z';
    table.records[1].createdAt = '2026-07-07T00:00:00.000Z';
    await reopen();
    window.openDayAgeField = () => document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
    openDayAgeField();
  `);
  await waitFor('fieldForm()');
  const authored = '=TEXT(NOW()-[@创建时间],"0.0天")';
  const stored = '=TEXT(NOW()-[@created],"0.0天")';
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate(`return formulaDialog()?.querySelector('[data-formula-error]').textContent ?? null`), null);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  const rendered = `return ['#app','#reader'].map(root => ['a','b'].map(id =>
    document.querySelector(root+' [data-record-row='+id+'] td:last-child .sd-cell-value').textContent.trim()));`;
  assert.deepEqual(await evaluate(rendered), [['1.5天','0.5天'],['1.5天','0.5天']]);
  await evaluate(`
    Date.now = () => Date.parse('2026-07-08T00:00:00.000Z');
    await reopen(); readerCleanup(); showReader(); openDayAgeField();
  `);
  assert.deepEqual(await evaluate(rendered), [['2.0天','1.0天'],['2.0天','1.0天']]);
  await waitFor('fieldForm()');
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate(`
    openFormula(); inputValue(inFormula('[data-formula-search]'), 'TEXT');
    clickFormula('[data-formula-item="function:TEXT"]');
  `);
  assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), /0\.0天.*1\.5天/u);
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), '=TEXT(NOW()-[@创建时间],"0.00")');
    clickFormula('[data-formula-confirm]');
  `);
  assert.match(await evaluate(`return inFormula('[data-formula-error]').textContent`), /TEXT.*格式/u);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
});

test('advanced editor saves and reopens the WPS profit text in editor and reader', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    const price = table.fields.find(field => field.id === 'amount');
    const cost = table.fields.find(field => field.id === 'rate');
    Object.assign(price, {title:'售价', type:'currency'});
    Object.assign(cost, {title:'成本', type:'currency'});
    Object.assign(table.records[0].values, {amount:79.8, rate:50});
    Object.assign(table.records[1].values, {amount:40.5, rate:70});
    table.records.push({id:'flat', values:{title:'丙', amount:50, rate:50}});
    await reopen();
    window.openProfitField = () => document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
    openProfitField();
  `);
  await waitFor('fieldForm()');
  const mask = '盈利0.00元;亏本0.00元;持平';
  const authored = `=TEXT([@售价]-[@成本],"${mask}")`;
  const stored = `=TEXT([@amount]-[@rate],"${mask}")`;
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate(`return formulaDialog()?.querySelector('[data-formula-error]').textContent ?? null`), null);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader(); openProfitField()');
  const expected = ['盈利29.80元', '亏本29.50元', '持平'];
  assert.deepEqual(await evaluate(`return ['#app','#reader'].map(root => ['a','b','flat'].map(id =>
    document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));`), [expected, expected]);
  await waitFor('fieldForm()');
  await evaluate('openFormula()');
  assert.equal(await evaluate(`return inFormula('[data-formula-expression]').value`), authored.slice(1));
  await evaluate(`inputValue(inFormula('[data-formula-search]'), 'TEXT')`);
  assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), /盈利0\.00元;亏本0\.00元;持平/u);
});

test('advanced editor saves two-decimal percentage labels and recalculates them for the reader', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'amount').title = '环比';
    table.records[0].values.amount = 0.4419;
    table.records[1].values.amount = -0.2347;
    table.records.push({ id: 'flat', values: { title: '持平', amount: 0 } });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  const authored = '=IFNA(IFS([@环比]>0,"📈 "&TEXT([@环比],"0.00%"),[@环比]<0,"📉 "&TEXT([@环比],"0.00%"),[@环比]=0,"➖ "&TEXT([@环比],"0.00%")),"-")';
  const stored = authored.replaceAll('[@环比]', '[@amount]');
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate(`return formulaDialog()?.querySelector('[data-formula-error]').textContent ?? null`), null);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader();');
  const rendered = `return ['#app', '#reader'].map(root => ['a', 'b', 'flat'].map(id =>
    document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));`;
  const labels = ['📈 44.19%', '📉 -23.47%', '➖ 0.00%'];
  assert.deepEqual(await evaluate(rendered), [labels, labels]);
  await evaluate(`inputValue(document.querySelector('#app [data-cell-record=b][data-cell-field=amount]'), '0.015');`);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); readerCleanup(); showReader();');
  const recalculated = ['📈 44.19%', '📈 1.50%', '➖ 0.00%'];
  assert.deepEqual(await evaluate(rendered), [recalculated, recalculated]);
  assert.equal(await evaluate(`return persisted.at(-1).tables[0].records.find(record => record.id === 'b').values.amount`), 0.015);
});

test('the editor saves an integer percentage TEXT comparison and refreshes it in the reader', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'amount').title = '齐套比例';
    table.records[0].values.amount = 0.756;
    table.records[1].values.amount = 1;
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  const authored = '=IF(TEXT([@齐套比例],"0%")="100%","齐套",TEXT([@齐套比例],"0%"))';
  const stored = authored.replaceAll('[@齐套比例]', '[@amount]');
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-search]'), 'TEXT');
  `);
  assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), /0%.*76%/s);
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader();');
  const rendered = `return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
    document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));`;
  assert.deepEqual(await evaluate(rendered), [['76%', '齐套'], ['76%', '齐套']]);
  await evaluate(`inputValue(document.querySelector('#app [data-cell-record=b][data-cell-field=amount]'), '0.125');`);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); readerCleanup(); showReader();');
  assert.deepEqual(await evaluate(rendered), [['76%', '13%'], ['76%', '13%']]);
  assert.equal(await evaluate(`return persisted.at(-1).tables[0].records.find(record => record.id === 'b').values.amount`), 0.125);
});

test('advanced editor shows IFS and calendar functions and saves DATE under the existing date display selector', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'start').title = '开工时间';
    table.records[0].values.start = '2025-09-25T08:30:00';
    table.records[1].values.amount = 1;
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula();`);
  for (const [name, text] of [['IFS', /第一个.*TRUE/], ['DATE', /日期序列号/], ['YEAR', /年份/], ['MONTH', /月份/], ['DAY', /日号/]]) {
    await evaluate(`inputValue(inFormula('[data-formula-search]'), '${name}')`);
    assert.equal(await evaluate(`return inFormula('[data-formula-item="function:${name}"]')?.textContent.trim()`), name);
    assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), text);
  }
  const authored = '=IFS([@数量]>150%,DATE(YEAR([@开工时间]),MONTH([@开工时间]),DAY([@开工时间])),TRUE,DATE(2025,9,24))';
  const stored = '=IFS([@amount]>150%,DATE(YEAR([@start]),MONTH([@start]),DAY([@start])),TRUE,DATE(2025,9,24))';
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
    inputValue(fieldForm().elements.formulaResultKind, 'date');
    inputValue(fieldForm().elements.formulaDatePattern, 'YYYY-MM-DD');
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader();');
  const result = await evaluate(`return persisted.at(-1).tables[0].fields.find(field => field.id === 'double')`);
  assert.equal(result.formula, stored);
  assert.deepEqual(result.formulaResultFormat, { kind: 'date', pattern: 'YYYY-MM-DD' });
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['2025-09-25', '2025-09-24'], ['2025-09-25', '2025-09-24']]);
});

test('advanced editor saves the WPS IFS grade formula and recalculates blank and zero scores', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'amount').title = '分数';
    table.records[0].values.amount = 0;
    table.records[1].values.amount = null;
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  const authored = '=IFS([@分数]="","",[@分数]>=90,"A",[@分数]>=80,"B",[@分数]>=70,"C",[@分数]>=60,"D",1,"E")';
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate(`return persisted.at(-1).tables[0].fields.find(field => field.id === 'double').formula`),
    authored.replaceAll('[@分数]', '[@amount]'));
  await evaluate('await reopen(); showReader()');
  const grades = `
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `;
  assert.deepEqual(await evaluate(grades), [['E', ''], ['E', '']]);
  await evaluate(`inputValue(document.querySelector('#app [data-cell-record=b][data-cell-field=amount]'), '82')`);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); readerCleanup(); showReader()');
  assert.deepEqual(await evaluate(grades), [['E', 'B'], ['E', 'B']]);
});

test('advanced editor saves IFERROR and IFNA with cross-field errors and preserves the grid result on reopen', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.splice(-1, 0,
      { id: 'matched', title: '匹配结果', type: 'formula', formula: 'IFS([@rate]>0,"正常")' },
      { id: 'ratio', title: '比例', type: 'formula', formula: '10/[@rate]' },
      { id: 'root', title: '根号', type: 'formula', formula: 'SQRT([@rate]-1)' },
      { id: 'invalidType', title: '类型错误', type: 'formula', formula: '1+[@title]' },
      { id: 'literal', title: '文字', type: 'formula', formula: '="#N/A"' });
    table.records[0].values.rate = 0;
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); inputValue(inFormula('[data-formula-search]'), 'IFERROR');`);
  assert.equal(await evaluate(`return inFormula('[data-formula-item="function:IFERROR"]')?.textContent.trim()`), 'IFERROR');
  assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), /计算错误.*备用值/);
  const authored = '=CONCAT(IFNA([@匹配结果],"无匹配")," / ",IFERROR([@比例],"等待分母"))';
  const expected = '=CONCAT(IFNA([@matched],"无匹配")," / ",IFERROR([@ratio],"等待分母"))';
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]'); fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate(`return persisted.at(-1).tables[0].fields.find(field => field.id === 'double').formula`), expected);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['无匹配 / 等待分母', '正常 / 2.5'], ['无匹配 / 等待分母', '正常 / 2.5']]);
  await evaluate(`
    window.errorTokens = scope => [...document.querySelectorAll(scope + ' [data-smart-issue]')].map(node => node.textContent.trim());
  `);
  const tokens = ['#N/A', '#DIV/0!', '#NUM!', '#VALUE!'];
  assert.deepEqual(await evaluate(`return ['#app', '#reader'].map(root => errorTokens(root + ' [data-record-row=a]'))`), [tokens, tokens]);
  assert.match(await evaluate(`return document.querySelector('#reader [data-record-row=a] [data-smart-issue]:nth-of-type(1)').closest('td').title`), /IFS/);
  await evaluate(`
    for (const root of ['#app', '#reader']) {
      document.querySelector(root + ' [data-record-row=a] [data-action=record-detail]').click();
    }
  `);
  assert.deepEqual(await evaluate(`
    return ['.sd-detail-fields', '.sd-reader-detail-content'].map(scope => errorTokens(scope).slice(1));
  `), [tokens, tokens]);
  await evaluate(`
    document.querySelector('[data-reader-detail-close]').click();
    const view = document.querySelector('[data-reader-view]');
    view.value = 'gallery';
    view.dispatchEvent(new Event('change', { bubbles: true }));
  `);
  assert.deepEqual(await evaluate(`return errorTokens('#reader [data-card-record=a]').slice(1)`), tokens);
  assert.equal(await evaluate(`return sample.tables[0].records[0].values.ratio`), null);
});

test('advanced editor saves MAXIFS against named payment columns and reopens the formatted latest payment date', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.title = '合同台账';
    table.fields.find(field => field.id === 'title').title = '合同-编号';
    table.fields.find(field => field.id === 'double').title = '最近回款日期';
    table.records[0].values.title = 'HT-001';
    table.records[1].values.title = 'HT-002';
    sample.tables.push({
      id: 'payments', title: '项目回款', fields: [
        { id: 'contract', title: '合同-编号', type: 'text' },
        { id: 'paidAt', title: '回款日期', type: 'date' },
      ], records: [
        { id: 'early', values: { contract: 'HT-001', paidAt: '2026-11-06' } },
        { id: 'unrelated', values: { contract: 'HT-003', paidAt: '2026-11-10' } },
        { id: 'latest', values: { contract: 'HT-001', paidAt: '2026-11-08' } },
      ], views: [{ id: 'grid', title: '表格', type: 'grid' }],
    });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); inputValue(inFormula('[data-formula-search]'), 'MAXIFS');`);
  assert.equal(await evaluate(`return inFormula('[data-formula-item="function:MAXIFS"]')?.textContent.trim()`), 'MAXIFS');
  const authored = '=IF(MAXIFS(项目回款![回款日期],项目回款![合同-编号],[@合同-编号])=0,"",MAXIFS(项目回款![回款日期],项目回款![合同-编号],[@合同-编号]))';
  const stored = '=IF(MAXIFS(payments![paidAt],payments![contract],[@title])=0,"",MAXIFS(payments![paidAt],payments![contract],[@title]))';
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate(`return fieldForm().elements.formula.value`), stored);
  await evaluate(`
    inputValue(fieldForm().elements.formulaResultKind, 'date');
    inputValue(fieldForm().elements.formulaDatePattern, 'YYYY-MM-DD');
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  const result = await evaluate(`return persisted.at(-1).tables[0].fields.find(field => field.id === 'double')`);
  assert.equal(result.formula, stored);
  assert.deepEqual(result.formulaResultFormat, { kind: 'date', pattern: 'YYYY-MM-DD' });
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id => {
      const cell = document.querySelector(root + ' [data-record-row=' + id + '] td:last-child');
      return [cell.querySelector('.sd-cell-value').textContent.trim(), cell.querySelectorAll('[data-smart-issue]').length];
    }));
  `), [[['2026-11-08', 0], ['', 0]], [['2026-11-08', 0], ['', 0]]]);
});

test('advanced editor saves SUMIFS against named columns and reopens the running payment total', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.title = '项目回款';
    for (const [id, title] of [['title', '合同-编号'], ['rate', '项目回款-项次'], ['amount', '回款金额'], ['double', '累计回款']]) {
      table.fields.find(field => field.id === id).title = title;
    }
    table.records[0].values.title = table.records[1].values.title = 'HT-001';
    table.records[0].values.rate = 1;
    table.records[1].values.rate = 3;
    table.records.push({ id: 'unrelated', values: { title: 'HT-003', rate: 2, amount: 100 } });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); inputValue(inFormula('[data-formula-search]'), 'SUMIFS');`);
  assert.equal(await evaluate(`return inFormula('[data-formula-item="function:SUMIFS"]')?.textContent.trim()`), 'SUMIFS');
  const authored = '=SUMIFS([回款金额],[合同-编号],[@合同-编号],[项目回款-项次],"<=" & [@项目回款-项次])';
  const stored = '=SUMIFS([#amount],[#title],[@title],[#rate],"<=" & [@rate])';
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate(`return fieldForm().elements.formula.value`), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate(`return persisted.at(-1).tables[0].fields.find(field => field.id === 'double').formula`), stored);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b', 'unrelated'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['2', '7', '100'], ['2', '7', '100']]);
});

test('advanced editor lists SUMIF and text functions and reopens a normalized condition formula', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    sample.tables[0].records[0].values.title = 'GD01';
    sample.tables[0].records[1].values.title = ' GD01 /';
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula();`);
  for (const name of ['SUMIF', 'SEARCH', 'SUBSTITUTE', 'TRIM']) {
    assert.equal(await evaluate(`
      inputValue(inFormula('[data-formula-search]'), '${name}');
      return inFormula('[data-formula-item="function:${name}"]')?.textContent.trim();
    `), name);
  }
  const condition = 'TRIM(SUBSTITUTE([@任务],"/",""))';
  const authored = `=IF(SEARCH("gd??",${condition})=1,SUMIF([任务],${condition},[数量]),0)`;
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  const stored = await evaluate('return fieldForm().elements.formula.value');
  assert.equal(stored, '=IF(SEARCH("gd??",TRIM(SUBSTITUTE([@title],"/","")))=1,SUMIF([#title],TRIM(SUBSTITUTE([@title],"/","")),[#amount]),0)');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate(`return persisted.at(-1).tables[0].fields.find(field => field.id === 'double').formula`), stored);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['2', '2'], ['2', '2']]);
});

test('imported WPS same-table conditional sums preserve whole-column and current-row scopes in Chrome', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  const sumif = 'SUMIF([合同编号],[@合同编号],[金额])';
  const sumifs = 'SUMIFS([金额],[合同编号],[@合同编号],[项次],"<="&[@项次])';
  const snapshot = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '回款快照',
    schema: { sheets: [{
      id: 7, name: '回款', sheet_type: 'xlEtDataBaseSheet', primary_field_id: 'contract', records_count: 3,
      fields: [
        { id:'contract', name:'合同编号', type:'MultiLineText' },
        { id:'amount', name:'金额', type:'Number' },
        { id:'item', name:'项次', type:'Number' },
        { id:'sumif', name:'合同合计', type:'Formula', data:{ formula:'='+sumif, value_type:'Fvt_number' } },
        { id:'sumifs', name:'累计回款', type:'Formula', data:{ formula:'='+sumifs, value_type:'Fvt_number' } },
      ],
      views: [{ id:'grid', name:'表格', type:'Grid', records_count:3 }],
    }] },
    recordsBySheet: { 7: [
      { id:'r1', fields:JSON.stringify({ contract:'HT-001', amount:2, item:1, sumif:7, sumifs:2 }) },
      { id:'r2', fields:JSON.stringify({ contract:'HT-001', amount:5, item:3, sumif:7, sumifs:7 }) },
      { id:'r3', fields:JSON.stringify({ contract:'HT-003', amount:100, item:2, sumif:100, sumifs:100 }) },
    ] },
  };
  await evaluate(`
    const { parseStandaloneResourceFile } = await import('/resource-import.js');
    window.sample = parseStandaloneResourceFile('wps.snapshot.json', ${JSON.stringify(JSON.stringify(snapshot))}).smartTable;
    window.editImportedField = id => document.querySelector('#app thead [data-action=field-edit][data-field-id='+id+']').click();
    window.importedTotals = root => ['r1', 'r2', 'r3'].map(id => [...document.querySelectorAll(
      root+' [data-record-row='+id+'] .sd-cell-value')].map(cell => cell.textContent.trim()).slice(-2));
    window.importedFormula = () => [inFormula('[data-formula-expression]').value,
      [...formulaDialog().querySelectorAll('[data-formula-scope-button]')].map(button => button.dataset.formulaScopeButton)];
    window.closeImportedFormula = () => { clickFormula('[data-formula-cancel]'); fieldForm().querySelector('[data-action=panel-cancel]').click(); };
    await reopen(); showReader();
  `);
  const initialTotals = [['7', '2'], ['7', '7'], ['100', '100']];
  assert.deepEqual(await evaluate(`return ['#app', '#reader'].map(importedTotals)`), [initialTotals, initialTotals]);
  const cases = [
    ['sumif', sumif, ['column', 'row', 'column']],
    ['sumifs', sumifs, ['column', 'column', 'row', 'column', 'row']],
  ];
  for (const [id, expression, scopes] of cases) {
    await evaluate(`editImportedField('${id}')`);
    await waitFor('fieldForm()');
    await evaluate('openFormula()');
    assert.deepEqual(await evaluate('return importedFormula()'), [expression, scopes]);
    await evaluate('closeImportedFormula()');
  }

  await evaluate(`editImportedField('amount')`);
  await waitFor('fieldForm()');
  await evaluate(`inputValue(fieldForm().elements.title, '实际回款'); fieldForm().requestSubmit();`);
  await waitFor('!fieldForm()');
  await evaluate(`inputValue(document.querySelector('#app [data-cell-record=r1][data-cell-field=amount]'), '4');`);
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate(`return persisted.at(-1).tables[0].fields.slice(1).map(field => [field.title, field.formula ?? null])`), [
    ['实际回款', null], ['项次', null], ['合同合计', '=SUMIF([#contract],[@contract],[#amount])'],
    ['累计回款', '=SUMIFS([#amount],[#contract],[@contract],[#item],"<="&[@item])'],
  ]);
  await evaluate('await reopen(); readerCleanup(); showReader();');
  const updatedTotals = [['9', '4'], ['9', '9'], ['100', '100']];
  assert.deepEqual(await evaluate(`return ['#app', '#reader'].map(importedTotals)`), [updatedTotals, updatedTotals]);
  for (const [id, expression, scopes] of cases) {
    await evaluate(`editImportedField('${id}')`);
    await waitFor('fieldForm()');
    await evaluate('openFormula()');
    assert.deepEqual(await evaluate('return importedFormula()'), [expression.replace('[金额]', '[实际回款]'), scopes]);
    await evaluate('closeImportedFormula()');
  }
});

test('advanced editor offers WEEKNUM, REPT, and conditional averages and restores their results after save', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=double]').click()`);
  await waitFor('fieldForm()');
  await evaluate(`openFormula();`);
  for (const name of ['WEEKNUM', 'REPT', 'AVERAGEIF', 'AVERAGEIFS']) {
    assert.equal(await evaluate(`
      inputValue(inFormula('[data-formula-search]'), '${name}');
      return inFormula('[data-formula-item="function:${name}"]')?.textContent.trim();
    `), name);
  }
  const formula = '=REPT("·",[@数量]) & WEEKNUM([@开始日期],2) & "/" & AVERAGEIF([数量],">2") & "/" & AVERAGEIFS([数量],[数量],">=2",[数量],"<5")';
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(formula)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'),
    '=REPT("·",[@amount]) & WEEKNUM([@start],2) & "/" & AVERAGEIF([#amount],">2") & "/" & AVERAGEIFS([#amount],[#amount],">=2",[#amount],"<5")');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['··45/5/2', '·····45/5/2'], ['··45/5/2', '·····45/5/2']]);
});

test('advanced editor pastes the WPS natural-week label and reopens both current-row date references', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  const formula = 'YEAR([开始日期])&TEXT(WEEKNUM([开始日期],2),"年第0周(按自然周)")';
  const withRowReferences = formula.replaceAll('[开始日期]', '[@开始日期]');
  await evaluate(`
    sample.tables[0].records[0].values.start = '2025-12-31';
    sample.tables[0].records[1].values.start = '2026-01-05';
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`
    openFormula();
    const expression = inFormula('[data-formula-expression]');
    expression.select();
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', ${JSON.stringify('=' + formula)});
    expression.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles:true, cancelable:true }));
  `);
  assert.equal(await evaluate("return inFormula('[data-formula-expression]').value"), withRowReferences);
  await evaluate("clickFormula('[data-formula-confirm]'); fieldForm().requestSubmit()");
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate('return sample.tables[0].fields.find(field => field.id === "double").formula'),
    '=' + formula.replaceAll('[开始日期]', '[@start]'));
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['2025年第53周(按自然周)', '2026年第2周(按自然周)'], ['2025年第53周(按自然周)', '2026年第2周(按自然周)']]);
});

test('advanced editor saves information checks and Boolean function calls', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=double]').click()`);
  await waitFor('fieldForm()');
  await evaluate(`openFormula();`);
  for (const name of ['ISERROR', 'ISNUMBER', 'ISTEXT', 'TRUE', 'FALSE']) {
    assert.equal(await evaluate(`
      inputValue(inFormula('[data-formula-search]'), '${name}');
      return inFormula('[data-formula-item="function:${name}"]')?.textContent.trim();
    `), name);
  }
  const formula = '=IF(AND(ISNUMBER([@数量]),ISTEXT([@任务]),TRUE()),IF(ISERROR(1/([@数量]-2)),FALSE(),TRUE()),FALSE())';
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(formula)});
    clickFormula('[data-formula-confirm]');
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    const {projectSmartTable} = await import('/core/smart-document-query.js');
    return projectSmartTable(sample).records.map(record => record.values.double);
  `), [false, true]);
});

test('advanced editor ranks a single lookup result with VALUE and keeps it on reopen', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    sample.tables[0].fields.push({ id:'score', title:'成绩引用', type:'lookup', lookupSettings:{
      source:'match', tableId:'catalog', targetFieldId:'score', aggregation:'Origin',
      rules:[{ targetFieldId:'name', currentFieldId:'title' }],
    } });
    sample.tables.push({ id:'catalog', title:'成绩来源', fields:[
      { id:'name', title:'名称', type:'text' }, { id:'score', title:'成绩', type:'text' },
    ], records:[
      { id:'one', values:{ name:'第一条', score:'005' } },
      { id:'two', values:{ name:'第二条', score:'2' } },
    ], views:[{ id:'grid', title:'表格', type:'grid' }] });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  const formula = '=RANK(VALUE([@成绩引用]),[数量])';
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(formula)});
    clickFormula('[data-formula-confirm]');
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate("return sample.tables[0].fields.find(field => field.id === 'double').formula"), '=RANK(VALUE([@score]),[#amount])');
  await evaluate('await reopen(); showReader()');
  const ranks = await evaluate(`
    return ['#app', '#reader'].map(selector => {
      const root = document.querySelector(selector);
      const index = root.querySelector('th[data-field-id=double]').cellIndex;
      return ['a','b'].map(id => root.querySelector('[data-record-row=' + id + ']').cells[index].textContent.trim());
    });
  `);
  assert.deepEqual(ranks, [['1','2'], ['1','2']]);
});

test('advanced editor lists text and order functions and restores an expression using both', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=double]').click()`);
  await waitFor('fieldForm()');
  await evaluate(`openFormula();`);
  for (const name of ['EXACT', 'CLEAN', 'T', 'REPLACE', 'UNICODE', 'UNICHAR', 'RANK', 'SMALL', 'LARGE']) {
    assert.equal(await evaluate(`
      inputValue(inFormula('[data-formula-search]'), '${name}');
      return inFormula('[data-formula-item="function:${name}"]')?.textContent.trim();
    `), name);
  }
  const formula = '=IF(EXACT(T(REPLACE([@任务],1,1,UNICHAR(UNICODE("新")))),"新一条"),RANK([@数量],[数量]),SMALL([数量],1)+LARGE([数量],2))';
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(formula)});
    clickFormula('[data-formula-confirm]');
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['2', '4'], ['2', '4']]);
});

test('advanced editor reopens stored formula text and an approximate lookup', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    sample.tables[0].fields.push({ id:'ratio', title:'待审核公式', type:'formula', formula:'=1 / 0' });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula();`);
  for (const name of ['FORMULATEXT', 'LOOKUP', 'ERROR.TYPE', 'NUMBERSTRING', 'DAYS360', 'YEARFRAC']) {
    assert.equal(await evaluate(`
      inputValue(inFormula('[data-formula-search]'), '${name}');
      return inFormula('[data-formula-item="function:${name}"]')?.textContent.trim();
    `), name);
  }
  const formula = '=FORMULATEXT([@待审核公式]) & "/" & ERROR.TYPE([@待审核公式]) & "/" & LOOKUP([@数量]+1,[数量],[任务])';
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(formula)});
    clickFormula('[data-formula-confirm]');
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    const {projectSmartTable} = await import('/core/smart-document-query.js');
    return projectSmartTable(sample).records.map(record => record.values.double);
  `), ['=1 / 0/2/第一条', '=1 / 0/2/第二条']);
});

test('advanced editor saves sheet metadata formulas with stable table references', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    sample.tables.push({ id:'stock', title:'备件 库存', fields:[{id:'qty', title:'剩余量', type:'number'}],
      records:[], views:[{id:'grid', title:'表格', type:'grid'}] });
    sample.formulaDashboards = [{ title:'经营看板', afterTableId:sample.tables[0].id }];
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula();`);
  for (const name of ['SHEET', 'SHEETSNAME']) {
    assert.equal(await evaluate(`
      inputValue(inFormula('[data-formula-search]'), '${name}');
      return inFormula('[data-formula-item="function:${name}"]:not([hidden])')?.textContent.trim();
    `), name);
  }
  assert.match(await evaluate('return inFormula("[data-formula-help]").textContent'), /0 为横向.*1 为纵向.*INDEX/u);
  const suffix = ' & ":" & TEXTJOIN("、",TRUE,SHEETSNAME(,1,1)) & ":" & INDEX(SHEETSNAME(,0),1,2) & ":" & INDEX(SHEETSNAME(,1),3,1)';
  const authored = `=SHEET("零件库") & ":" & SHEETNAME('备件 库存'![剩余量])${suffix}`;
  const stored = `=SHEET("零件库") & ":" & SHEETNAME(stock![qty])${suffix}`;
  await evaluate(`inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)}); clickFormula('[data-formula-confirm]');`);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`
    sample.tables.find(table => table.id === 'stock').title = '零件库';
    await reopen();
    showReader();
  `);
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root =>
      document.querySelector(root + ' [data-record-row=a] td:last-child .sd-cell-value').textContent.trim());
  `), ['3:零件库:经营看板、零件库:经营看板:零件库', '3:零件库:经营看板、零件库:经营看板:零件库']);
});

test('advanced editor saves SHEET with direct field references and computed text names', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    sample.tables.push({ id: 'stock', title: '备件', fields: [{ id: 'qty', title: '数量', type: 'number' }],
      records: [], views: [{ id: 'grid', title: '表格', type: 'grid' }] });
    sample.tables[0].records[1].values.title = '备件';
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), '=SHEET([@任务])&"|"&SHEET([任务])&"|"&IFERROR(SHEET([@任务]&""),"无表")&"|"&SHEET(备件![数量])');
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'),
    '=SHEET([@title])&"|"&SHEET([#title])&"|"&IFERROR(SHEET([@title]&""),"无表")&"|"&SHEET(stock![qty])');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['1|1|无表|2', '1|1|2|2'], ['1|1|无表|2', '1|1|2|2']]);
});

test('advanced editor pastes the WPS duplicate-customer formula as a row reference', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.splice(-1, 0, { id:'matches', title:'关联本表', type:'recordLink', recordLinkSettings:{
      tableId:table.id, mode:'automatic', multiple:true, rules:[{targetFieldId:'title',currentFieldId:'title'}],
    } });
    table.records[1].values.title = table.records[0].values.title;
    table.records.push({ id:'single', values:{ title:'另一位客户' } });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`
    openFormula();
    const expression = inFormula('[data-formula-expression]');
    expression.select();
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '=IF(COUNTA([关联本表])>1,"重复客户","")');
    expression.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles:true, cancelable:true }));
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), '=IF(COUNTA([@matches])>1,"重复客户","")');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b', 'single'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['重复客户', '重复客户', ''], ['重复客户', '重复客户', '']]);
});

test('advanced editor pastes the WPS CRM follow-up date and keeps the 30-day boundary', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    Date.now = () => Date.parse('2026-11-30T04:00:00.000Z');
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'start').title = '最新跟进时间';
    table.records[0].values.start = '2026-10-31T12:00:01';
    table.records[1].values.start = '2026-10-31T12:00:00';
    table.records.push({ id:'empty', values:{ title:'未跟进' } });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`
    openFormula();
    const expression = inFormula('[data-formula-expression]');
    expression.select();
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '=IF(AND(ISBLANK([最新跟进时间])=FALSE,(NOW()-[最新跟进时间]<30)),"否","公海客户")');
    expression.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles:true, cancelable:true }));
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'),
    '=IF(AND(ISBLANK([@start])=FALSE,(NOW()-[@start]<30)),"否","公海客户")');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b', 'empty'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['否', '公海客户', '公海客户'], ['否', '公海客户', '公海客户']]);
});

test('simple formula offers dates on both sides and defaults date subtraction to two decimals', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    sample.tables[0].fields.push(
      { id:'checked', title:'复选框', type:'checkbox' },
      { id:'time', title:'时间', type:'time' },
      { id:'rating', title:'评分', type:'rating' },
      { id:'serial', title:'编号', type:'numbering', numberingFormat:{ mode:'simple', digits:6 } },
      { id:'created', title:'创建时间', type:'createdAt' },
      { id:'currency', title:'货币', type:'currency' },
      { id:'percent', title:'百分比', type:'percent' },
      { id:'progress', title:'进度', type:'progress' }
    );
    await reopen();
    document.querySelector('[data-action=field-add]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`
    fieldForm().querySelector('[data-field-type-toggle]').click();
    fieldForm().querySelector('[data-choose-type=formula]').click();
    fieldForm().elements.title.value = '日期差';
    openFormula();
  `);
  assert.equal(await evaluate('return formulaDialog().dataset.formulaMode'), 'advanced');
  await evaluate(`clickFormula('[data-formula-switch]')`);
  for (const side of ['left', 'right']) {
    const options = await evaluate(`return [...inFormula('[data-formula-${side}]').options].map(option => option.value)`);
    assert.deepEqual(options, ['', 'amount', 'start', 'end', 'rate', 'double', 'currency', 'percent', 'progress']);
  }
  await evaluate(`
    inFormula('[data-formula-left]').value = 'start';
    inFormula('[data-formula-operator]').value = '-';
    inFormula('[data-formula-right]').value = 'start';
    clickFormula('[data-formula-confirm]');
  `);
  assert.deepEqual(await evaluate(`return [fieldForm().elements.formulaResultKind.value, fieldForm().elements.formulaNumberPrecision.value]`), ['number', '2:0']);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root =>
      document.querySelector(root + ' [data-record-row=a] td:last-child .sd-cell-value').textContent.trim());
  `), ['0.00', '0.00']);
  await evaluate(`
    document.querySelector('#app thead [data-action=field-edit][data-field-id=' + sample.tables[0].fields.at(-1).id + ']').click()
  `);
  await waitFor('fieldForm()');
  await evaluate('openFormula()');
  assert.equal(await evaluate('return formulaDialog().dataset.formulaMode'), 'advanced');
  await evaluate(`clickFormula('[data-formula-switch]')`);
  assert.deepEqual(await evaluate(`return ['left', 'operator', 'right'].map(part => inFormula('[data-formula-' + part + ']').value)`),
    ['start', '-', 'start']);
});

test('formula result settings follow the expression family and retain a compatible saved precision', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`document.querySelector('[data-action=field-add]').click()`);
  await waitFor('fieldForm()');
  await evaluate(`
    fieldForm().querySelector('[data-field-type-toggle]').click();
    fieldForm().querySelector('[data-choose-type=formula]').click();
    fieldForm().elements.title.value = '格式核验';
    window.revise = source => {
      openFormula();
      if (formulaDialog().dataset.formulaMode === 'simple') clickFormula('[data-formula-switch]');
      inputValue(inFormula('[data-formula-expression]'), source);
      clickFormula('[data-formula-confirm]');
    };
    window.formats = () => [...fieldForm().elements.formulaResultKind.options].map(option => option.value);
    window.reopenFormat = () => {
      const id = sample.tables[0].fields.find(field => field.title === '格式核验').id;
      document.querySelector('#app thead [data-action=field-edit][data-field-id=' + id + ']').click();
    };
    window.formattedCells = () => ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
    revise('3.5');
  `);
  assert.deepEqual(await evaluate('return formats()'), ['number', 'currency', 'percent']);
  assert.equal(await evaluate('return fieldForm().elements.formulaNumberPrecision.value'), '2:0');
  await evaluate(`inputValue(fieldForm().elements.formulaResultKind, 'percent')`);
  assert.deepEqual(await evaluate(`return [
    [...fieldForm().elements.formulaPercentPrecision.options].map(option => option.value),
    fieldForm().elements.formulaPercentPrecision.value,
    fieldForm().elements.formulaProgress.checked
  ]`), [['0', '2'], '2', false]);
  await evaluate(`inputValue(fieldForm().elements.formulaResultKind, 'currency')`);
  assert.deepEqual(await evaluate(`return [
    [...fieldForm().elements.formulaCurrencyCode.options].map(option => option.value),
    fieldForm().elements.formulaCurrencyCode.value,
    fieldForm().elements.formulaCurrencyPrecision.value
  ]`), [['CNY', 'JPY', 'USD', 'EUR', 'GBP'], 'CNY', '2:1']);
  await evaluate(`inputValue(fieldForm().elements.formulaCurrencyCode, 'JPY');`);
  const save = async () => {
    await evaluate('fieldForm().requestSubmit()');
    await waitFor('!fieldForm()');
    assert.equal(await evaluate('return await editor.save()'), true);
    await evaluate('await reopen(); showReader()');
  };
  const reopenFormat = async () => {
    await evaluate('reopenFormat()');
    await waitFor('fieldForm()');
  };
  await save();
  assert.deepEqual(await evaluate('return formattedCells()'), [['¥3.50', '¥3.50'], ['¥3.50', '¥3.50']]);
  await reopenFormat();
  assert.deepEqual(await evaluate(`return [fieldForm().elements.formulaResultKind.value, fieldForm().elements.formulaCurrencyCode.value,
    fieldForm().elements.formulaCurrencyPrecision.value]`), ['currency', 'JPY', '2:1']);
  await evaluate(`inputValue(fieldForm().elements.formulaResultKind, 'number')`);
  await evaluate("inputValue(fieldForm().elements.formulaNumberPrecision, '3:0')");
  await save();
  await reopenFormat();
  assert.deepEqual(await evaluate('return formats()'), ['number', 'currency', 'percent']);
  await evaluate(`revise('IF([@数量]>2,"字",3.5)')`);
  assert.equal(await evaluate('return fieldForm().elements.formulaNumberPrecision.value'), '3:0');
  assert.deepEqual(await evaluate('return formats()'), ['number', 'currency', 'percent']);
  await save();
  assert.deepEqual(await evaluate('return formattedCells()'), [['3.500', '字'], ['3.500', '字']]);
  await reopenFormat();
  for (const [expression, family, setting, precision] of [
    ['IF(1=1,DATE(2026,11,30),"")', 'date', 'formulaDatePattern', 'YYYY-MM-DD'],
    ['DATE(2026,11,30)+1', 'date', 'formulaDatePattern', 'YYYY-MM-DD'],
    ['DATEVALUE("2026-11-30")', 'date', 'formulaDatePattern', 'YYYY-MM-DD'],
    ['TIME(1,2,3)', 'time', 'formulaTimePattern', 'HH:mm'],
    ['IF(1=1,DATE(2026,11,30),3.5)', 'default'],
    ['1=1', 'default'],
    ['""', 'default'],
  ]) {
    await evaluate(`revise(${JSON.stringify(expression)})`);
    assert.deepEqual(await evaluate('return formats()'), [family], expression);
    if (setting) assert.equal(await evaluate(`return fieldForm().elements.${setting}.value`), precision, expression);
    if (family === 'time') {
      assert.deepEqual(await evaluate('return [...fieldForm().elements.formulaTimePattern.options].map(option => option.value)'),
        ['HH:mm', 'HH:mm:ss', 'h:mm AM/PM', 'h:mm:ss AM/PM']);
    }
  }
  await evaluate(`revise('TIME(1,2,3)'); inputValue(fieldForm().elements.formulaTimePattern, 'HH:mm:ss');`);
  await save();
  assert.deepEqual(await evaluate('return formattedCells()'), [['01:02:03', '01:02:03'], ['01:02:03', '01:02:03']]);
  await reopenFormat();
  assert.deepEqual(await evaluate('return formats()'), ['time']);
  assert.equal(await evaluate('return fieldForm().elements.formulaTimePattern.value'), 'HH:mm:ss');
});

test('lookup and array formulas use the source column format and preserve it after reopening', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    sample.tables[0].fields.push({ id:'created', title:'录入时间', type:'createdAt' });
    await reopen();
    document.querySelector('[data-action=field-add]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`
    fieldForm().querySelector('[data-field-type-toggle]').click();
    fieldForm().querySelector('[data-choose-type=formula]').click();
    fieldForm().elements.title.value = '引用输出';
    window.revise = source => {
      openFormula();
      inputValue(inFormula('[data-formula-expression]'), source);
      clickFormula('[data-formula-confirm]');
    };
    window.formatOptions = () => [...fieldForm().elements.formulaResultKind.options].map(option => option.value);
  `);
  for (const [source, formats] of [
    ['XLOOKUP([@任务],[任务],[数量])', ['number', 'currency', 'percent']],
    ['XLOOKUP(1,{1;2},{10;20})', ['number', 'currency', 'percent']],
    ['XLOOKUP([@数量],[数量],[任务],0)', ['default']],
    ['INDEX([数量],1)', ['number', 'currency', 'percent']],
    ['INDEX([开始日期],1)', ['date']],
    ['SORT([开始日期])', ['date']],
    ['SORTBY([开始日期],[数量])', ['date']],
    ['UNIQUE([开始日期])', ['date']],
    ['FILTER([开始日期],[任务]<>"")', ['date']],
    ['TIME(1,2,3)+TIME(1,0,0)', ['number', 'currency', 'percent']],
    ['TIME(1,2,3)+0.1', ['date']],
    ['0.1-TIME(1,2,3)', ['number', 'currency', 'percent']],
    ['DATE(2026,11,30)-TIME(1,2,3)', ['date']],
    ['DATE(2026,11,30)+TIME(1,2,3)', ['date']],
    ['TIME(1,2,3)+DATE(2026,11,30)', ['date']],
    ['INT([@录入时间]-TIME(7,,))', ['date']],
    ['INT([@开始日期])', ['date']],
    ['INT(DATE(2026,11,30))', ['date']],
    ['INT([@录入时间])', ['number', 'currency', 'percent']],
    ['INT(TIME(1,2,3))', ['number', 'currency', 'percent']],
    ['INT(XLOOKUP([@任务],[任务],[录入时间]))', ['number', 'currency', 'percent']],
    ['ROUND(DATE(2026,11,30)+0,0)', ['number', 'currency', 'percent']],
  ]) {
    await evaluate(`revise(${JSON.stringify(source)})`);
    assert.deepEqual(await evaluate('return formatOptions()'), formats, source);
  }
  const source = 'XLOOKUP([@任务],[任务],[开始日期],0)';
  await evaluate(`revise(${JSON.stringify(source)})`);
  assert.deepEqual(await evaluate('return formatOptions()'), ['date']);
  assert.equal(await evaluate('return fieldForm().elements.formulaDatePattern.value'), 'YYYY-MM-DD');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['2026-11-06', '2026-11-08'], ['2026-11-06', '2026-11-08']]);
  await evaluate(`
    const id = sample.tables[0].fields.at(-1).id;
    document.querySelector('#app thead [data-action=field-edit][data-field-id=' + id + ']').click();
  `);
  await waitFor('fieldForm()');
  assert.deepEqual(await evaluate('return formatOptions()'), ['date']);
});

test('deleting a referenced field preserves the formula error, and undo restores its value', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    sample.tables[0].fields.push({ id:'fallback', title:'备用', type:'formula', formula:'IFERROR([@double],"引用已失效")' });
    await reopen();
    window.cells = root => [...document.querySelectorAll(root + ' [data-record-row=a] .sd-cell-value')]
      .slice(-2).map(cell => cell.textContent.trim());
    document.querySelector('#app thead [data-action=field-edit][data-field-id=amount]').click();
  `);
  await waitFor('fieldForm()');
  assert.deepEqual(await evaluate("return cells('#app')"), ['5', '5']);
  await evaluate("fieldForm().querySelector('[data-action=field-remove]').click()");
  await waitFor("fieldForm()?.textContent.includes('确定删除')");
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.deepEqual(await evaluate("return cells('#app')"), ['#REF!', '引用已失效']);
  await evaluate("document.querySelector('#app [data-action=undo]').click()");
  assert.deepEqual(await evaluate("return cells('#app')"), ['5', '5']);
  assert.equal(await evaluate("return Boolean(document.querySelector('#app thead [data-field-id=amount]'))"), true);
  await evaluate("document.querySelector('#app [data-action=redo]').click()");
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate("return [cells('#app'), cells('#reader')]"), [['#REF!', '引用已失效'], ['#REF!', '引用已失效']]);
  await evaluate("document.querySelector('#app thead [data-action=field-edit][data-field-id=double]').click()");
  await waitFor('fieldForm()');
  await evaluate('openFormula()');
  assert.equal(await evaluate("return inFormula('[data-formula-expression]').value"), '#REF! * [@单价]');
});

test('removing a source data table preserves dependent formulas with a broken-reference marker', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    sample.tables.push({ id:'stock', title:'库存', fields:[{ id:'qty', title:'库存量', type:'number' }],
      records:[{ id:'s1', values:{qty:8} }], views:[{ id:'grid', title:'表格', type:'grid' }] });
    sample.tables[0].fields.push(
      { id:'cross', title:'跨表合计', type:'formula', formula:'SUM(stock![qty])+[@amount]',
        formulaResultFormat:{ kind:'number', decimalPlaces:2, useGrouping:false } },
      { id:'follow', title:'回退及文字', type:'formula', formula:'IFERROR([@cross],"stock![qty]")' }
    );
    await reopen();
    window.crossCells = root => [...document.querySelectorAll(root + ' [data-record-row=a] .sd-cell-value')]
      .slice(-2).map(cell => cell.textContent.trim());
    document.querySelector('[data-action=table-menu][data-table-id=stock]').click();
  `);
  assert.deepEqual(await evaluate("return crossCells('#app')"), ['10.00', '10']);
  await waitFor("document.querySelector('[data-action=table-remove]')");
  await evaluate("document.querySelector('[data-action=table-remove]').click()");
  await waitFor("fieldForm()?.textContent.includes('确定删除')");
  assert.match(await evaluate("return fieldForm().textContent"), /引用此表的字段会保留并显示引用失效/);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor("!fieldForm() || fieldForm().querySelector('[data-panel-error]').textContent");
  assert.equal(await evaluate("return editor.getDocument().tables.some(table => table.id === 'stock')"), false);
  assert.deepEqual(await evaluate("return crossCells('#app')"), ['#REF!', 'stock![qty]']);
  await evaluate("document.querySelector('#app [data-action=undo]').click()");
  assert.deepEqual(await evaluate("return crossCells('#app')"), ['10.00', '10']);
  await evaluate("document.querySelector('#app [data-action=redo]').click()");
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate("return ['#app', '#reader'].map(crossCells)"), [['#REF!', 'stock![qty]'], ['#REF!', 'stock![qty]']]);
  assert.equal(await evaluate("return sample.tables[0].fields.find(field => field.id === 'cross').formula"), 'SUM(#REF!)+[@amount]');
});

test('boolean formula results show uppercase in edit and read views after saving', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate("document.querySelector('#app thead [data-action=field-edit][data-field-id=double]').click()");
  await waitFor('fieldForm()');
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), 'IF([@数量]=2,TRUE(),FALSE())');
    clickFormula('[data-formula-confirm]');
  `);
  assert.deepEqual(await evaluate('return [...fieldForm().elements.formulaResultKind.options].map(option => option.value)'), ['default']);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['TRUE', 'FALSE'], ['TRUE', 'FALSE']]);
  assert.deepEqual(await evaluate(`
    const {projectSmartTable} = await import('/core/smart-document-query.js');
    return projectSmartTable(sample).records.map(record => record.values.double);
  `), [true, false]);
});

test('advanced editor saves zero-padded group numbers and recalculates them for the reader', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'title').title = '分组';
    table.fields.find(field => field.id === 'amount').title = '数值';
    table.fields.find(field => field.id === 'double').title = '分组编号';
    table.fields.splice(-1, 0, { id:'serial', title:'编号', type:'numbering', numberingFormat:{ mode:'simple', digits:6 } });
    table.numbering = { serial:{ last:1000001, assignments:{ a:999999, b:1000000, other:1000001 } } };
    table.records[0].values.title = table.records[1].values.title = '甲';
    table.records.push({ id:'other', values:{ title:'乙', amount:12345 } });
    window.openNumberFormula = () => document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
    window.readGroupNumbers = () => ['#app', '#reader'].map(root => ['a', 'b', 'other'].map(id =>
      document.querySelector(root+' [data-record-row='+id+'] td:last-child .sd-cell-value').textContent.trim()));
    await reopen(); openNumberFormula();
  `);
  await waitFor('fieldForm()');
  const authored = '[@分组]&TEXT(COUNTIFS([编号],"<="&[@编号],[分组],[@分组]),"0000")&"/"&TEXT([@数值],"0000")';
  const stored = '=[@title]&TEXT(COUNTIFS([#serial],"<="&[@serial],[#title],[@title]),"0000")&"/"&TEXT([@amount],"0000")';
  await evaluate(`openFormula(); inputValue(inFormula('[data-formula-search]'), 'TEXT');`);
  assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), /TEXT\(7,\s*"000"\).*007/);
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate(`return formulaDialog()?.querySelector('[data-formula-error]').textContent ?? null`), null);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate(`return persisted.at(-1).tables[0].fields.find(field => field.id === 'double').formula`), stored);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    const column = document.querySelector('#app th[data-field-id=serial]').cellIndex;
    return [...document.querySelectorAll('#app [data-record-row]')].map(row => row.cells[column].textContent.trim());
  `), ['999999', '1000000', '1000001']);
  const initial = ['甲0001/0002', '甲0002/0005', '乙0001/12345'];
  assert.deepEqual(await evaluate('return readGroupNumbers()'), [initial, initial]);

  await evaluate(`inputValue(document.querySelector('#app [data-cell-record=b][data-cell-field=title]'), '乙');`);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); readerCleanup(); showReader(); openNumberFormula()');
  const updated = ['甲0001/0002', '乙0001/0005', '乙0002/12345'];
  assert.deepEqual(await evaluate('return readGroupNumbers()'), [updated, updated]);
  await waitFor('fieldForm()');
  await evaluate('openFormula()');
  assert.equal(await evaluate(`return inFormula('[data-formula-expression]').value`), authored);
});

test('advanced editor saves COUNTIFS and updates the published count when a matching cell changes', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    for (const [id, title] of [['title','合同编号'], ['rate','回款项次'], ['double','同合同回款项数']]) {
      table.fields.find(field => field.id === id).title = title;
    }
    table.records[0].values.title = table.records[1].values.title = 'HT-001';
    table.records[0].values.rate = 1;
    table.records[1].values.rate = 3;
    table.records.push({ id:'other', values:{ title:'HT-003', rate:2, amount:100 } });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); inputValue(inFormula('[data-formula-search]'), 'COUNTIFS');`);
  assert.equal(await evaluate(`return inFormula('[data-formula-item="function:COUNTIFS"]')?.textContent.trim()`), 'COUNTIFS');
  const authored = '=COUNTIFS([合同编号],[@合同编号],[回款项次],">=" & [@回款项次])';
  const stored = '=COUNTIFS([#title],[@title],[#rate],">=" & [@rate])';
  await evaluate(`inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)}); clickFormula('[data-formula-confirm]');`);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate(`return persisted.at(-1).tables[0].fields.find(field => field.id === 'double').formula`), stored);
  const rendered = `return ['#app', '#reader'].map(root => ['a','b','other'].map(id =>
    document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));`;
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(rendered), [['2','1','1'],['2','1','1']]);
  await evaluate(`inputValue(document.querySelector('#app [data-cell-record=b][data-cell-field=title]'), 'HT-003');`);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(rendered), [['1','1','2'],['1','1','2']]);
});

test('advanced editor saves sorted single columns with both INDEX column forms and recalculates after an edit', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=double]').click()`);
  await waitFor('fieldForm()');
  await evaluate(`openFormula();`);
  for (const name of ['SORT', 'SORTBY']) {
    assert.equal(await evaluate(`
      inputValue(inFormula('[data-formula-search]'), '${name}');
      return inFormula('[data-formula-item="function:${name}"]:not([hidden])')?.textContent.trim();
    `), name);
  }
  const authored = '=TEXTJOIN("/",TRUE,INDEX(SORT([数量],1,-1),1,1),INDEX(SORTBY([任务],[数量],-1),1))';
  await evaluate(`inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)}); clickFormula('[data-formula-confirm]');`);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'),
    '=TEXTJOIN("/",TRUE,INDEX(SORT([#amount],1,-1),1,1),INDEX(SORTBY([#title],[#amount],-1),1))');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  const rendered = `return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
    document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));`;
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(rendered), [['5/第二条', '5/第二条'], ['5/第二条', '5/第二条']]);
  await evaluate(`inputValue(document.querySelector('#app [data-cell-record=a][data-cell-field=amount]'), '9');`);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(rendered), [['9/第一条', '9/第一条'], ['9/第一条', '9/第一条']]);
});

test('advanced editor saves the WPS horizontal wildcard example and restores renamed field names', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.title = '任务 进度';
    table.fields.splice(-1, 0, {id:'step_a',title:'准备步骤',type:'text'},
      {id:'step_b',title:'审核步骤',type:'text'}, {id:'step_c',title:'归档步骤',type:'text'});
    Object.assign(table.records[0].values, {step_a:'已完成准备',step_b:'待审核',step_c:'已完成归档'});
    Object.assign(table.records[1].values, {step_a:'待准备',step_b:'已完成审核',step_c:'等待'});
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); inputValue(inFormula('[data-formula-search]'), 'COUNTIFS');`);
  assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), /本行字段/);
  const authored = `=COUNTIFS('任务 进度'![@[准备步骤]:[归档步骤]],"*"&"已完成"&"*")`;
  const stored = '=COUNTIFS([@[step_a]:[step_c]],"*"&"已完成"&"*")';
  await evaluate(`inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});`);
  assert.equal(await evaluate(`return inFormula('[data-formula-reference-chip=range]').textContent`), "'任务 进度'![@[准备步骤]:[归档步骤]]");
  await evaluate(`clickFormula('[data-formula-confirm]')`);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  const rendered = `return ['#app', '#reader'].map(root => ['a','b'].map(id =>
    document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));`;
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(rendered), [['2','1'],['2','1']]);
  await evaluate(`inputValue(document.querySelector('#app [data-cell-record=b][data-cell-field=step_c]'), '已完成归档');`);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`
    const {applySmartDocumentOperations} = await import('/core/smart-document.js');
    sample = applySmartDocumentOperations(sample, [
      {type:'table:update',tableId:'t',patch:{title:'任务进度表'}},
      {type:'field:update',tableId:'t',fieldId:'step_c',patch:{title:'完成状态'}},
    ]);
    await reopen();
    showReader();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  assert.deepEqual(await evaluate(rendered), [['2','2'],['2','2']]);
  await waitFor('fieldForm()');
  await evaluate('openFormula()');
  assert.equal(await evaluate(`return inFormula('[data-formula-expression]').value`), 'COUNTIFS(任务进度表![@[准备步骤]:[完成状态]],"*"&"已完成"&"*")');
});

test('advanced editor saves WPS-style grouped rankings and indexed distinct values from filtered columns', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'amount').title = '分数';
    table.fields.find(field => field.id === 'rate').title = '第几项';
    table.fields.find(field => field.id === 'double').title = '组内名次';
    table.fields.splice(-1, 0, { id: 'round', title: '考试场次', type: 'text' });
    table.fields.push(
      { id: 'picked', title: '去重后取值', type: 'formula', formula: '[@amount]' },
      { id: 'rawPick', title: '原始查找', type: 'formula', formula: '=INDEX(UNIQUE(FILTER([#amount],[#round]=[@round],"")),[@rate])' },
      { id: 'pickCode', title: '引用状态', type: 'formula', formula: '=IFNA(ERROR.TYPE([@rawPick]),0)' });
    table.records = [
      { id: 'a', values: { title: '甲', round: 'A', amount: 70, rate: 2 } },
      { id: 'b', values: { title: '乙', round: 'A', amount: 90, rate: 1 } },
      { id: 'c', values: { title: '丙', round: 'A', amount: 90, rate: 3 } },
      { id: 'd', values: { title: '丁', round: 'B', amount: 80, rate: 1 } },
    ];
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula();`);
  for (const [name, help] of [['FILTER', /筛选/], ['UNIQUE', /不重复/], ['INDEX', /从 1 开始/]]) {
    await evaluate(`inputValue(inFormula('[data-formula-search]'), '${name}');`);
    assert.equal(await evaluate(`return inFormula('[data-formula-item="function:${name}"]')?.textContent.trim()`), name);
    assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), help);
  }
  const rank = '=COUNTA(UNIQUE(FILTER([分数],([考试场次]=[@考试场次])*([分数]>=[@分数]),"")))';
  const savedRank = '=COUNTA(UNIQUE(FILTER([#amount],([#round]=[@round])*([#amount]>=[@amount]),"")))';
  const pick = '=IFERROR(INDEX(UNIQUE(FILTER([分数],[考试场次]=[@考试场次],"")),[@第几项]),"无")';
  const savedPick = '=IFERROR(INDEX(UNIQUE(FILTER([#amount],[#round]=[@round],"")),[@rate]),"无")';
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(rank)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), savedRank);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=picked]').click();`);
  await waitFor('fieldForm()');
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(pick)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), savedPick);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b', 'c', 'd'].map(id =>
      [...document.querySelectorAll(root + ' [data-record-row=' + id + '] td')].slice(-4)
        .map(cell => cell.querySelector('.sd-cell-value').textContent.trim())));
  `), [
    [['2', '90', '90', '0'], ['1', '70', '70', '0'], ['1', '无', '#REF!', '4'], ['1', '80', '80', '0']],
    [['2', '90', '90', '0'], ['1', '70', '70', '0'], ['1', '无', '#REF!', '4'], ['1', '80', '80', '0']],
  ]);
});

test('a pasted broken reference can be saved, displayed and repaired in the formula editor', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    sample.tables[0].fields.push({ id: 'fallback', title: '备用值', type: 'formula',
      formula: '=IFERROR([@double],"引用已失效")' });
    await reopen();
    window.editDouble = () => document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
    editDouble();
  `);
  await waitFor('fieldForm()');
  await evaluate(`
    openFormula();
    const expression = inFormula('[data-formula-expression]');
    expression.select();
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '=1+#REF!');
    expression.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), '=1+#REF!');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  const results = () => evaluate(`
    return ['#app', '#reader'].map(root =>
      [...document.querySelectorAll(root + ' [data-record-row]')].slice(0, 1).flatMap(row =>
        [...row.querySelectorAll('td')].slice(-2).map(cell => cell.querySelector('.sd-cell-value').textContent.trim())));
  `);
  assert.deepEqual(await results(), [['#REF!', '引用已失效'], ['#REF!', '引用已失效']]);
  await evaluate('editDouble()');
  await waitFor('fieldForm()');
  await evaluate('openFormula()');
  assert.equal(await evaluate("return inFormula('[data-formula-expression]').value"), '1+#REF!');
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), '=1+2');
    clickFormula('[data-formula-confirm]');
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await results(), [['3', '3'], ['3', '3']]);
});

test('TEXTJOIN displays all filtered names in one formula cell after saving and reopening', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.splice(-1, 0, { id: 'member', title: '成员', type: 'text' });
    table.fields.find(field => field.id === 'double').title = '状态名单';
    table.records[0].values.member = '甲';
    table.records[1].values.member = '乙';
    table.records.push({ id: 'c', values: { title: '第三条', status: '待办', member: '丙' } },
      { id: 'd', values: { title: '第四条', status: '待办' } });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); inputValue(inFormula('[data-formula-search]'), 'TEXTJOIN');`);
  assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), /分隔符.*忽略空白/s);
  const authored = '=TEXTJOIN("、",TRUE,FILTER([成员],[状态]=[@状态],""))';
  const stored = '=TEXTJOIN("、",TRUE,FILTER([#member],[#status]=[@status],""))';
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate(`return fieldForm().elements.formula.value`), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b', 'c', 'd'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['甲、丙', '乙', '甲、丙', '甲、丙'], ['甲、丙', '乙', '甲、丙', '甲、丙']]);
});

test('advanced editor saves and recalculates row array constants in the WPS attendance formula', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.splice(-1, 0, { id:'roster', title:'学生名单', type:'text' }, { id:'present', title:'出勤', type:'text' });
    table.records[0].values.roster = '张三,李四,王五';
    table.records[0].values.present = '王五';
    table.records[1].values.roster = '乙,丙';
    table.records[1].values.present = '乙,丙';
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  const student = 'TRIM(MID(SUBSTITUTE([@学生名单],",",REPT(" ",99)),{1,2,3,4}*99-98,99))';
  const authored = `=TEXTJOIN(",",1,IF(IFERROR(FIND(${student},[@出勤]),0)>0,"",${student}))`;
  const stored = authored.replaceAll('[@学生名单]', '[@roster]').replace('[@出勤]', '[@present]');
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader();');
  const readResults = `return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
    document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));`;
  assert.deepEqual(await evaluate(readResults), [['张三,李四', ''], ['张三,李四', '']]);
  await evaluate(`
    sample.tables[0].records[0].values.present = '李四,王五';
    await reopen(); showReader();
  `);
  assert.deepEqual(await evaluate(readResults), [['张三', ''], ['张三', '']]);
});

test('advanced editor looks up the prior record by numeric automatic sequence across a mask overflow', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'amount').title = '销量';
    table.fields.splice(-1, 0, { id: 'serial', title: '编号', type: 'numbering', numberingFormat: { mode: 'simple', digits: 6 } });
    table.records[0].values.amount = 100;
    table.records[1].values.amount = 125;
    table.records.push({ id: 'third', values: { title: '第三条', amount: 100 } });
    table.numbering = { serial: { last: 1000001, assignments: { a: 999999, b: 1000000, third: 1000001 } } };
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  const authored = '=IFNA(XLOOKUP([@编号]-1,[编号],[销量]),"缺少上期")';
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), '=IFNA(XLOOKUP([@serial]-1,[#serial],[#amount]),"缺少上期")');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  const rendered = `return ['#app', '#reader'].map(root => ['a', 'b', 'third'].map(id =>
    document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));`;
  await evaluate('await reopen(); showReader();');
  const before = ['缺少上期', '100', '125'];
  assert.deepEqual(await evaluate(rendered), [before, before]);
  await evaluate(`inputValue(document.querySelector('#app [data-cell-record=b][data-cell-field=amount]'), '150');`);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); readerCleanup(); showReader();');
  const after = ['缺少上期', '100', '150'];
  assert.deepEqual(await evaluate(rendered), [after, after]);
});

test('advanced editor pastes the full WPS ratio and preserves explicit scope edits', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'amount').title = '订单金额';
    table.fields.splice(-1, 0, { id: 'serial', title: '序号', type: 'numbering', numberingFormat: { mode: 'simple', digits: 6 } });
    table.records[0].values.amount = 100;
    table.records[1].values.amount = 125;
    table.records.push({ id: 'third', values: { title: '第三条', amount: 100 } });
    table.numbering = { serial: { last: 3, assignments: { a: 1, b: 2, third: 3 } } };
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
    window.pasteFormula = text => {
      const textarea = inFormula('[data-formula-expression]');
      textarea.focus();
      textarea.select();
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
      return textarea.value;
    };
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula();`);
  const authored = '=IFERROR([订单金额]/XLOOKUP([@序号]-1,[序号],[订单金额]),"")';
  const marked = 'IFERROR([@订单金额]/XLOOKUP([@序号]-1,[序号],[订单金额]),"")';
  const explicit = authored.replace('[订单金额]/', '[#amount]/');
  assert.equal(await evaluate(`return pasteFormula(${JSON.stringify(explicit)})`), explicit.slice(1));
  assert.equal(await evaluate(`return pasteFormula(${JSON.stringify(authored)})`), marked);
  assert.deepEqual(await evaluate(`return [...formulaDialog().querySelectorAll('[data-formula-reference-chip]')]
    .map(chip => chip.dataset.formulaReferenceChip)`), ['row', 'row', 'column', 'column']);
  await evaluate(`clickFormula('[data-formula-scope-button="row"]'); clickFormula('[data-formula-scope-choice="column"]');`);
  assert.equal(await evaluate(`return inFormula('[data-formula-expression]').value`), authored.slice(1));
  await evaluate(`document.execCommand('undo');`);
  assert.equal(await evaluate(`return inFormula('[data-formula-expression]').value`), marked);
  assert.equal(await evaluate(`return pasteFormula(${JSON.stringify(explicit)})`), explicit.slice(1));
  const byId = 'IFERROR([amount]/XLOOKUP([@serial]-1,[serial],[amount]),"")';
  assert.equal(await evaluate(`return pasteFormula(${JSON.stringify(byId)})`), marked);
  await evaluate(`clickFormula('[data-formula-confirm]');`);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), '=IFERROR([@amount]/XLOOKUP([@serial]-1,[#serial],[#amount]),"")');
  await evaluate(`
    inputValue(fieldForm().elements.formulaResultKind, 'percent');
    inputValue(fieldForm().elements.formulaPercentPrecision, '1');
    fieldForm().elements.formulaProgress.click();
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  const results = `return ['#app', '#reader'].map(root => ['a', 'b', 'third'].map(id =>
    document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));`;
  await evaluate('await reopen(); showReader();');
  assert.deepEqual(await evaluate(results), [['', '125.0%', '80.0%'], ['', '125.0%', '80.0%']]);
  assert.equal(await evaluate(`return document.querySelector('#app [data-record-row=third] td:last-child progress').value`), 80);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();`);
  await waitFor('fieldForm()');
  assert.equal(await evaluate('return fieldForm().elements.formulaPercentPrecision.value'), '1');
  assert.equal(await evaluate('return fieldForm().elements.formulaProgress.checked'), true);
  await evaluate('openFormula();');
  assert.equal(await evaluate(`return inFormula('[data-formula-expression]').value`), marked);
  await evaluate(`clickFormula('[data-formula-cancel]'); fieldForm().querySelector('[data-action=panel-cancel]').click();`);
  await evaluate(`inputValue(document.querySelector('#app [data-cell-record=b][data-cell-field=amount]'), '200');`);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); readerCleanup(); showReader();');
  assert.deepEqual(await evaluate(results), [['', '200.0%', '50.0%'], ['', '200.0%', '50.0%']]);
});

test('advanced editor pastes WPS COUNTIFS criteria as row references and saves the computed labels', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'amount').title = '月';
    table.fields.find(field => field.id === 'title').title = '客户代码';
    table.records[0].values = { title: '001', amount: 2 };
    table.records[1].values = { title: '001', amount: 1 };
    table.records.push({ id: 'other', values: { title: '1', amount: 2 } });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
    window.pasteCountifs = text => {
      const textarea = inFormula('[data-formula-expression]');
      textarea.focus();
      textarea.select();
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
      return textarea.value;
    };
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); if(formulaDialog().dataset.formulaMode === 'simple') clickFormula('[data-formula-switch]');`);
  const authored = '=IF(COUNTIFS([月],"<"&[月],[客户代码],[客户代码])=0,"新客户","")';
  const explicit = authored.replace('[客户代码])', '[#title])');
  assert.equal(await evaluate(`return pasteCountifs(${JSON.stringify(explicit)})`), explicit.slice(1));
  const marked = 'IF(COUNTIFS([月],"<"&[@月],[客户代码],[@客户代码])=0,"新客户","")';
  assert.equal(await evaluate(`return pasteCountifs(${JSON.stringify(authored)})`), marked);
  assert.deepEqual(await evaluate(`return [...formulaDialog().querySelectorAll('[data-formula-reference-chip]')]
    .map(chip => chip.dataset.formulaReferenceChip)`), ['column', 'row', 'column', 'row']);
  await evaluate(`clickFormula('[data-formula-confirm]');`);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), '=IF(COUNTIFS([#amount],"<"&[@amount],[#title],[@title])=0,"新客户","")');
  await evaluate('fieldForm().requestSubmit();');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader();');
  const values = await evaluate(`return ['#app', '#reader'].map(root => ['a', 'b', 'other'].map(id =>
    document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));`);
  assert.deepEqual(values, [['', '新客户', '新客户'], ['', '新客户', '新客户']]);
});

test('advanced editor saves reverse XLOOKUP with omitted arguments and reopens renamed cross-table references', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'title').title = '商品编号';
    table.records[0].values.title = '001';
    table.records[1].values.title = '002';
    sample.tables.push({ id:'stock', title:'库存批次', fields:[
      {id:'sku',title:'编号',type:'text'}, {id:'price',title:'单价',type:'number'},
    ], records:[{id:'old',values:{sku:'001',price:5}}, {id:'new',values:{sku:'001',price:99}}],
      views:[{id:'stock_grid',title:'表格',type:'grid'}] });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`openFormula();`);
  const authored = '=IFNA(XLOOKUP([@商品编号],库存批次![编号],库存批次![单价],,,-1),"缺货")';
  const stored = '=IFNA(XLOOKUP([@title],stock![sku],stock![price],,,-1),"缺货")';
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`
    const { applySmartDocumentOperations } = await import('/core/smart-document.js');
    sample = applySmartDocumentOperations(sample, [
      {type:'table:update',tableId:'stock',patch:{title:'历史报价'}},
      {type:'field:update',tableId:'stock',fieldId:'price',patch:{title:'成交价'}},
    ]);
    await reopen();
    showReader();
  `);
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['99', '缺货'], ['99', '缺货']]);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();`);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); inputValue(inFormula('[data-formula-search]'), 'XLOOKUP');`);
  assert.equal(await evaluate(`return inFormula('[data-formula-expression]').value`),
    'IFNA(XLOOKUP([@商品编号],历史报价![编号],历史报价![成交价],,,-1),"缺货")');
  assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), /搜索模式.*-1/s);
});

test('advanced editor saves XLOOKUP wildcard mode and updates the latest matching product', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.splice(-1, 0, {id:'keyword',title:'关键词',type:'text'});
    table.records[0].values.keyword = '红色';
    table.records[1].values.keyword = '黑色';
    sample.tables.push({id:'products',title:'商品',fields:[{id:'name',title:'名称',type:'text'}],records:[
      {id:'dress',values:{name:'红色连衣裙'}}, {id:'coat',values:{name:'蓝色外套'}}, {id:'shirt',values:{name:'红色T恤'}},
    ], views:[{id:'catalog_grid',title:'表格',type:'grid'}]});
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  const authored = '=XLOOKUP("*"&[@关键词]&"*",商品![名称],商品![名称],"无",2,-1)';
  const stored = '=XLOOKUP("*"&[@keyword]&"*",products![name],products![name],"无",2,-1)';
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  const displayed = () => evaluate(`
    return ['#app', '#reader'].map(root => ['a','b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `);
  await evaluate('showReader();');
  assert.deepEqual(await displayed(), [['红色T恤','无'], ['红色T恤','无']]);
  await evaluate(`
    const { applySmartDocumentOperations } = await import('/core/smart-document.js');
    sample = applySmartDocumentOperations(sample, [
      {type:'record:update',tableId:'products',recordId:'shirt',values:{name:'黑色T恤'}},
    ]);
    await reopen();
    showReader();
  `);
  assert.deepEqual(await displayed(), [['红色连衣裙','黑色T恤'], ['红色连衣裙','黑色T恤']]);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();`);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); inputValue(inFormula('[data-formula-search]'), 'XLOOKUP');`);
  assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), /2 为通配符/u);
});

test('advanced editor saves WPS XLOOKUP threshold formulas and recomputes reader values after a source edit', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'amount').title = '现存量';
    table.records[0].values.amount = 200;
    table.records[1].values.amount = 500;
    sample.tables.push({ id:'thresholds', title:'库存预警规则', fields:[
      {id:'minimum',title:'数字',type:'number'}, {id:'label',title:'分类',type:'text'},
    ], records:[
      {id:'urgent',values:{minimum:0,label:'告急'}}, {id:'low',values:{minimum:300,label:'偏少'}},
      {id:'normal',values:{minimum:800,label:'适中'}},
    ], views:[{id:'rules_grid',title:'表格',type:'grid'}] });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  const authored = "=XLOOKUP([@现存量],'库存预警规则'![数字],'库存预警规则'![分类],,-1)";
  const stored = '=XLOOKUP([@amount],thresholds![minimum],thresholds![label],,-1)';
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  const displayed = () => evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `);
  await evaluate('showReader();');
  assert.deepEqual(await displayed(), [['告急', '偏少'], ['告急', '偏少']]);
  await evaluate(`
    const { applySmartDocumentOperations } = await import('/core/smart-document.js');
    sample = applySmartDocumentOperations(sample, [
      {type:'record:update',tableId:'thresholds',recordId:'low',values:{minimum:550}},
    ]);
    await reopen();
    showReader();
  `);
  assert.deepEqual(await displayed(), [['告急', '告急'], ['告急', '告急']]);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();`);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); inputValue(inFormula('[data-formula-search]'), 'XLOOKUP');`);
  assert.match(await evaluate(`return inFormula('[data-formula-expression]').value`), /现存量.*库存预警规则.*,,\s*-1\)/u);
  assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), /下一个较小的值.*下一个较大的值/u);
});

test('advanced editor saves and reopens WPS binary XLOOKUP with single-column constants', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    sample.tables[0].records[0].values.amount = 7;
    sample.tables[0].records[1].values.amount = 8;
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  const authored = '=XLOOKUP([@数量],{9;7;7;2},{900;71;72;20},"无",-1,-2)';
  const stored = authored.replace('数量', 'amount');
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader();');
  assert.deepEqual(await evaluate(`return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
    document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));`),
  [['72', '71'], ['72', '71']]);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();`);
  await waitFor('fieldForm()');
  await evaluate(`openFormula(); inputValue(inFormula('[data-formula-search]'), 'XLOOKUP');`);
  assert.equal(await evaluate(`return inFormula('[data-formula-expression]').value`), authored.slice(1));
  assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), /升序数据中二分.*降序数据中二分/u);
});

test('advanced editor runs the WPS XLOOKUP text conversion in both range operands', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  const authored = `=IF(XLOOKUP([@生产单号]&"",'工序 - 一维'![生产单号]&"",'工序 - 一维'![生产单号]&"","")<>"","已配置","")`;
  const stored = '=IF(XLOOKUP([@amount]&"",steps![code]&"",steps![code]&"","")<>"","已配置","")';
  await evaluate(`
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'amount').title = '生产单号';
    table.records[0].values.amount = 123;
    table.records[1].values.amount = 124;
    sample.tables.push({ id:'steps', title:'工序 - 一维', fields:[
      {id:'code',title:'生产单号',type:'text'},
    ], records:[
      {id:'found',values:{code:'123'}}, {id:'padded',values:{code:'00124'}},
    ], views:[{id:'grid',title:'表格',type:'grid'}] });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  const displayed = () => evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child').textContent.trim()));
  `);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await displayed(), [['已配置',''], ['已配置','']]);
  await evaluate(`
    const { applySmartDocumentOperations } = await import('/core/smart-document.js');
    sample = applySmartDocumentOperations(sample, [
      {type:'table:update',tableId:'steps',patch:{title:'已配置工序'}},
      {type:'field:update',tableId:'steps',fieldId:'code',patch:{title:'单号'}},
      {type:'record:update',tableId:'steps',recordId:'padded',values:{code:'124'}},
    ]);
    await reopen(); showReader();
  `);
  assert.deepEqual(await displayed(), [['已配置','已配置'], ['已配置','已配置']]);
});

test('advanced editor pastes the bracketed WPS work-order lookup and keeps stable references after a rename', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'title').title = '工单号';
    table.records[0].values.title = 'GD202501009';
    table.records[1].values.title = '找不到';
    sample.tables.push({ id:'orders', title:'工单明细表', fields:[
      {id:'code',title:'工单号',type:'text'}, {id:'qty',title:'工单数量',type:'number'},
    ], records:[{id:'order',values:{code:'GD202501009',qty:550}}], views:[{id:'grid',title:'表格',type:'grid'}] });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  const authored = '=XLOOKUP([工单号], [工单明细表!工单号], [工单明细表!工单数量], "")';
  await evaluate(`
    openFormula();
    const input = inFormula('[data-formula-expression]');
    input.select();
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', ${JSON.stringify(authored)});
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles:true, cancelable:true }));
  `);
  assert.match(await evaluate(`return inFormula('[data-formula-expression]').value`), /\[@工单号\].*工单明细表!\[工单数量\]/u);
  assert.equal(await evaluate(`return formulaDialog().querySelectorAll('[data-formula-reference-chip="table"]').length`), 2);
  await evaluate("clickFormula('[data-formula-confirm]')");
  const stored = '=XLOOKUP([@title], orders![code], orders![qty], "")';
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  const displayed = () => evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child').textContent.trim()));
  `);
  await evaluate('showReader()');
  assert.deepEqual(await displayed(), [['550', ''], ['550', '']]);
  await evaluate(`
    const { applySmartDocumentOperations } = await import('/core/smart-document.js');
    sample = applySmartDocumentOperations(sample, [
      {type:'table:update',tableId:'orders',patch:{title:'更新后的明细'}},
      {type:'field:update',tableId:'orders',fieldId:'qty',patch:{title:'数量'}},
      {type:'record:update',tableId:'orders',recordId:'order',values:{qty:700}},
    ]);
    await reopen(); showReader();
  `);
  assert.deepEqual(await displayed(), [['700', ''], ['700', '']]);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();`);
  await waitFor('fieldForm()');
  await evaluate('openFormula()');
  assert.match(await evaluate(`return inFormula('[data-formula-expression]').value`), /\[@工单号\].*更新后的明细!\[数量\]/u);
});

test('advanced editor saves INT and MOD grouping formulas and reopens calculated boundaries', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'amount').title = '序号';
    table.fields.push({ id:'cycle', title:'组内顺序', type:'formula', formula:'[@amount]' });
    table.records[0].values.amount = 7;
    table.records[1].values.amount = 8;
    await reopen();
  `);
  for (const [fieldId, name, authored, stored, description] of [
    ['double', 'INT', '=INT(([@序号]-1)/7)+1', '=INT(([@amount]-1)/7)+1', /向下取整/],
    ['cycle', 'MOD', '=MOD([@序号]-1,7)+1', '=MOD([@amount]-1,7)+1', /余数.*除数/s],
  ]) {
    await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=${fieldId}]').click();`);
    await waitFor('fieldForm()');
    await evaluate(`
      openFormula();
      if (formulaDialog().dataset.formulaMode !== 'advanced') clickFormula('[data-formula-switch]');
      inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
      clickFormula('[data-formula-confirm]');
    `);
    assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
    await evaluate('fieldForm().requestSubmit()');
    await waitFor('!fieldForm()');
    await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=${fieldId}]').click();`);
    await waitFor('fieldForm()');
    await evaluate(`openFormula(); inputValue(inFormula('[data-formula-search]'), '${name}');`);
    assert.match(await evaluate(`return inFormula('[data-formula-help]').textContent`), description);
    await evaluate(`clickFormula('[data-formula-confirm]'); fieldForm().requestSubmit();`);
    await waitFor('!fieldForm()');
  }
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      [...document.querySelectorAll(root + ' [data-record-row=' + id + '] td')].slice(-2)
        .map(cell => cell.querySelector('.sd-cell-value').textContent.trim())));
  `), [[['1', '7'], ['2', '1']], [['1', '7'], ['2', '1']]]);
});

test('advanced editor explains INT for date fields and reopens the date-formatted result', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.records[0].values.start = '2026-11-26T00:01:37';
    table.records[1].values.start = '2026-11-27T23:58:41';
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-search]'), 'INT');
    clickFormula('[data-formula-item="function:INT"]');
  `);
  assert.match(await evaluate("return inFormula('[data-formula-help]').textContent"), /日期字段.*当天的日期序号/);
  await evaluate(`
    inputValue(inFormula('[data-formula-expression]'), '=INT([@开始日期])');
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), '=INT([@start])');
  await evaluate(`
    inputValue(fieldForm().elements.formulaResultKind, 'date');
    inputValue(fieldForm().elements.formulaDatePattern, 'YYYY-MM-DD');
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => ['a', 'b'].map(id =>
      document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));
  `), [['2026-11-26', '2026-11-27'], ['2026-11-26', '2026-11-27']]);
  await evaluate("document.querySelector('thead [data-action=field-edit][data-field-id=double]').click()");
  await waitFor('fieldForm()');
  assert.deepEqual(await evaluate(`
    openFormula();
    return [
      inFormula('[data-formula-expression]').value,
      fieldForm().elements.formulaResultKind.value,
      fieldForm().elements.formulaDatePattern.value,
    ];
  `), ['INT([@开始日期])', 'date', 'YYYY-MM-DD']);
});

test('advanced editor saves the seven-day WPS schedule with concatenated lookup columns and a blank INDEX slot', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push(
      {id:'cycle',title:'循环',type:'formula',formula:'=MOD([@amount]-1,7)+1'},
      {id:'orderId',title:'单号',type:'formula',formula:'=[@title]'},
      {id:'planned',title:'排程数量',type:'formula',formula:'=[@amount]'},
    );
    table.records = [1, 2, 7, 8, 14, 15].map((amount, index) => ({ id:'line'+index, values:{ title:'记录'+index, amount } }));
    sample.tables.push({ id:'mps',title:'MPS 二维', fields:[
      {id:'code',title:'单号',type:'text'},
      ...Array.from({length:7}, (_, i) => ({ id:'day'+(i+1), title:'T+'+(i+1), type:'text' })),
    ], records:[{id:'one',values:{code:'WK-01',day1:'300',day2:'400'}},
      {id:'two',values:{code:'WK-02',day1:'18',day7:'28'}}], views:[{id:'mps_grid',title:'表格',type:'grid'}] });
    await reopen();
  `);
  const days = Array.from({ length: 7 }, (_, index) => index + 1);
  function scheduleFormula(lookupForDay) {
    const chain = days.map(lookupForDay).reduce((earlier, lookup) => `IFNA(${earlier},${lookup})`);
    return `=--IFNA(${chain},0)`;
  }
  const plan = scheduleFormula(day => `XLOOKUP([@单号]&[@循环],'MPS 二维'![单号]&${day},'MPS 二维'![T+${day}])`);
  const storedPlan = scheduleFormula(day => `XLOOKUP([@orderId]&[@cycle],mps![code]&${day},mps![day${day}])`);
  for (const [fieldId, source, stored] of [
    ['orderId', `=IFERROR(INDEX('MPS 二维'![单号],INT(([@数量]-1)/7+1),),"")`, '=IFERROR(INDEX(mps![code],INT(([@amount]-1)/7+1),),"")'],
    ['planned', plan, storedPlan],
  ]) {
    await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=${fieldId}]').click();`);
    await waitFor('fieldForm()');
    await evaluate(`
      openFormula();
      if (formulaDialog().dataset.formulaMode !== 'advanced') clickFormula('[data-formula-switch]');
      inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(source)});
      clickFormula('[data-formula-confirm]');
    `);
    assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
    await evaluate('fieldForm().requestSubmit()');
    await waitFor('!fieldForm()');
  }
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  const expected = [['WK-01', '300'], ['WK-01', '400'], ['WK-01', '0'], ['WK-02', '18'], ['WK-02', '28'], ['', '0']];
  assert.deepEqual(await evaluate(`
    return ['#app', '#reader'].map(root => Array.from({length:6}, (_, i) =>
      [...document.querySelectorAll(root + ' [data-record-row=line' + i + '] td')].slice(-2)
        .map(cell => cell.querySelector('.sd-cell-value').textContent.trim())));
  `), [expected, expected]);
});

test('advanced editor persists WPS FIND and IFERROR text filters with omitted fallback', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.splice(-1, 0, { id: 'text', title: '文本', type: 'text' });
    table.fields.find(field => field.id === 'double').title = '名单';
    table.records[0].values.text = 'banana';
    table.records[1].values.text = 'BETA';
    table.records.push({ id: 'c', values: { title: '第三条', text: 'carrot' } },
      { id: 'd', values: { title: '第四条' } }, { id: 'e', values: { title: '第五条', text: 'dog' } });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();
  `);
  await waitFor('fieldForm()');
  const authored = '=TEXTJOIN(",",1,FILTER([文本],IFERROR(FIND("a",[文本]),),""))';
  const stored = '=TEXTJOIN(",",1,FILTER([#text],IFERROR(FIND("a",[#text]),),""))';
  await evaluate(`
    openFormula();
    inputValue(inFormula('[data-formula-expression]'), ${JSON.stringify(authored)});
    clickFormula('[data-formula-confirm]');
  `);
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  const expected = Array(5).fill('banana,carrot');
  assert.deepEqual(await evaluate(`return ['#app', '#reader'].map(root => ['a', 'b', 'c', 'd', 'e'].map(id =>
    document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()))`), [expected, expected]);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=double]').click();`);
  await waitFor('fieldForm()');
  assert.equal(await evaluate('return fieldForm().elements.formula.value'), stored);
});
