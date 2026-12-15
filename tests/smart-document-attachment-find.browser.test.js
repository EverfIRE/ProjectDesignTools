import assert from 'node:assert/strict';
import test from 'node:test';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('document search visits hidden pages, jumps to a matching page and releases highlights', {
  skip: !executable, timeout: 60000,
}, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: host.url });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const evaluate = async body => {
    const result = await cdp.send('Runtime.evaluate', {
      expression: `(async()=>{${body}})()`, returnByValue: true, awaitPromise: true,
    }, sessionId);
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  for (let attempts = 0; !await evaluate('return location.href.startsWith("http:")'); attempts++) {
    assert.ok(attempts < 60, 'test document loaded');
    await new Promise(resolve => setTimeout(resolve, 25));
  }

  const observed = await evaluate(`
    const { bindSmartRichTextFind } = await import('/smart-document-rich-text-find.js');
    const dialog = document.createElement('section');
    dialog.innerHTML = \`<button type="button" data-rich-text-find-toggle>查找</button>
      <div data-rich-text-find-panel hidden>
        <input type="search" data-rich-text-find-query>
        <output data-rich-text-find-count></output>
        <button type="button" data-rich-text-find-prev>上一个</button>
        <button type="button" data-rich-text-find-next>下一个</button>
        <button type="button" data-rich-text-find-close>关闭</button>
      </div>
      <div><article>
        <section data-docx-page="0"><p>al<strong>pha</strong></p></section>
        <section data-docx-page="1" hidden><p>alpha alpha</p></section>
      </article></div>\`;
    document.body.append(dialog);
    const content = dialog.querySelector('article');
    const pages = [...content.children];
    const initial = content.textContent;
    const transitions = [];
    const controls = bindSmartRichTextFind(dialog, content, {
      roots: pages,
      beforeReveal(range) {
        const page = range.startContainer.parentElement.closest('[data-docx-page]');
        for (const candidate of pages) candidate.hidden = candidate !== page;
      },
      maxMatches: 2,
      onToggle: open => transitions.push(open),
    });
    const query = dialog.querySelector('input');
    const position = dialog.querySelector('output');
    const show = () => ({ count: position.textContent, page: pages.findIndex(page => !page.hidden),
      text: [...CSS.highlights.get('wenshu-rich-find-current') ?? []].map(range => range.toString()) });
    controls.open();
    query.value = 'ALPHA';
    query.dispatchEvent(new Event('input'));
    const first = show();
    dialog.querySelector('[data-rich-text-find-next]').click();
    const second = show();
    controls.close(false);
    return { first, second, transitions, textIntact: initial === content.textContent,
      released: !CSS.highlights.has('wenshu-rich-find-current') && !CSS.highlights.has('wenshu-rich-find-match') };
  `);
  assert.deepEqual(observed, {
    first: { count: '1 / 2+', page: 0, text: ['alpha'] },
    second: { count: '2 / 2+', page: 1, text: ['alpha'] },
    transitions: [true, false], textIntact: true, released: true,
  });
});
