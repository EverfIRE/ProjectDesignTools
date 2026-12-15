import test from 'node:test';
import assert from 'node:assert/strict';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

async function openPicker(t) {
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
  await cdp.send('Page.navigate', { url: host.url }, sessionId);
  for (let tries = 0; tries < 100 && !await evaluate('return Boolean(document.querySelector("#app"))'); tries++) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  await evaluate(`
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = '/smart-document-time-picker.css';
    const styleReady = new Promise((resolve, reject) => { style.onload = resolve; style.onerror = reject; });
    const { bindSmartTimePicker } = await import('/smart-document-time-picker.js');
    document.head.append(style);
    await styleReady;
    const fixture = document.createElement('div');
    fixture.innerHTML = '<div data-smart-time style="position:fixed;bottom:12px;right:12px;width:140px">'
      + '<input type="time" step="1"><button type="button" data-time-picker-open aria-label="选择时间">时间</button></div>';
    document.body.append(fixture);
    window.timeWrapper = fixture.firstElementChild;
    window.timeInput = fixture.querySelector('input');
    window.timeTrigger = fixture.querySelector('button');
    window.inputValues = [];
    window.canEditTime = true;
    window.timePicker = bindSmartTimePicker(fixture, { canEdit: () => canEditTime });
    fixture.addEventListener('input', event => { if (event.target === timeInput) inputValues.push(timeInput.value); });
    window.openTime = (format, value) => {
      timeWrapper.dataset.timeFormat = format;
      if (value !== undefined) timeInput.value = value;
      timeTrigger.click();
    };
    window.activeParts = () => [...document.querySelectorAll('.sd-time-picker [data-time-picker-part]')]
      .map(part => [part.dataset.timePickerPart, part.querySelector('[aria-pressed=true]').textContent]);
    window.pickTime = (part, text) => [...document.querySelectorAll('[data-time-picker-part="'+part+'"] button')]
      .find(button => button.textContent === text).click();
    window.finishTime = action => document.querySelector('[data-time-picker-'+action+']').click();
  `);
  return evaluate;
}

test('time picker shows all four formats and commits midnight and noon without losing hidden seconds', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openPicker(t);
  await evaluate(`openTime('HH:mm', '00:07:39')`);
  assert.deepEqual(await evaluate('return activeParts()'), [['hour', '00'], ['minute', '07']]);
  await evaluate(`pickTime('minute', '10'); finishTime('confirm')`);
  assert.deepEqual(await evaluate('return inputValues'), ['00:10:39']);

  await evaluate(`openTime('hh:mm AM/PM')`);
  assert.deepEqual(await evaluate('return activeParts()'), [['hour', '12'], ['minute', '10'], ['period', 'AM']]);
  await evaluate(`pickTime('period', 'PM'); finishTime('confirm')`);
  assert.equal(await evaluate('return timeInput.value'), '12:10:39');

  await evaluate(`openTime('hh:mm:ss AM/PM')`);
  assert.deepEqual(await evaluate('return activeParts()'), [['hour', '12'], ['minute', '10'], ['second', '39'], ['period', 'PM']]);
  await evaluate(`pickTime('period', 'AM'); pickTime('second', '24'); finishTime('confirm')`);
  assert.equal(await evaluate('return timeInput.value'), '00:10:24');

  await evaluate(`openTime('HH:mm:ss')`);
  assert.deepEqual(await evaluate('return activeParts()'), [['hour', '00'], ['minute', '10'], ['second', '24']]);
  await evaluate(`pickTime('hour', '16'); pickTime('second', '00'); finishTime('confirm')`);
  assert.deepEqual(await evaluate('return inputValues'), ['00:10:39', '12:10:39', '00:10:24', '16:10:00']);
});

test('time picker keeps selection local until confirmation and dismisses safely', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openPicker(t);
  await evaluate(`openTime('HH:mm:ss', '15:43:28'); pickTime('minute', '57')`);
  assert.equal(await evaluate('return timeTrigger.getAttribute("aria-expanded")'), 'true');
  assert.equal(await evaluate(`
    const rect = document.querySelector('.sd-time-picker').getBoundingClientRect();
    const column = document.querySelector('[data-time-picker-part=minute]');
    return rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= timeTrigger.getBoundingClientRect().top
      && column.scrollHeight > column.clientHeight && column.scrollTop > 0;
  `), true);
  assert.deepEqual(await evaluate('return [timeInput.value, inputValues]'), ['15:43:28', []]);
  await evaluate(`finishTime('cancel')`);
  assert.deepEqual(await evaluate('return [timeInput.value, inputValues, document.activeElement === timeTrigger]'), ['15:43:28', [], true]);

  await evaluate(`openTime('HH:mm:ss'); document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))`);
  assert.deepEqual(await evaluate('return activeParts()[0]'), ['hour', '16']);
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  assert.deepEqual(await evaluate('return [activeParts(), timeInput.value, inputValues]'), [[], '15:43:28', []]);

  await evaluate(`openTime('HH:mm:ss'); canEditTime = false; finishTime('confirm'); timeTrigger.click()`);
  assert.deepEqual(await evaluate('return [activeParts(), timeInput.value, inputValues]'), [[], '15:43:28', []]);

  await evaluate(`canEditTime = true; openTime('HH:mm:ss'); timePicker.dismiss(); timeTrigger.click(); timePicker.destroy(); timeTrigger.click()`);
  assert.equal(await evaluate('return timeTrigger.getAttribute("aria-expanded")'), 'false');
  assert.deepEqual(await evaluate('return activeParts()'), []);
});
