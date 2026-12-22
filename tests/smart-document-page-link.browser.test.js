import test from 'node:test';
import assert from 'node:assert/strict';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('Chrome 可搜索并多选当前工程页面，标签保留安全页面入口', { skip: !executable }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: host.url });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, args = {}) => cdp.send(method, args, sessionId);
  const run = async expression => {
    const response = await send('Runtime.evaluate', { expression: `(async () => (${expression}))()`, awaitPromise: true, returnByValue: true });
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
    return response.result.value;
  };
  for (let i = 0; i < 100 && !await run('window.ready'); i++) await new Promise(resolve => setTimeout(resolve, 25));
  await run(`(() => {
    window.sample.tables[0].fields.push({id:'related',title:'关联页面',type:'pageLink'});
    window.sample.tables[0].records[0].values.related=[];
    window.reopen(true,{getPageLinks:()=>[
      {id:'p1',title:'方案',path:'首页 / 方案',href:'#/page/p1',available:true},
      {id:'p2',title:'测试',path:'首页 / 测试',href:'#/page/p2',available:true}
    ]});
  })()`);
  for (let i = 0; i < 100 && !await run('document.querySelector(`[data-page-link-picker="related"]`)'); i++) await new Promise(resolve => setTimeout(resolve, 25));
  await run('document.querySelector(`[data-page-link-picker="related"]`).click()');
  assert.equal(await run('Boolean(document.querySelector(`[data-page-link-option="p2"]`))'), true);
  await run('(() => { document.querySelector(`[data-page-link-option="p2"]`).click(); document.querySelector(`[data-page-link-submit]`).click(); })()');
  for (let i = 0; i < 100 && !await run('document.querySelector(`[data-page-id="p2"]`)'); i++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(await run('document.querySelector(`[data-page-id="p2"]`).getAttribute("href")'), '#/page/p2');
  await run('document.querySelector(`[data-page-id="p2"]`).click()');
  assert.equal(await run('location.hash'), '#/page/p2');
  assert.equal(await run('Boolean(document.querySelector(`[data-page-link-picker="related"]`))'), true);
});
