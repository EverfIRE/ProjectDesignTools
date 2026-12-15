import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readZipEntries, zipText } from '../public/core/spreadsheet-archive.js';
import { renderSmartPrintPage } from '../public/smart-document-print-preview.js';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const instant = Date.parse('2026-11-24T16:05:00Z');
const field = (fieldId, label) => ({ tag: 'printVariable', kind: 'field', fieldId, label });
const detail = (fieldId, label) => ({ tag: 'printVariable', kind: 'detailField', fieldId, label });
const cell = (...children) => ({ tag: 'td', children });
const view = { id: 'grid', title: '表格', type: 'grid' };

function printTextSample() {
  return {
    version: 1, activeTableId: 'orders', tables: [{
      id: 'orders', title: '工单', views: [view],
      fields: [
        { id: 'title', title: '工单号', type: 'text' },
        { id: 'items', title: '明细', type: 'recordLink', recordLinkSettings: { tableId: 'stock', multiple: true } },
        { id: 'art', title: '图样', type: 'attachment' },
        { id: 'btn', title: '打印', type: 'button', buttonSettings: {
          label: '打印工单', color: 'blue', successMessage: '', action: { type: 'printRecord', templateId: 'letter' },
        } },
      ],
      records: [
        { id: 'a', values: { title: '工单 <甲>', items: ['c', 'b'], art: [
          { name: '图样.png', url: '/assets/knowledge-overview.png' }, { name: '说明.pdf', url: '/assets/example.pdf' },
        ] } },
        { id: 'b', values: { title: '空工单' } },
      ],
      printTemplates: [{
        id: 'letter', title: '工单模板', orientation: 'portrait', fields: [],
        margins: { top: 10, right: 10, bottom: 10, left: 10 },
        textLayout: { format: 'wenshu-print-text', nodes: [
          { tag: 'h2', align: 'center', children: ['领料工单'] },
          { tag: 'p', lineHeight: 1.5, children: [
            '单号：', { tag: 'strong', fontFamily: 'KaiTi', fontSize: 21, color: '#345678', children: [field('title', '工单号')] },
            ' 日期：', { tag: 'printVariable', kind: 'currentDate' },
            ' 经手：', { tag: 'printVariable', kind: 'currentUser' },
            ' 旧字段：', { tag: 'printVariable', kind: 'removedField', label: '旧字段占位名' },
          ] },
          { tag: 'p', children: ['图样：', field('art', '图样'), ' 以上'] },
          { tag: 'img', src: '/assets/knowledge-overview.png', alt: '说明图' },
          { tag: 'table', children: [
            { tag: 'thead', children: [{ tag: 'tr', children: ['序号', '物料', '用量', '图样']
              .map(label => ({ tag: 'th', children: [label] })) }] },
            { tag: 'tbody', children: [{ tag: 'tr', printRepeatLink: 'items', children: [
              cell({ tag: 'printVariable', kind: 'detailOrdinal' }),
              { ...cell({ tag: 'em', children: [detail('name', '物料')] }), backgroundColor: '#ddeeff' },
              cell(detail('needed', '用量')), cell(detail('image', '图样')),
            ] }] },
          ] },
          { tag: 'p', children: ['完成'] },
        ] },
      }],
    }, {
      id: 'stock', title: '库存', views: [view],
      fields: [
        { id: 'name', title: '物料', type: 'text' }, { id: 'qty', title: '数量', type: 'number' },
        { id: 'needed', title: '用量', type: 'formula', formula: '=[@qty]*2' }, { id: 'image', title: '图样', type: 'attachment' },
      ],
      records: [
        { id: 'b', values: { name: '钢板', qty: 3 } },
        { id: 'c', values: { name: '齿轮 <大>', qty: 4, image: [{ name: '齿轮.png', url: '/assets/knowledge-overview.png' }] } },
        { id: 'outside', values: { name: '未关联' } },
      ],
    }],
  };
}

test('print text substitutes owner variables and linked detail rows in association order while escaping every label', () => {
  const { markup } = renderSmartPrintPage(printTextSample(), {
    tableId: 'orders', templateId: 'letter', recordIds: ['a', 'b'], now: instant, actorName: '赵 <领料人>',
  });
  const [order, empty] = [...markup.matchAll(/<article>([\s\S]*?)<\/article>/g)].map(match => match[1]);
  assert.match(order, /<h2 style="text-align:center">领料工单<\/h2>/);
  assert.match(order, /<strong style="[^"]*color:#345678[^"]*font-size:21px[^"]*font-family:KaiTi[^"]*">[^]*工单 &lt;甲&gt;[^]*<\/strong>/);
  assert.match(order, /line-height:1.5/);
  assert.match(order, /2026-11-25/);
  assert.match(order, /赵 &lt;领料人&gt;/);
  assert.doesNotMatch(order, /2026-11-24|旧字段占位名|未关联|<甲>|<领料人>/);
  assert.match(order, /<tbody><tr>[\s\S]*?>1<[^]*齿轮 &lt;大&gt;[^]*>8<[^]*alt="齿轮.png"[^]*<tr>[^]*>2<[^]*钢板[^]*>6<[^]*<\/tbody>/);
  assert.match(order, /<td style="background-color:#ddeeff"><em>/);
  assert.match(order, /<p>图样：[\s\S]*?<img[^>]+alt="图样.png"[^>]*>[^]*说明.pdf[^]*以上<\/p>/);
  assert.match(empty, /空工单[\s\S]+<tbody><\/tbody>[\s\S]+完成/);
});

