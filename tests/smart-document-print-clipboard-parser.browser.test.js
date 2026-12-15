import assert from 'node:assert/strict';
import test from 'node:test';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('external spreadsheet parsing keeps visible values and allowlisted formatting in an inert document', {
  skip: !executable, timeout: 60000,
}, async t => {
  const host = await hostSmartDocument();
  let browser, connection;
  t.after(async () => { connection?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  connection = await connectCDP(browser.webSocketUrl);
  const { targetId } = await connection.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await connection.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => connection.send(method, params, sessionId);
  const sourcedRequests = [];
  connection.on('Network.requestWillBeSent', ({ request }) => {
    if (request.url.includes('/clipboard-inactive-')) sourcedRequests.push(request.url);
  });
  await send('Network.enable');
  await send('Page.navigate', { url: host.url });
  const evaluate = async code => {
    const reply = await send('Runtime.evaluate', {
      expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true,
    });
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  };
  await evaluate("window.parseTable = (await import('/smart-document-print-clipboard.js')).readPrintSpreadsheetClipboardHtml;");

  const html = `<style>
    @import url('/clipboard-inactive-import.css');
    td, th {font-family:Arial}
    .wide {width:90pt}
    .cell {background-color:rgb(250,245,255);text-align:right;vertical-align:bottom;border:1pt solid red;color:#abc}
    th.cell {color:#123456}
    .collapsed {display:none}
    </style><link rel="stylesheet" href="/clipboard-inactive-link.css">
    <table><colgroup><col class="wide"><col span="2" width="96"></colgroup>
    <tr style="height:27pt"><th class="cell" rowspan="2" style="font-size:12pt;white-space:pre-wrap"><strong><em><u><s>清单<br>标题</s></u></em></strong><span class="collapsed">隐藏值</span></th>
    <td colspan="2" x:f="=UNTRUSTED()"><a href="/clipboard-inactive-destination">42</a><img src="/clipboard-inactive-image"><script>window.clipboardSourceRan = true</script></td></tr>
    <tr><td height="20" style="background-image:url('/clipboard-inactive-background')">甲</td><td><span hidden>隐藏值</span>乙</td></tr>
    </table><table><tr><td>另表</td></tr></table><iframe src="/clipboard-inactive-frame"></iframe>`;
  assert.deepEqual(await evaluate(`return parseTable(document, ${JSON.stringify(html)});`), {
    rowCount: 2, columnCount: 3, columnWidths: [120, 96, 96], rowHeights: [36, 20], cells: [
      { row: 0, column: 0, rowSpan: 2, text: '清单\n标题', style: {
        fontFamily: 'Arial', fontSize: 16, color: '#123456', background: '#faf5ff',
        align: 'right', vertical: 'bottom', border: true, wrap: true,
        bold: true, italic: true, underline: true, strike: true,
      } },
      { row: 0, column: 1, columnSpan: 2, text: '42', style: { fontFamily: 'Arial' } },
      { row: 1, column: 1, text: '甲', style: { fontFamily: 'Arial' } },
      { row: 1, column: 2, text: '乙', style: { fontFamily: 'Arial' } },
    ],
  });
  assert.deepEqual(await evaluate(`return [
    Boolean(window.clipboardSourceRan), document.querySelector('[src*="clipboard-inactive-"]') !== null,
    parseTable(document, '<p>纯文本</p>'), parseTable(document, '<table></table>'),
  ];`), [false, false, null, null]);
  assert.deepEqual(sourcedRequests, []);
  assert.match(await evaluate(`
    try { parseTable(document, '<table><tr><td colspan="21">超宽</td></tr></table>'); }
    catch (error) { return error.message; }
  `), /上限/);
  assert.match(await evaluate(`
    try { parseTable(document, '<table><tr><td>甲</td><td rowspan="2">乙</td></tr><tr><td colspan="2">丙</td></tr></table>'); }
    catch (error) { return error.message; }
  `), /重叠/);
});
