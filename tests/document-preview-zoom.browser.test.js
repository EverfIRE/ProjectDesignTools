import assert from 'node:assert/strict';
import test from 'node:test';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('attachment zoom preserves document width, increases scrollable bounds and keeps the reading center', {
  skip:!executable, timeout:60000,
}, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url:host.url });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten:true });
  const evaluate = async body => {
    const result = await cdp.send('Runtime.evaluate', { expression:`(async()=>{${body}})()`, awaitPromise:true, returnByValue:true }, sessionId);
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  for (let attempts = 0; !await evaluate('return location.href.startsWith("http:")'); attempts++) {
    assert.ok(attempts < 60, 'test document loaded');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  const result = await evaluate(`
    const { bindDocumentPreviewZoom } = await import('/document-preview-zoom.js');
    const viewport = document.createElement('div'), frame = document.createElement('div');
    viewport.style.cssText = 'width:280px;height:200px;padding:12px;border:2px solid;overflow:auto;scrollbar-gutter:stable';
    frame.style.cssText = 'margin-inline:auto;box-sizing:border-box';
    const page = document.createElement('article');
    page.style.cssText = 'width:100%;height:580px;font:16px/1.5 sans-serif';
    page.textContent = '合成文档预览正文 '.repeat(90);
    frame.append(page);
    viewport.append(frame);
    document.body.append(viewport);
    let allowed = true, positioned = 0;
    const states = [];
    const zoom = bindDocumentPreviewZoom(frame, viewport, { canRead:() => allowed, position:() => positioned++, onChange:state => states.push(state) });
    const point = () => {
      const bounds = viewport.getBoundingClientRect(), box = frame.getBoundingClientRect();
      const scale = zoom.getState().percent / 100;
      return [(bounds.left + viewport.clientLeft + viewport.clientWidth / 2 - box.left) / scale,
        (bounds.top + viewport.clientTop + viewport.clientHeight / 2 - box.top) / scale];
    };
    const initial = { width:frame.offsetWidth, pageWidth:page.offsetWidth, scroll:[viewport.scrollWidth, viewport.scrollHeight] };
    zoom.zoomByStep(1);
    viewport.scrollLeft = 30;
    viewport.scrollTop = 155;
    const before = point();
    zoom.zoomByStep(1);
    const after = point();
    const enlarged = { width:frame.offsetWidth, pageWidth:page.offsetWidth, scroll:[viewport.scrollWidth, viewport.scrollHeight] };
    viewport.style.width = '400px';
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const resized = { width:frame.offsetWidth, contentWidth:viewport.clientWidth-24, percent:zoom.getState().percent };
    page.replaceChildren('翻页后内容');
    const retained = zoom.getState().percent;
    for (let steps = 0; steps < 10; steps++) zoom.zoomByStep(1);
    const max = zoom.getState();
    for (let steps = 0; steps < 10; steps++) zoom.zoomByStep(-1);
    const min = zoom.getState();
    const shrunk = frame.getBoundingClientRect().width;
    allowed = false;
    const denied = zoom.reset();
    const deniedPercent = zoom.getState().percent;
    allowed = true;
    const reset = zoom.reset();
    const restored = { width:frame.getBoundingClientRect().width, percent:zoom.getState().percent };
    zoom.dispose();
    viewport.style.width = '460px';
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const disposed = { styleWidth:frame.style.width, styleZoom:frame.style.zoom, changed:zoom.zoomByStep(1) };
    return { initial, before, after, enlarged, resized, retained, max, min, shrunk, denied, deniedPercent, reset, restored, disposed, states, positioned };
  `);
  assert.equal(result.enlarged.width, result.initial.width);
  assert.equal(result.enlarged.pageWidth, result.initial.pageWidth);
  assert.ok(result.enlarged.scroll.every((extent, index) => extent > result.initial.scroll[index] * 1.35));
  assert.ok(result.after.every((distance, index) => Math.abs(distance - result.before[index]) < 1.5), JSON.stringify({ before:result.before, after:result.after }));
  assert.equal(result.resized.width, result.resized.contentWidth);
  assert.equal(result.resized.percent, 150);
  assert.equal(result.retained, 150);
  assert.deepEqual(result.max, { percent:200, canZoomIn:false, canZoomOut:true });
  assert.deepEqual(result.min, { percent:50, canZoomIn:true, canZoomOut:false });
  assert.equal(result.denied, false);
  assert.equal(result.deniedPercent, 50);
  assert.equal(result.reset, true);
  assert.equal(result.restored.percent, 100);
  assert.ok(Math.abs(result.shrunk * 2 - result.restored.width) < 1.5);
  assert.deepEqual(result.disposed, { styleWidth:'', styleZoom:'', changed:false });
  assert.deepEqual(result.states.map(state => state.percent), [100, 125, 150, 175, 200, 175, 150, 125, 100, 75, 50, 100]);
  assert.equal(result.positioned, 11);
});
