export function makeAttachmentPdf(secondPageRotation = 0, withBookmarks = false) {
  const page = (contents, rotation) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 ${withBookmarks ? 480 : 240}] /Rotate ${rotation} /Contents ${contents} 0 R /Resources << /Font << /F1 7 0 R >> >> >>`;
  const stream = (color, text) => {
    const drawing = `${color} rg\n32 30 296 180 re f\n0 g BT /F1 14 Tf 24 220 Td (${text}) Tj ET\n`;
    return `<< /Length ${drawing.length} >>\nstream\n${drawing}endstream`;
  };
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    page(4, 0), stream('0.8 0.1 0.6', 'Cargo Cargo'), page(6, secondPageRotation), stream('0.1 0.7 0.8', 'Final cargo.'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  if (withBookmarks) {
    objects[0] = '<< /Type /Catalog /Pages 2 0 R /Outlines 8 0 R /Names << /Dests 13 0 R >> >>';
    objects.push('<< /Type /Outlines /First 9 0 R /Last 11 0 R /Count 4 >>',
      '<< /Title (Page one) /Parent 8 0 R /First 10 0 R /Last 12 0 R /Next 11 0 R /Count 2 /Dest [3 0 R /Fit] >>',
      '<< /Title (Part <two>) /Parent 9 0 R /Next 12 0 R /Dest (second) >>',
      '<< /Title (External reference) /Parent 8 0 R /Prev 9 0 R /A << /S /URI /URI (https://example.invalid/) >> >>',
      '<< /Title (Lower section) /Parent 9 0 R /Prev 10 0 R /Dest [5 0 R /XYZ 0 48 null] >>',
      '<< /Names [(second) [5 0 R /Fit]] >>');
  }
  let file = '%PDF-1.7\n';
  const offsets = objects.map((object, index) => {
    const offset = file.length;
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return String(offset).padStart(10, '0');
  });
  const xref = file.length;
  const size = objects.length + 1;
  return file + `xref\n0 ${size}\n0000000000 65535 f \n${offsets.map(offset => `${offset} 00000 n \n`).join('')}`
    + `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}
