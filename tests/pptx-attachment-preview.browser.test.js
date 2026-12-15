import test from 'node:test';
import assert from 'node:assert/strict';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { putZipText, writeZipEntries } from '../public/core/spreadsheet-archive.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
const pres = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const draw = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const pkg = 'http://schemas.openxmlformats.org/package/2006/relationships';
const types = 'http://schemas.openxmlformats.org/package/2006/content-types';
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const xfrm = (x, y, cx, cy) => `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`;
const root = (name, body) => `<p:${name} xmlns:p="${pres}" xmlns:a="${draw}" xmlns:r="${rel}">${body}</p:${name}>`;
const slide = shapes => `<p:cSld><p:spTree>${shapes}</p:spTree></p:cSld>`;
const rels = nodes => `<Relationships xmlns="${pkg}">${nodes.map(([id, type, target, mode]) =>
  `<Relationship Id="${id}" Type="${rel}/${type}" Target="${target}"${mode ? ` TargetMode="${mode}"` : ''}/>`).join('')}</Relationships>`;
const title = (geometry = '', text = '') => `<p:sp><p:nvSpPr><p:cNvPr id="1" name="标题"/>
  <p:cNvSpPr/><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr>
  <p:spPr>${geometry}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>${text}</p:txBody></p:sp>`;
const image = id => `<p:pic><p:nvPicPr><p:cNvPr id="3" name="标记" descr="包内标记"/></p:nvPicPr>
  <p:blipFill><a:blip r:embed="${id}"/></p:blipFill><p:spPr>${xfrm(3556000, 2286000, 914400, 914400)}</p:spPr></p:pic>`;
const group = `<p:grpSp><p:grpSpPr><a:xfrm><a:off x="914400" y="2743200"/><a:ext cx="3657600" cy="1371600"/>
  <a:chOff x="914400" y="0"/><a:chExt cx="1828800" cy="685800"/></a:xfrm></p:grpSpPr>
  <p:sp><p:spPr>${xfrm(1371600, 114300, 914400, 228600)}<a:prstGeom prst="roundRect"/>
  <a:solidFill><a:srgbClr val="FFCC44"/></a:solidFill></p:spPr><p:txBody><a:p><a:r><a:t>分组对象</a:t></a:r></a:p></p:txBody></p:sp></p:grpSp>`;
