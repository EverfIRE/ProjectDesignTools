import test from 'node:test';
import assert from 'node:assert/strict';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('print text editor inserts searched variables and commits only on completion', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: host.url });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const evaluate = async script => {
    const result = await cdp.send('Runtime.evaluate', { expression: `(async()=>{${script}})()`, awaitPromise: true, returnByValue: true }, sessionId);
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  for (let attempt = 0; attempt < 100 && !await evaluate('return window.ready'); attempt++) await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(await evaluate('return window.ready'), true);
  assert.equal(await evaluate(`
    const {openSmartRichTextEditor} = await import('/smart-document-rich-text-editor.js');
    window.printEdits = [];
    window.openPrintText = value => {
      window.textDialog = openSmartRichTextEditor(document.querySelector('#app'), {
        title: '文字打印模板', editable: true,
        value: value ?? {format: 'wenshu-print-text', nodes: [
          {tag: 'p', children: ['甲乙']},
          {tag: 'table', children: [{tag: 'tbody', children: [{tag: 'tr', children: [{tag: 'td', children: ['明细']}]}]}]},
        ]},
        printTemplate: {fields: [
          {id:'title', label:'项目名称'},
          {id:'lines', label:'关联事项', detailFields:[{id:'cost', label:'工时'}]},
          {id:'other', label:'补充事项', detailFields:[{id:'cost', label:'补充工时'}]},
        ]},
        onApply(next) { printEdits.push(next); },
      });
      window.body = textDialog.querySelector('[data-rich-text-content]');
      window.move = (node, offset) => {
        body.focus();
        const range = document.createRange();
        range.setStart(node, offset); range.collapse(true);
        document.getSelection().removeAllRanges(); document.getSelection().addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
      };
      window.control = attr => textDialog.querySelector('[data-print-text-' + attr + ']');
      window.option = (kind, id) => [...textDialog.querySelectorAll('[data-print-text-option]')]
        .find(node => node.dataset.printTextOption === kind && (!id || node.dataset.fieldId === id));
    };
    openPrintText();
    return !!control('search');
  `), true);
  assert.deepEqual(await evaluate(`
    move(body.firstElementChild.firstChild, 1);
    const search = control('search'); search.focus(); search.value = '名称';
    search.dispatchEvent(new Event('input', {bubbles: true}));
    const narrowed = !option('field', 'lines');
    option('field', 'title').click();
    textDialog.querySelector('[data-rich-text-command=undo]').click();
    const undone = body.firstElementChild.textContent === '甲乙';
    textDialog.querySelector('[data-rich-text-command=redo]').click();
    const redone = body.firstElementChild.textContent === '甲项目名称乙';
    search.value = ''; search.dispatchEvent(new Event('input', {bubbles: true}));
    move(body.firstElementChild, body.firstElementChild.childNodes.length);
    option('currentDate').click();
    option('currentUser').click();
    const localOnly = printEdits.length === 0 && persisted.length === 0;
    textDialog.querySelector('[data-rich-text-apply]').click();
    return {narrowed, undone, redone, localOnly, result: printEdits[0].nodes[0]};
  `), { narrowed: true, undone: true, redone: true, localOnly: true, result: { tag: 'p', children: [
    '甲', { tag: 'printVariable', kind: 'field', fieldId: 'title', label: '项目名称' }, '乙',
    { tag: 'printVariable', kind: 'currentDate' }, { tag: 'printVariable', kind: 'currentUser' },
  ] } });
  assert.deepEqual(await evaluate(`
    openPrintText();
    const cell = body.querySelector('td');
    move(cell.firstChild, 2);
    control('expand').click();
    const blockedOutside = option('detailField', 'cost').disabled;
    control('binding').value = 'lines';
    control('binding').dispatchEvent(new Event('change', {bubbles: true}));
    option('detailField', 'cost').click();
    option('detailOrdinal').click();
    textDialog.querySelector('[data-rich-text-apply]').click();
    const row = printEdits[1].nodes[1].children[0].children[0];
    return {blockedOutside, link: row.printRepeatLink, content: row.children[0].children};
  `), { blockedOutside: true, link: 'lines', content: ['明细', { tag: 'printVariable', kind: 'detailField', fieldId: 'cost', label: '工时' }, { tag: 'printVariable', kind: 'detailOrdinal' }] });
  assert.deepEqual(await evaluate(`
    openPrintText(printEdits[1]);
    move(body.querySelector('td').firstChild, 2);
    const source = control('binding');
    source.value = 'other';
    source.dispatchEvent(new Event('change', {bubbles: true}));
    const tokenSelector = '[data-print-text-variable="detailField"]';
    const marked = body.querySelector(tokenSelector).hasAttribute('data-print-text-detached');
    body.dispatchEvent(new KeyboardEvent('keydown', {key:'z',ctrlKey:true,bubbles:true,cancelable:true}));
    const restored = body.querySelector('tr').dataset.printRepeatLink === 'lines';
    body.dispatchEvent(new KeyboardEvent('keydown', {key:'z',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}));
    const redone = body.querySelector('tr').dataset.printRepeatLink === 'other';
    body.querySelector(tokenSelector).click();
    if (!textDialog.querySelector('[data-print-repeat-toggle=other]').matches('[aria-expanded=true]')) {
      textDialog.querySelector('[data-print-repeat-toggle=other]').click();
    }
    textDialog.querySelector('[data-print-text-option=detailField]:not(:disabled)').click();
    textDialog.querySelector('[data-rich-text-apply]').click();
    const row = printEdits[2].nodes[1].children[0].children[0];
    return {marked, restored, redone, link: row.printRepeatLink, content: row.children[0].children};
  `), { marked: true, restored: true, redone: true, link: 'other', content: ['明细',
    { tag: 'printVariable', kind: 'detailField', fieldId: 'cost', label: '补充工时' },
    { tag: 'printVariable', kind: 'removedField', label: '明细数据序号' },
  ] });
  assert.deepEqual(await evaluate(`
    openPrintText();
    move(body.firstElementChild.firstChild, 1);
    const fontSize = textDialog.querySelector('[data-rich-text-font-size]');
    const lineHeight = control('line-height');
    fontSize.value = '21';
    fontSize.dispatchEvent(new Event('change', {bubbles: true}));
    lineHeight.value = '1.5';
    lineHeight.dispatchEvent(new Event('change', {bubbles: true}));
    textDialog.querySelector('[data-rich-text-apply]').click();
    return printEdits[3].nodes[0];
  `), { tag: 'p', children: ['甲乙'], fontSize: 21, lineHeight: 1.5 });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 680, deviceScaleFactor: 1, mobile: false }, sessionId);
  assert.deepEqual(await evaluate(`
    openPrintText();
    const search = control('search');
    const toggle = control('toggle');
    const panel = search.closest('aside');
    const rect = panel.getBoundingClientRect();
    const panelFits = rect.top >= body.getBoundingClientRect().top && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
    control('hide').click();
    const collapsible = !panel.getClientRects().length && toggle.getAttribute('aria-expanded') === 'false';
    toggle.click();
    const reopened = !!panel.getClientRects().length && document.activeElement === search;
    option('currentDate').click();
    textDialog.querySelector('[data-rich-text-discard]').click();
    return {panelFits, collapsible, reopened, count: printEdits.length, persisted: persisted.length, closed: !textDialog.open};
  `), { panelFits: true, collapsible: true, reopened: true, count: 4, persisted: 0, closed: true });
});
