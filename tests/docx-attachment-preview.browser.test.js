import test from 'node:test';
import assert from 'node:assert/strict';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { putZipText, writeZipEntries } from '../public/core/spreadsheet-archive.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const drawing = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const wordDrawing = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRels = 'http://schemas.openxmlformats.org/package/2006/relationships';
const types = 'http://schemas.openxmlformats.org/package/2006/content-types';
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

const paragraph = (text, properties = '') => `<w:p>${properties}<w:r><w:t>${text}</w:t></w:r></w:p>`;
const listItem = (text, level) => paragraph(text,
  `<w:pPr><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="2"/></w:numPr></w:pPr>`);
const imageRun = id => `<w:r><w:drawing><wp:inline><wp:extent cx="190500" cy="190500"/>
  <wp:docPr id="1" name="示例" descr="包内图片"/><a:graphic><a:graphicData><a:blip r:embed="${id}"/></a:graphicData></a:graphic>
</wp:inline></w:drawing></w:r>`;
const documentXml = body => `<w:document xmlns:w="${word}" xmlns:a="${drawing}" xmlns:wp="${wordDrawing}" xmlns:r="${rel}"><w:body>${body}</w:body></w:document>`;

function syntheticDocx(xml, { contentType = true } = {}) {
  const entries = new Map();
  putZipText(entries, '[Content_Types].xml', `<Types xmlns="${types}">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="png" ContentType="image/png"/>
    ${contentType ? '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' : ''}
  </Types>`);
  putZipText(entries, '_rels/.rels', `<Relationships xmlns="${packageRels}"><Relationship Id="main" Type="${rel}/officeDocument" Target="word/document.xml"/></Relationships>`);
  putZipText(entries, 'word/document.xml', xml);
  putZipText(entries, 'word/_rels/document.xml.rels', `<Relationships xmlns="${packageRels}">
    <Relationship Id="styles" Type="${rel}/styles" Target="styles.xml"/>
    <Relationship Id="numbering" Type="${rel}/numbering" Target="numbering.xml"/>
    <Relationship Id="img" Type="${rel}/image" Target="media/sample.png"/>
    <Relationship Id="external" Type="${rel}/image" Target="https://example.invalid/remote.png" TargetMode="External"/>
  </Relationships>`);
  putZipText(entries, 'word/styles.xml', `<w:styles xmlns:w="${word}">
    <w:style w:type="paragraph" w:styleId="Base"><w:rPr><w:b/><w:color w:val="123456"/></w:rPr></w:style>
    <w:style w:type="paragraph" w:styleId="TestHeading"><w:basedOn w:val="Base"/><w:name w:val="heading 2"/><w:pPr><w:jc w:val="center"/></w:pPr></w:style>
    <w:style w:type="paragraph" w:styleId="PageBase"><w:pPr><w:pageBreakBefore/></w:pPr></w:style>
    <w:style w:type="paragraph" w:styleId="PageChild"><w:basedOn w:val="PageBase"/></w:style>
  </w:styles>`);
  putZipText(entries, 'word/numbering.xml', `<w:numbering xmlns:w="${word}">
    <w:abstractNum w:abstractNumId="1">
      <w:lvl w:ilvl="0"><w:start w:val="3"/><w:numFmt w:val="decimal"/></w:lvl>
      <w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl>
    </w:abstractNum>
    <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
  </w:numbering>`);
  entries.set('word/media/sample.png', Buffer.from(png, 'base64'));
  return Buffer.from(writeZipEntries(entries)).toString('base64');
}

async function browserEvaluate(t) {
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
  return evaluate;
}

