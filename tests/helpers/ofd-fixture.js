import { writeZipEntries } from '../../public/core/spreadsheet-archive.js';

export function makeOfdFixture({ missingPage = false, externalDocument = false } = {}) {
  const xml = (type, body, attributes = '') => `<?xml version="1.0" encoding="UTF-8"?><ofd:${type}${attributes} xmlns:ofd="http://www.ofdspec.org/2016">${body}</ofd:${type}>`;
  const encoder = new TextEncoder();
  const page = (text, chinese, fill) => xml('Page', `<ofd:Content><ofd:Layer ID="10" Type="Body">
    <ofd:PathObject ID="11" Boundary="10 10 12 12" Stroke="false" Fill="true">
      <ofd:FillColor Value="${fill}"/><ofd:AbbreviatedData>M 0 0 L 12 0 L 12 12 L 0 12 C</ofd:AbbreviatedData>
    </ofd:PathObject>
    <ofd:TextObject ID="12" Boundary="10 30 65 12" Font="3" Size="5"><ofd:TextCode X="0" Y="6">${text}</ofd:TextCode></ofd:TextObject>
    <ofd:TextObject ID="13" Boundary="10 48 65 12" Font="3" Size="5"><ofd:TextCode X="0" Y="6">${chinese}</ofd:TextCode></ofd:TextObject>
  </ofd:Layer></ofd:Content>`);
  const parts = [
    ['OFD.xml', xml('OFD', `<ofd:DocBody><ofd:DocInfo><ofd:DocID>synthetic-wenshu-ofd</ofd:DocID></ofd:DocInfo>
      <ofd:DocRoot>${externalDocument ? 'https://example.invalid/Document.xml' : 'Doc_0/Document.xml'}</ofd:DocRoot></ofd:DocBody>`)],
    ['Doc_0/Document.xml', xml('Document', `<ofd:CommonData><ofd:MaxUnitID>50</ofd:MaxUnitID>
      <ofd:PageArea><ofd:PhysicalBox>0 0 100 80</ofd:PhysicalBox></ofd:PageArea><ofd:PublicRes>PublicRes.xml</ofd:PublicRes>
      </ofd:CommonData><ofd:Pages><ofd:Page ID="1" BaseLoc="Pages/Page_0/Content.xml"/>
      <ofd:Page ID="2" BaseLoc="Pages/Page_1/Content.xml"/></ofd:Pages>`)],
    ['Doc_0/PublicRes.xml', xml('Res', '<ofd:Fonts><ofd:Font ID="3" FontName="Arial"/></ofd:Fonts>', ' BaseLoc="Res"')],
    ['Doc_0/Pages/Page_0/Content.xml', page('OFD first page', '第一页公文', '220 40 40')],
    ...missingPage ? [] : [['Doc_0/Pages/Page_1/Content.xml', page('OFD second page', '第二页公文', '40 150 80')]],
  ];
  return writeZipEntries(new Map(parts.map(([name, body]) => [name, encoder.encode(body)])));
}
