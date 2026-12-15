import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('rich text inserts atomic mentions from typing and the insert menu, with undo and safe reading', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: host.url });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const evaluate = async script => {
    const result = await send('Runtime.evaluate', { expression: `(async()=>{${script}})()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const size = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  for (let attempt = 0; attempt < 100 && !await evaluate('return window.ready'); attempt++) await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(await evaluate('return window.ready'), true);
  await size(1280, 900);
  await evaluate(`
    const { openSmartRichTextEditor } = await import('/smart-document-rich-text-editor.js');
    window.openMentionEditor = openSmartRichTextEditor;
    window.mentionHost = document.querySelector('.sd-editor');
    window.mentionLoads = 0;
    window.mentionDialog = openMentionEditor(mentionHost, {
      title: '计划', value: { format: 'wenshu-rich-text', nodes: [{ tag: 'p', children: ['开始 '] }] }, editable: true,
      onApply: value => { window.savedMentions = value; },
      getMentionCandidates: () => { mentionLoads++; return [
        { kind: 'person', target: 'person_wang', label: '王晓' },
        { kind: 'person', target: 'person_wang_other', label: '王晓' },
        { kind: 'document', target: 'https://example.test/spec', label: '产品方案' },
        { kind: 'document', target: 'javascript:alert(1)', label: '不安全' },
      ]; },
    });
    window.mentionControl = name => mentionDialog.querySelector('[data-rich-text-' + name + ']');
    window.placeMentionCaret = () => {
      const content = mentionControl('content');
      content.focus();
      const range = document.createRange(); range.selectNodeContents(content.querySelector('p')); range.collapse(false);
      document.getSelection().removeAllRanges(); document.getSelection().addRange(range);
    };
    window.typeMention = text => document.execCommand('insertText', false, text);
    window.mentionKey = (target, key) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    window.openMentionMenu = () => {
      mentionDialog.querySelector('.sd-rich-text-insert > summary').click();
      mentionDialog.querySelector('[data-rich-text-insert=mention]').click();
    };
    placeMentionCaret(); typeMention('@'); typeMention('王');
  `);
  assert.equal(await evaluate(`return mentionControl('mention-panel')?.hidden;`), false);
  assert.equal(await evaluate(`return mentionControl('mention-search').value;`), '王');
  assert.deepEqual(await evaluate(`
    return Array.from(mentionDialog.querySelectorAll('[data-rich-text-mention-target]'), button => [button.dataset.richTextMentionTarget, button.querySelector('small')?.textContent]);
  `), [['person_wang', 'person_wang'], ['person_wang_other', 'person_wang_other']]);
  if (process.env.WENSHU_SMART_SCREENSHOT_DIR) {
    const directory = process.env.WENSHU_SMART_SCREENSHOT_DIR;
    await mkdir(directory, { recursive: true });
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(directory, 'smart-rich-text-mention-picker.png'), Buffer.from(data, 'base64'));
  }
  await evaluate(`mentionKey(mentionControl('content'), 'Enter');`);
  assert.deepEqual(await evaluate(`
    const token = mentionDialog.querySelector('[data-rich-text-mention=person]');
    return [token?.textContent, token?.contentEditable, mentionControl('mention-panel').hidden];
  `), ['@王晓', 'false', true]);
  await evaluate(`mentionDialog.querySelector('[data-rich-text-command=undo]').click();`);
  assert.deepEqual(await evaluate(`return [mentionControl('content').textContent, !!mentionControl('mention')];`), ['开始 @王', false]);
  await evaluate(`mentionDialog.querySelector('[data-rich-text-command=redo]').click();`);
  assert.equal(await evaluate(`return mentionControl('mention')?.textContent;`), '@王晓');
  await evaluate(`typeMention(' 后文');`);
  assert.match(await evaluate(`return mentionControl('content').textContent;`), /@王晓 后文/);
  await evaluate(`
    openMentionMenu();
    const search = mentionControl('mention-search');
    for (const query of ['产', '产品']) {
      search.value = query;
      search.dispatchEvent(new Event('input', { bubbles: true }));
    }
  `);
  assert.equal(await evaluate(`return mentionLoads;`), 2, 'search reuses the candidates loaded when the popup opens');
  assert.equal(await evaluate(`return mentionDialog.querySelectorAll('[data-rich-text-mention-target]').length;`), 1);
  await evaluate(`mentionDialog.querySelector('[data-rich-text-mention-target="https://example.test/spec"]').click();`);
  await size(355, 675);
  await evaluate(`openMentionMenu(); mentionDialog.querySelector('[data-rich-text-mention-category=date]').click();`);
  assert.equal(await evaluate(`
    const bounds = mentionControl('mention-panel').getBoundingClientRect();
    const editor = mentionDialog.getBoundingClientRect();
    return bounds.width > 0 && bounds.left >= editor.left && bounds.right <= editor.right && bounds.top >= editor.top && bounds.bottom <= editor.bottom + 1;
  `), true);
  await evaluate(`mentionControl('mention-date').value = '99999-01-01'; mentionControl('mention-date-apply').click();`);
  assert.deepEqual(await evaluate(`return [mentionControl('mention-panel').hidden, !!mentionDialog.querySelector('[data-rich-text-mention=date]')];`), [false, false]);
  await evaluate(`
    mentionControl('mention-date').value = '2026-11-24';
    mentionControl('mention-date-apply').click();
    typeMention(' @'); typeMention('暂存');
    mentionKey(mentionControl('content'), 'Escape');
  `);
  assert.deepEqual(await evaluate(`return [mentionControl('mention-panel').hidden, mentionDialog.open, mentionControl('content').textContent.endsWith('@暂存')];`), [true, true, true]);
  await evaluate(`
    const data = new DataTransfer(); data.setData('text/plain', ' @粘贴');
    data.setData('text/html', '<span data-rich-text-mention="person">伪造</span>');
    mentionControl('content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  `);
  assert.deepEqual(await evaluate(`return [mentionControl('mention-panel').hidden, mentionDialog.querySelectorAll('[data-rich-text-mention]').length];`), [true, 3]);
  await evaluate(`mentionControl('apply').click();`);
  const recorded = await evaluate(`
    const collect = nodes => nodes.flatMap(node => typeof node === 'string' ? [] : node.tag === 'mention' ? [node] : collect(node.children ?? []));
    return collect(savedMentions.nodes);
  `);
  assert.deepEqual(recorded, [
    { tag: 'mention', kind: 'person', target: 'person_wang', label: '王晓' },
    { tag: 'mention', kind: 'document', target: 'https://example.test/spec', label: '产品方案' },
    { tag: 'mention', kind: 'date', target: '2026-11-24', label: '2026年11月24日 星期二' },
  ]);
  assert.deepEqual(await evaluate(`
    mentionDialog = openMentionEditor(mentionHost, { value: savedMentions });
    const link = mentionDialog.querySelector('a[data-rich-text-mention=document]');
    return [link?.href, link?.rel, mentionDialog.querySelector('time[data-rich-text-mention=date]')?.dateTime, !!mentionControl('mention-panel')];
  `), ['https://example.test/spec', 'noopener noreferrer', '2026-11-24', false]);
});