test('DOCX preview preserves common structure and disposes package-local images', {
  skip: !executable, timeout: 60000,
}, async t => {
  const evaluate = await browserEvaluate(t);
  const contents = paragraph('标题', '<w:pPr><w:pStyle w:val="TestHeading"/></w:pPr>')
    + '<w:p><w:r><w:rPr><w:i/><w:u w:val="single"/></w:rPr><w:t>&lt;示例&gt;</w:t><w:tab/><w:t>缩进</w:t><w:br/><w:t>下一行</w:t></w:r></w:p>'
    + listItem('第三项', 0) + listItem('子项', 1) + paragraph('列表间隔') + listItem('第四项', 0)
    + `<w:tbl><w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:tcPr><w:gridSpan w:val="2"/><w:vMerge w:val="restart"/></w:tcPr>${paragraph('合并单元格')}</w:tc></w:tr>
      <w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/><w:vMerge/></w:tcPr>${paragraph('')}</w:tc></w:tr></w:tbl>`
    + `<w:p>${imageRun('img')}${imageRun('external')}</w:p>`;
  const result = await evaluate(`
    const { renderDocxAttachment } = await import('/docx-attachment-preview.js');
    const bytes = base64 => Uint8Array.from(atob(base64), ch => ch.charCodeAt(0));
    const controller = new AbortController();
    const rendered = await renderDocxAttachment(bytes(${JSON.stringify(syntheticDocx(documentXml(contents)))}), document, { signal: controller.signal });
    const root = rendered.element;
    document.body.append(root);
    const title = root.querySelector('h2');
    const formatted = [...root.querySelectorAll('span')].find(node => node.textContent.startsWith('<示例>'));
    const pic = root.querySelector('img');
    await pic.decode();
    const pictureUrl = pic.src;
    const imageBeforeRelease = (await (await fetch(pictureUrl)).blob()).type;
    const result = {
      root: root.className, title: title.textContent, pages:rendered.pageCount,
      alignment: getComputedStyle(title).textAlign, headingWeight: getComputedStyle(title.firstElementChild ?? title).fontWeight,
      headingColor: getComputedStyle(title.firstElementChild ?? title).color,
      markup: formatted.textContent, italic: getComputedStyle(formatted).fontStyle,
      underlined: getComputedStyle(formatted).textDecorationLine, breakCount: formatted.querySelectorAll('br').length,
      listStarts: [...root.querySelectorAll(':scope > .attachment-docx-page > ol')].map(list => list.start), nested: root.querySelector('ol li > ul > li')?.textContent,
      span: [root.querySelector('th').rowSpan, root.querySelector('th').colSpan],
      images: root.querySelectorAll('img').length, imageBeforeRelease, alt: pic.alt,
    };
    controller.abort();
    rendered.dispose();
    result.revoked = await fetch(pictureUrl).then(() => false, () => true);
    result.cancelled = await renderDocxAttachment(bytes(${JSON.stringify(syntheticDocx(documentXml(paragraph('正文'))))}), document, { signal: controller.signal }).then(() => false, error => error.name === 'AbortError');
    result.rejected = await Promise.all(${JSON.stringify([
      syntheticDocx('<!DOCTYPE document>' + documentXml(paragraph('正文'))),
      syntheticDocx(documentXml(paragraph('正文')), { contentType: false }),
      syntheticDocx(documentXml('<w:customXml>'.repeat(200) + paragraph('正文') + '</w:customXml>'.repeat(200))),
      syntheticDocx(documentXml('<w:p>')),
      'UEsDBA==',
    ])}.map(data => renderDocxAttachment(bytes(data), document).then(() => false, error => /Word 文档/.test(error.message))));
    return result;
  `);
  assert.deepEqual(result, {
    root: 'attachment-docx-document', title: '标题', pages:1, alignment: 'center', headingWeight: '700', headingColor: 'rgb(18, 52, 86)',
    markup: '<示例>\t缩进下一行', italic: 'italic', underlined: 'underline', breakCount: 1,
    listStarts: [3, 4], nested: '子项', span: [2, 2], images: 1, imageBeforeRelease: 'image/png', alt: '包内图片',
    revoked: true, cancelled: true, rejected: [true, true, true, true, true],
  });
});