const table = `<p:graphicFrame><p:xfrm><a:off x="4572000" y="2286000"/><a:ext cx="3657600" cy="1371600"/></p:xfrm>
   <a:graphic><a:graphicData><a:tbl><a:tblPr firstRow="1"/><a:tblGrid><a:gridCol w="1828800"/><a:gridCol w="1828800"/></a:tblGrid>
   <a:tr h="685800"><a:tc gridSpan="2"><a:txBody><a:p><a:r><a:t>核对</a:t></a:r></a:p></a:txBody></a:tc><a:tc hMerge="1"/></a:tr>
   <a:tr h="685800"><a:tc><a:txBody><a:p><a:r><a:t>件数</a:t></a:r></a:p></a:txBody></a:tc>
     <a:tc><a:txBody><a:p><a:r><a:t>8</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
   </a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;

function syntheticPptx({ second = root('sld', slide(title(xfrm(914400, 914400, 3657600, 914400),
  '<a:p><a:r><a:t>第二页</a:t></a:r></a:p>') + group + table)), invalidPath = false } = {}) {
  const entries = new Map();
  putZipText(entries, '[Content_Types].xml', `<Types xmlns="${types}"><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/></Types>`);
  putZipText(entries, '_rels/.rels', rels([['main', 'officeDocument', 'ppt/presentation.xml']]));
  putZipText(entries, 'ppt/presentation.xml', root('presentation', `<p:sldIdLst><p:sldId id="257" r:id="laterName"/>
    <p:sldId id="256" r:id="earlierName"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/>`));
  putZipText(entries, 'ppt/_rels/presentation.xml.rels', rels([['earlierName', 'slide', invalidPath ? '../../../escape.xml' : 'slides/slide1.xml'],
    ['laterName', 'slide', 'slides/slide9.xml']]));
  putZipText(entries, 'ppt/slides/slide1.xml', second);
  putZipText(entries, 'ppt/slides/slide9.xml', root('sld', slide(title('<a:xfrm><a:off x="914400" y="685800"/></a:xfrm>',
    '<a:p><a:r><a:rPr b="1" sz="2400"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:rPr><a:t>第一页 &lt;strong&gt;</a:t></a:r><a:br/><a:r><a:t>换行</a:t></a:r></a:p>')
    + image('internal') + image('external'))));
  putZipText(entries, 'ppt/slides/_rels/slide9.xml.rels', rels([['layout', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
    ['internal', 'image', '../media/sample.png'], ['external', 'image', 'https://example.invalid/remote.png', 'External']]));
  putZipText(entries, 'ppt/slideLayouts/slideLayout1.xml', root('sldLayout', slide(title(xfrm(914400, 685800, 4572000, 1371600)))));
  putZipText(entries, 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['master', 'slideMaster', '../slideMasters/slideMaster1.xml']]));
  putZipText(entries, 'ppt/slideMasters/slideMaster1.xml', root('sldMaster', slide('')));
  putZipText(entries, 'ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([['theme', 'theme', '../theme/theme1.xml']]));
  putZipText(entries, 'ppt/theme/theme1.xml', `<a:theme xmlns:a="${draw}"><a:themeElements><a:clrScheme>
    <a:accent1><a:srgbClr val="13579B"/></a:accent1></a:clrScheme></a:themeElements></a:theme>`);
  entries.set('ppt/media/sample.png', Buffer.from(png, 'base64'));
  return Buffer.from(writeZipEntries(entries)).toString('base64');
}

test('PPTX preview follows presentation order, layout positions and packaged resources', {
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
  const result = await evaluate(`
    const { renderPptxAttachment } = await import('/pptx-attachment-preview.js');
    const bytes = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));
    const original = bytes(${JSON.stringify(syntheticPptx())});
    const controller = new AbortController();
    const preview = await renderPptxAttachment(original, document, {signal: controller.signal});
    const root = preview.element;
    root.style.width = '400px';
    document.body.append(root);
    const slide = root.querySelector('.attachment-pptx-slide');
    const stage = slide.getBoundingClientRect();
    const title = slide.querySelector('h2');
    const position = title.getBoundingClientRect();
    const formatted = [...title.querySelectorAll('span')].find(node => node.textContent === '第一页 <strong>');
    const pic = slide.querySelector('img');
    await pic.decode();
    const pictureUrl = pic.src;
    const value = {
      pages: preview.slideCount, stage: [stage.width, stage.height],
      title: title.textContent, position: [position.left - stage.left, position.top - stage.top, position.width, position.height],
      color: getComputedStyle(formatted).color, weight: getComputedStyle(formatted).fontWeight,
      breaks: title.querySelectorAll('br').length, images: slide.querySelectorAll('img').length, alt: pic.alt,
      imageType: (await (await fetch(pictureUrl)).blob()).type,
    };
    preview.showSlide(1);
    value.second = root.querySelector('h2')?.textContent;
    value.currentSlides = root.querySelectorAll('.attachment-pptx-slide').length;
    const groupedShape = [...root.querySelectorAll('.attachment-pptx-shape')].find(node => node.firstElementChild?.tagName === 'P');
    const groupBox = groupedShape.getBoundingClientRect();
    const {left, top, width, height} = groupBox;
    value.group = [groupedShape.textContent, ...[left - stage.left, top - stage.top, width, height].map(value => Number(value.toFixed(1))),
      getComputedStyle(groupedShape).backgroundColor];
    value.table = [root.querySelector('th').colSpan, [...root.querySelectorAll('td')].map(cell => cell.textContent)];
    preview.showSlide(0);
    value.back = root.querySelector('img')?.src === pictureUrl;
    controller.abort();
    preview.dispose();
    value.revoked = await fetch(pictureUrl).then(() => false, () => true);
    value.rejected = await Promise.all(${JSON.stringify([
      'UEsDBA==', syntheticPptx({ second: '<!DOCTYPE sld>' + root('sld', slide('')) }), syntheticPptx({ invalidPath: true }),
    ])}.map(sample => renderPptxAttachment(bytes(sample), document).then(() => false, error => /演示文稿/.test(error.message))));
    value.aborted = await renderPptxAttachment(original, document, {signal: controller.signal}).then(() => false, error => error.name === 'AbortError');
    return value;
  `);
  assert.deepEqual(result, { pages: 2, stage: [400, 300], title: '第一页 <strong>换行', position: [40, 30, 200, 60],
    color: 'rgb(19, 87, 155)', weight: '700', breaks: 1, images: 1, alt: '包内标记', imageType: 'image/png',
    second: '第二页', currentSlides: 1, group: ['分组对象', 80, 130, 80, 20, 'rgb(255, 204, 68)'], table: [2, ['件数', '8']],
    back: true, revoked: true, rejected: [true, true, true], aborted: true });
});
