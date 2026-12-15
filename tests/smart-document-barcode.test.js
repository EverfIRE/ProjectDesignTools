import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations, createSmartDocument, normalizeSmartDocument } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { parseSmartInput } from '../public/smart-document-editor-state.js';
import { planFieldBatch } from '../public/smart-document-batch.js';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const barcode = { id: 'code', title: '物料条码', type: 'barcode' };

function fixture(field = barcode) {
  const source = createSmartDocument();
  const table = source.tables[0];
  table.fields.push(field, { id: 'echo', title: '条码内容', type: 'formula', formula: '[code]' });
  table.records = [{ id: 'a', values: { code: '000123' } }, { id: 'b', values: { code: '123' } }];
  return source;
}

test('barcode cells preserve exact text for direct editing, filters and formulas', () => {
  const source = normalizeSmartDocument(fixture());
  const filtered = projectSmartTable(source, { options: { filters: [{ fieldId: 'code', operator: 'eq', value: '000123' }] } });
  assert.deepEqual(filtered.records.map(record => [record.id, record.values.code, record.values.echo]), [['a', '000123', '000123']]);
  assert.equal(parseSmartInput(barcode, ' 000123\r\n示例 '), ' 000123\r\n示例 ');
  assert.equal(parseSmartInput(barcode, ''), null);
  assert.throws(() => parseSmartInput(barcode, 123), /条码.*文本/);
  for (const value of [123, true, ['000123'], { text: '000123' }]) {
    const invalid = fixture();
    invalid.tables[0].records[0].values.code = value;
    assert.throws(() => normalizeSmartDocument(invalid), /条码.*文本/);
  }
});