test('DOCX saved page boundaries preserve run styling, normal line breaks and list numbering', {
  skip: !executable, timeout: 60000,
}, async t => {
  const evaluate = await browserEvaluate(t);
  const inherited = '<w:pPr><w:pStyle w:val="PageChild"/></w:pPr>';
  const overridden = '<w:pPr><w:pStyle w:val="PageChild"/><w:pageBreakBefore w:val="off"/></w:pPr>';
  const numbered = '<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr>';
  const contents = paragraph('开篇', inherited)
    + `<w:p>${numbered}<w:r><w:rPr><w:b/><w:i/></w:rPr><w:t>项目开头</w:t><w:br/><w:t>同行续写</w:t>
      <w:br w:type="page"/><w:lastRenderedPageBreak/><w:t>同一项目续写</w:t></w:r></w:p>`
    + listItem('下一项', 0)
    + `<w:p>${imageRun('img')}<w:r><w:br w:type="page"/></w:r></w:p>`
    + paragraph('第三页标题', inherited) + paragraph('取消继承分页', overridden) + listItem('第三项', 0)
    + '<w:p><w:r><w:lastRenderedPageBreak/><w:t>仅记录上次分页</w:t><w:br w:type="page"/></w:r></w:p>';
  const result = await evaluate(`
    const { renderDocxAttachment } = await import('/docx-attachment-preview.js');
    const data = Uint8Array.from(atob(${JSON.stringify(syntheticDocx(documentXml(contents)))}), char => char.charCodeAt(0));
    const rendered = await renderDocxAttachment(data, document);
    const root = rendered.element;
    document.body.append(root);
    const pages = [...root.querySelectorAll(':scope > .attachment-docx-page')];
    const visible = () => pages.filter(page => !page.hidden).map(page => page.dataset.docxPage);
    const initial = visible();
    const changed = rendered.showPage?.(1);
    const afterChange = visible();
    const limitGuard = rendered.showPage?.(-1) === false && rendered.showPage?.(pages.length) === false;
    const secondPage = pages[1];
    const pic = secondPage?.querySelector('img');
    const style = secondPage?.querySelector('li span');
    if (pic) await pic.decode();
    const pictureUrl = pic?.src;
    const result = {
      count:rendered.pageCount, initial, changed, afterChange, limitGuard,
      weight:style?.style.fontWeight, italic:style?.style.fontStyle,
      continuation:secondPage?.querySelector('li')?.style.listStyleType,
      text:root.textContent, pages:pages.map(page => ({ text:page.textContent, breaks:page.querySelectorAll('br').length,
        list:page.querySelector('ol')?.start, images:page.querySelectorAll('img').length })),
      imageType:pictureUrl ? (await (await fetch(pictureUrl)).blob()).type : null,
    };
    rendered.dispose();
    result.revoked = pictureUrl ? await fetch(pictureUrl).then(() => false, () => true) : false;
    return result;
  `);
  assert.equal(result.text, '开篇项目开头同行续写同一项目续写下一项第三页标题取消继承分页第三项仅记录上次分页');
  assert.deepEqual(result.pages, [
    { text:'开篇项目开头同行续写', breaks:1, list:3, images:0 },
    { text:'同一项目续写下一项', breaks:0, list:3, images:1 },
    { text:'第三页标题取消继承分页第三项', breaks:0, list:5, images:0 },
    { text:'仅记录上次分页', breaks:0, images:0 },
  ]);
  assert.deepEqual([result.count, result.initial, result.changed, result.afterChange, result.limitGuard], [4, ['0'], true, ['1'], true]);
  assert.deepEqual([result.weight, result.italic, result.continuation, result.imageType, result.revoked], ['bold', 'italic', 'none', 'image/png', true]);
});

test('consecutive manual DOCX breaks preserve an interior blank page alongside cached break annotations', {
  skip: !executable, timeout: 60000,
}, async t => {
  const evaluate = await browserEvaluate(t);
  const hard = '<w:br w:type="page"/>', saved = '<w:lastRenderedPageBreak/>';
  const contents = `<w:p><w:r>${hard}${hard}<w:t>第一页</w:t>${hard}${saved}${hard}${saved}<w:t>第三页</w:t>${hard}${hard}</w:r></w:p>`;
  const result = await evaluate(`
    const { renderDocxAttachment } = await import('/docx-attachment-preview.js');
    const data = Uint8Array.from(atob(${JSON.stringify(syntheticDocx(documentXml(contents)))}), char => char.charCodeAt(0));
    const rendered = await renderDocxAttachment(data, document);
    const pages = [...rendered.element.children];
    const showedBlank = rendered.showPage(1) && !pages[1].hidden && pages[1].childElementCount === 0;
    rendered.dispose();
    return { count:rendered.pageCount, pages:pages.map(page => page.textContent), showedBlank };
  `);
  assert.deepEqual(result, { count:3, pages:['第一页', '', '第三页'], showedBlank:true });
});

test('a blank numbered paragraph with inherited page-break-before still occupies its list position', {
  skip: !executable, timeout: 60000,
}, async t => {
  const evaluate = await browserEvaluate(t);
  const contents = listItem('第一项', 0)
    + `<w:p><w:pPr><w:pStyle w:val="PageChild"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr></w:p>`
    + listItem('第三项', 0);
  const result = await evaluate(`
    const { renderDocxAttachment } = await import('/docx-attachment-preview.js');
    const data = Uint8Array.from(atob(${JSON.stringify(syntheticDocx(documentXml(contents)))}), char => char.charCodeAt(0));
    const rendered = await renderDocxAttachment(data, document);
    const lists = [...rendered.element.querySelectorAll('ol')].map(list => ({
      start:list.start, items:[...list.children].map(item => item.textContent), breaks:list.querySelectorAll('br').length,
    }));
    rendered.dispose();
    return lists;
  `);
  assert.deepEqual(result, [{ start:3, items:['第一项'], breaks:0 }, { start:4, items:['', '第三项'], breaks:1 }]);
});