test('print text leaves absent identities and stale field bindings blank', () => {
  const document = printTextSample();
  const nodes = document.tables[0].printTemplates[0].textLayout.nodes;
  nodes[1].children.push(field('unavailable', '失效字段标签'));
  nodes[4].children[1].children[0].children[2].children.push(detail('unavailable', '失效明细标签'));
  const { markup } = renderSmartPrintPage(document, { tableId: 'orders', templateId: 'letter', recordIds: ['a'], now: instant });
  assert.doesNotMatch(markup, /失效字段标签|失效明细标签|undefined|当前用户/);
  assert.match(markup, /经手：[\s\S]*?旧字段：/);
  assert.match(markup, /齿轮 &lt;大&gt;[\s\S]*?>8</);
});

test('text template preview exports editable Word content and still prints two physical PDF pages', {
  skip: !process.env.WENSHU_TEST_BROWSER_PATH, timeout: 60000,
}, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable: process.env.WENSHU_TEST_BROWSER_PATH });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  const evaluate = async code => {
    const result = await send('Runtime.evaluate', {
      expression: `(async () => { const q = selector => document.querySelector(selector); ${code} })()`, awaitPromise: true, returnByValue: true,
    });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  async function wait(expression) {
    for (let tries = 0; tries < 120; tries++) {
      if (await evaluate(`return Boolean(${expression});`)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(`Failed waiting for ${expression}`);
  }
  const click = async selector => {
    const query = `q(${JSON.stringify(selector)})`;
    await wait(query);
    await evaluate(`${query}.click();`);
  };
  const preview = `q('[data-print-frame]')?.contentDocument`;
  await send('Page.navigate', { url: host.url });
  await wait('window.ready');
  const sample = printTextSample();
  Object.assign(sample.tables[0].printTemplates[0], { paperSize:'B4', orientation:'landscape' });
  await evaluate(`window.sample = ${JSON.stringify(sample)}; Date.now = () => ${instant}; await reopen(true,{ actor:'现场记录员' });`);
  await click('.sd-toolbar [data-action=custom-print]');
  await click('[data-action=print-template][data-print-template-id=letter]');
  await click('input[name=printRecord][value=a]');
  await click('input[name=printRecord][value=b]');
  await evaluate(`q('[data-panel-form]').requestSubmit();`);
  await wait(`${preview}?.querySelectorAll('.print-text img').length === 4
    && [...${preview}.querySelectorAll('.print-text img')].every(img => img.naturalWidth > 0)`);
  const downloadDir = await mkdtemp(join(tmpdir(), 'wenshu-print-docx-'));
  t.after(() => rm(downloadDir, { recursive: true, force: true }));
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir });
  await click('[data-print-export-word]:enabled');
  let exported;
  for (let attempt = 0; attempt < 120; attempt++) {
    try { exported = await readFile(join(downloadDir, '工单模板.docx')); break; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(exported, await evaluate(`return q('[data-panel-error]').textContent || 'Missing Word download';`));
  const parts = await readZipEntries(exported);
  const word = zipText(parts, 'word/document.xml');
  assert.match(word, /<w:docGrid w:type="lines" w:linePitch="387" w:charSpace="0"\/>/);
  const styles = zipText(parts, 'word/styles.xml');
  assert.match(styles, /<w:style w:type="paragraph" w:default="1" w:styleId="Normal">/);
  assert.match(styles, /<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="微软雅黑"\/>/);
  assert.match(styles, /<w:kern w:val="2"\/>/);
  assert.match(styles, /<w:sz w:val="21"\/>/);
  assert.match(styles, /<w:spacing w:after="0"\/>/);
  assert.match(zipText(parts, 'word/_rels/document.xml.rels'), /\/relationships\/styles" Target="styles\.xml"/);
  assert.match(word, /<w:snapToGrid w:val="0"\/><w:spacing w:line="360" w:lineRule="auto"\/>/);
  assert.doesNotMatch(word, /w:after="120"/);
  assert.match(word, /<w:p[ >][\s\S]*领料工单[\s\S]*工单 &lt;甲&gt;[\s\S]*2026-11-25[\s\S]*现场记录员/);
  assert.match(word, /<w:sdt><w:sdtPr><w:id w:val="\d+"\/><w:text w:multiLine="1"\/><\/w:sdtPr><w:sdtContent><w:r>[\s\S]*?<w:t xml:space="preserve">工单 &lt;甲&gt;<\/w:t><\/w:r><\/w:sdtContent><\/w:sdt>/);
  assert.match(word, /<w:tbl>[\s\S]*齿轮 &lt;大&gt;[\s\S]*>8<\/w:t>[\s\S]*钢板[\s\S]*>6<\/w:t>[\s\S]*<\/w:tbl>/);
  assert.match(word, /<w:br w:type="page"\/>[\s\S]*空工单/);
  assert.match(word, /<w:color w:val="345678"\/>/);
  assert.match(word, /<w:rFonts [^>]*w:eastAsia="KaiTi"\/>[^<]*(?:(?!<\/w:rPr>).)*<w:sz w:val="32"\/>/);
  assert.match(word, /<w:shd [^>]*w:fill="DDEEFF"/);
  assert.doesNotMatch(word, /未关联|旧字段占位名|<w:altChunk|<w:documentProtection/);
  assert.equal((word.match(/<w:drawing>/g) ?? []).length, 4);
  const media = [...parts.keys()].filter(name => name.startsWith('word/media/'));
  assert.equal(media.length, 1, 'shared images are stored once');
  assert.deepEqual([...parts.get(media[0]).slice(0, 8)], [137,80,78,71,13,10,26,10]);
  assert.match(word, /说明\.pdf/);
  assert.match(word, /<w:pgSz w:w="20636" w:h="14570" w:orient="landscape"\/>/);
  assert.deepEqual(await evaluate(`
    const { renderDocxAttachment } = await import('/docx-attachment-preview.js');
    const bytes = Uint8Array.from(atob(${JSON.stringify(exported.toString('base64'))}), char => char.charCodeAt(0));
    const result = await renderDocxAttachment(bytes, document);
    try {
      const pages = result.element.querySelectorAll('[data-docx-page]');
      return {
        pages:result.pageCount,
        records:[pages[0].textContent.includes('工单 <甲>'), pages[1].textContent.includes('空工单')],
        related:[...pages[0].querySelectorAll('tr')].slice(1).map(row => row.cells[1].textContent),
        pictures:result.element.querySelectorAll('img').length,
      };
    } finally { result.dispose(); }
  `), { pages:2, records:[true,true], related:['齿轮 <大>', '钢板'], pictures:4 });
  assert.deepEqual(await evaluate(`return [persisted.length, editor.isDirty()];`), [0, false]);
  const printable = await evaluate(`
    const view = ${preview};
    return {
      markup:q('[data-print-frame]').srcdoc,
      eachOrder:[...view.querySelectorAll('article')].map(sheet=>sheet.textContent.includes('现场记录员') && sheet.textContent.includes('2026-11-25')),
      inline:view.querySelector('p img[alt="图样.png"]')?.closest('p').textContent.includes('以上'),
      rows:[...view.querySelectorAll('article table tbody')].map(body=>body.rows.length),
    };`);
  assert.deepEqual(printable.eachOrder, [true, true]);
  assert.equal(printable.inline, true);
  assert.deepEqual(printable.rows, [2, 0]);

  await click('[data-panel-form] [data-action=panel-cancel]');
  await click('[data-record-row=a] [data-action=run-smart-button][data-button-field-id=btn]');
  await wait(`${preview}?.querySelector('article') && q('[data-print-export-word]:enabled')`);
  assert.equal(await evaluate(`return ${preview}.querySelectorAll('article').length;`), 1);
  assert.equal(await evaluate(`return q('[data-print-export-excel]').hidden;`), true);
  assert.ok(await evaluate(`return ${preview}.querySelector('article').textContent.includes('现场记录员');`));
  assert.deepEqual(await evaluate(`return [persisted.length, editor.isDirty()];`), [0, false]);

  // The paper target keeps the project's origin. Relative assets resolve as in the preview iframe.
  const { frameTree } = await send('Page.getFrameTree');
  await send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: printable.markup });
  await wait(`document.querySelectorAll('.print-text img').length === 4
    && [...document.querySelectorAll('.print-text img')].every(img => img.naturalWidth > 0)`);
  const { data } = await send('Page.printToPDF', { preferCSSPageSize: true, printBackground: true });
  const pdf = Buffer.from(data, 'base64').toString('latin1');
  assert.match(pdf, /\/Type\s*\/Pages\b[\s\S]*?\/Count\s+2\b/);
  assert.match(pdf, /\/Subtype\s*\/Image\b/);
  const pageSizes = [...pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)];
  assert.equal(pageSizes.length, 2);
  for (const [, width, height] of pageSizes) {
    assert.ok(Math.abs(Number(width) - 1031.81) < 1, 'B4 landscape PDF width');
    assert.ok(Math.abs(Number(height) - 728.50) < 1, 'B4 landscape PDF height');
  }
});