test('scan-only updates preserve existing data and reject manually supplied editor values', () => {
  const source = fixture(), tableId = source.tables[0].id;
  const update = patch => ({ type: 'field:update', tableId, fieldId: barcode.id, patch });
  const updated = applySmartDocumentOperations(source, [update({ barcodeScanOnly: true })]);
  const field = updated.tables[0].fields.find(item => item.id === barcode.id);
  assert.equal(field.barcodeScanOnly, true);
  assert.equal(updated.tables[0].records[0].values.code, '000123');
  assert.throws(() => parseSmartInput(field, '000123'), /扫码录入/);
  assert.throws(() => planFieldBatch({ document: updated, table: updated.tables[0], view: updated.tables[0].views[0] }, barcode.id, '""'), /可写入/);
  assert.throws(() => applySmartDocumentOperations(source, [update({ barcodeScanOnly: 'true' })]), /布尔值/);
  const converted = applySmartDocumentOperations(updated, [update({ type: 'text' })]);
  assert.equal(converted.tables[0].fields.find(item => item.id === barcode.id).barcodeScanOnly, undefined);
  assert.equal(converted.tables[0].records[0].values.code, '000123');
});

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
test('barcode settings, offline image recognition and QR generation work in grid, details and form', { skip: !executable, timeout: 60000 }, async t => {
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
  async function waitFor(code) {
    for (let tries = 0; tries < 100; tries++) {
      if (await evaluate(`return Boolean(${code})`)) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`Timed out waiting for ${code}`);
  }
  await cdp.send('Page.navigate', { url: host.url }, sessionId);
  await waitFor('window.ready');
  await evaluate(`
    window.q = (selector, root = document) => root.querySelector(selector);
    window.settings = () => q('[data-panel-form]');
    q('[data-action=field-add]').click();
  `);
  await waitFor('settings()');
  await evaluate(`q('[data-field-type-toggle]', settings()).click()`);
  assert.equal(await evaluate(`return q('[data-choose-type=barcode]')?.closest('[data-type-group]').querySelector('h4').textContent`), '业务');
  assert.deepEqual(await evaluate(`
    q('[data-choose-type=barcode]', settings()).click();
    const form = settings();
    const checkbox = form.elements.barcodeScanOnly;
    return [checkbox.checked, checkbox.closest('label').textContent.trim(), q('[data-default-setting]', form).hidden];
  `), [false, '仅可通过移动端扫码录入', true]);
  await evaluate(`settings().elements.title.value = '物料条码';settings().requestSubmit();`);
  await waitFor('!settings()');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`
    window.code = sample.tables[0].fields.find(field => field.type === 'barcode');
    window.barcodeControl = (scope = '[data-record-row=a]') => q(scope + ' [data-barcode-value]').closest('[data-barcode-control]');
    window.enter = (input, value) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles:true })); };
    enter(q('[data-barcode-value]', barcodeControl()), '000123 测试');
  `);
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate('return sample.tables[0].records[0].values[code.id]'), '000123 测试');
  await evaluate(`q('[data-barcode-generate]', barcodeControl()).click()`);
  await waitFor('q("[data-barcode-qr] canvas")?.width > 0 && q("[data-barcode-qr] [download]")?.href.startsWith("data:image/png")');
  await evaluate(`
    window.qrImage = q('[data-barcode-qr] [download]').href;
    q('[data-barcode-dialog-close]').click();
    window.sendBarcodeImage = async (image, name = 'barcode.png') => {
      const input = q('[data-barcode-image]');
      const transfer = new DataTransfer();
      transfer.items.add(new File([image], name, {type:'image/png'}));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', {bubbles:true}));
    };
    window.scanQr = async (scope) => {
      q('[data-barcode-scan]', barcodeControl(scope)).click();
      await sendBarcodeImage(await (await fetch(qrImage)).blob());
    };
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
  `);
  await evaluate(`await scanQr('[data-record-row=b]')`);
  await waitFor(`q('[data-barcode-value]', barcodeControl('[data-record-row=b]')).value === '000123 测试'`);
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate('return sample.tables[0].records[1].values[code.id]'), '000123 测试');

  await evaluate(`
    q('[data-record-row=a] [data-action=record-menu]').click();
    q('[data-action=record-detail]', settings()).click();
  `);
  await waitFor('q(".sd-record-detail [data-barcode-scan]")');
  assert.equal(await evaluate(`return q('[data-barcode-value]', barcodeControl('.sd-record-detail')).readOnly`), false);
  await evaluate(`
    q('[data-barcode-scan]', barcodeControl('.sd-record-detail')).click();
    await sendBarcodeImage('invalid PNG');
  `);
  await waitFor(`q('[data-barcode-status]')?.textContent.includes('无法读取')`);
  assert.equal(await evaluate(`return editor.isDirty()`), false);
  await evaluate(`
    // Code 39 *A1*: start/stop sentinel, A and 1 use fixed nine-element patterns.
    const canvas = document.createElement('canvas');
    canvas.width = 270; canvas.height = 100;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white'; ctx.fillRect(0,0,270,100);
    ctx.fillStyle = 'black';
    let x = 36;
    for (const pattern of [0x094, 0x109, 0x121, 0x094]) {
      for (let bit=8; bit>=0; bit--) {
        const width = (pattern & (1 << bit)) ? 9 : 3;
        if (bit % 2 === 0) ctx.fillRect(x,10,width,80);
        x += width;
      }
      x += 3;
    }
    await sendBarcodeImage(await new Promise(resolve => canvas.toBlob(resolve)));
  `);
  await waitFor(`q('[data-barcode-value]', barcodeControl('.sd-record-detail')).value === 'A1'`);
  assert.equal(await evaluate(`return await editor.save()`), true);
  assert.equal(await evaluate(`return sample.tables[0].records[0].values[code.id]`), 'A1');

  await evaluate(`q('thead [data-action=field-edit][data-field-id='+code.id+']').click()`);
  await waitFor('settings()');
  await evaluate(`settings().elements.barcodeScanOnly.checked = true; settings().requestSubmit()`);
  await waitFor('!settings()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate('return sample.tables[0].fields.find(field => field.id === code.id).barcodeScanOnly'), true);
  assert.equal(await evaluate(`return q('[data-barcode-value]', barcodeControl()).readOnly`), true);
  assert.deepEqual(await evaluate(`
    q('[data-barcode-scan]', barcodeControl()).click();
    const result = [q('[data-barcode-camera]').disabled, !!q('[data-barcode-image]'), q('[data-barcode-status]').textContent];
    q('[data-barcode-dialog-close]').click();
    return result;
  `), [true, false, '此字段仅可通过移动端扫码录入']);
  await evaluate(`
    const transfer = new DataTransfer();
    transfer.setData('text/plain', '987654\t');
    q('[data-barcode-value]', barcodeControl()).dispatchEvent(new ClipboardEvent('paste', {clipboardData:transfer, bubbles:true, cancelable:true}));
  `);
  await waitFor(`settings()?.textContent.includes('仅可通过移动端扫码录入')`);
  await evaluate(`q('[data-action=panel-cancel]', settings()).click()`);
  await waitFor('!settings()');
  assert.equal(await evaluate(`return q('[data-barcode-value]', barcodeControl()).value`), 'A1');

  await evaluate(`
    Object.defineProperty(navigator, 'userAgentData', { value: { mobile: true }, configurable: true });
    const image = new Image(); image.src = qrImage; await image.decode();
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => {
      const canvas = document.createElement('canvas');
      canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext('2d');
      const stream = canvas.captureStream(10);
      const timer = setInterval(() => {
        if (stream.getVideoTracks()[0].readyState === 'ended') clearInterval(timer);
        else context.drawImage(image, 0, 0);
      }, 40);
      window.cameraStream = stream;
      return stream;
    } }, configurable: true });
    window.scanCamera = (scope) => {
      q('[data-barcode-scan]', barcodeControl(scope)).click();
      const camera = q('[data-barcode-camera]');
      if (camera.disabled || q('[data-barcode-image]')) throw Error('Incorrect mobile scan-only controls');
      camera.click();
    };
    scanCamera('[data-record-row=a]');
  `);
  await waitFor(`q('[data-barcode-value]', barcodeControl()).value === '000123 测试'`);
  assert.equal(await evaluate(`return cameraStream.getVideoTracks()[0].readyState`), 'ended');
  assert.equal(await evaluate(`return await editor.save()`), true);
  assert.equal(await evaluate(`return sample.tables[0].records[0].values[code.id]`), '000123 测试');

  await evaluate(`q('[data-select-view=form]').click()`);
  await waitFor('q("[data-record-form] [data-barcode-scan]")');
  await evaluate(`
    enter(q('[data-form-field=title]'), '表单扫码');
    scanCamera('[data-record-form]');
  `);
  await waitFor(`q('[data-barcode-value]', barcodeControl('[data-record-form]')).value === '000123 测试'`);
  await evaluate(`q('[data-record-form]').requestSubmit()`);
  await waitFor(`q('[data-form-field=title]').value === ''`);
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate('return sample.tables[0].records.at(-1).values[code.id]'), '000123 测试');

  await evaluate(`q('[data-select-view=grid]').click()`);
  await waitFor('q("[data-record-row=a] [data-barcode-scan]")');
  await evaluate(`
    const canvas = document.createElement('canvas');
    window.cameraStream = canvas.captureStream();
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => cameraStream }, configurable: true });
    q('[data-barcode-scan]', barcodeControl()).click();
    q('[data-barcode-camera]').click();
  `);
  await waitFor(`q('.sd-barcode-dialog video')?.srcObject === cameraStream`);
  await evaluate(`
    editor.setEditable(false);
  `);
  assert.deepEqual(await evaluate(`return [!!q('[data-barcode-image]'), !!q('#app [data-barcode-scan]'), editor.isDirty(), cameraStream.getVideoTracks()[0].readyState]`), [false, false, false, 'ended']);
  await evaluate('showReader()');
  assert.equal(await evaluate(`return q('#reader [data-record-row=a] [data-barcode-readonly]').textContent`), '000123 测试');
});
