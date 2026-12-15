import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, normalizeSmartDocument, validateSmartRecord } from '../public/core/smart-document.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';

const rich = (...nodes) => ({ format: 'wenshu-rich-text', nodes });
const field = (id, type) => ({ id, title: id, type });
const paragraph = (...children) => ({ tag: 'p', children });
const fixture = (type = 'richText', values = [rich('甲'), rich('乙')]) => ({
  version: 1, activeTableId: 'items', tables: [{ id: 'items', title: '事项', fields: [field('description', type)],
    records: values.map((description, index) => ({ id: `row_${index}`, values: { description } })),
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }],
});
const edit = description => ({ type: 'record:update', tableId: 'items', recordId: 'row_0', values: { description } });
const type = target => ({ type: 'field:update', tableId: 'items', fieldId: 'description', patch: { type: target } });

test('rich content round-trips with lists, tables, images, and safe plain display', () => {
  const content = rich(paragraph('甲', { tag: 'b', children: ['重点'] }),
    { tag: 'ul', children: [{ tag: 'li', checked: true, children: ['完成'] }] },
    { tag: 'table', children: [{ tag: 'tbody', children: [{ tag: 'tr', children: [
      { tag: 'th', children: ['品名'] }, { tag: 'td', children: ['图册'] },
    ] }] }] },
    { tag: 'img', src: '/api/projects/example/assets/a_aabb', alt: '照片' },
    { tag: 'a', href: 'https://example.org/path?q=1&s=2', children: ['资料'] });
  const doc = normalizeSmartDocument(fixture('richText', [content]));
  assert.deepEqual(doc.tables[0].records[0].values.description, content);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(doc))), doc);
  const { fields, records } = projectSmartTable(doc);
  assert.equal(formatSmartValue(fields[0], records[0].values.description), '甲重点\n[x] 完成\n品名\t图册\n照片资料');
});

test('rich text preserves approved text formatting and exports plain content', () => {
  const source = rich({ tag: 'p', align: 'center', children: [
    { tag: 'span', color: '#BB1234', backgroundColor: '#FFE599', fontSize: 24, children: ['重点'] }, '正文',
  ] });
  const doc = apply(fixture(), [edit(source)]);
  const expected = rich({ tag: 'p', align: 'center', children: [
    { tag: 'span', color: '#bb1234', backgroundColor: '#ffe599', fontSize: 24, children: ['重点'] }, '正文',
  ] });
  assert.deepEqual(doc.tables[0].records[0].values.description, expected);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(doc))), doc);
  const { fields, records } = projectSmartTable(doc);
  assert.equal(formatSmartValue(fields[0], records[0].values.description), '重点正文');
  for (const candidate of [
    { tag: 'span', color: '#bb1234;position:fixed' },
    { tag: 'span', backgroundColor: 'url(example)' },
    { tag: 'span', fontSize: 999 },
    { tag: 'span', align: 'center' },
    { tag: 'img', src: '/assets/logo.png', color: '#bb1234' },
    { tag: 'p', align: 'inherit' },
    { tag: 'p', style: 'color:#000000' },
  ]) assert.throws(() => apply(doc, [edit(rich(candidate))]), /属性|颜色|字号|对齐/);
});

test('rich text preserves atomic mention identity and uses its visible label in plain text', () => {
  const person = { tag: 'mention', kind: 'person', target: 'local_contact_person', label: '林遥' };
  const document = { tag: 'mention', kind: 'document', target: 'https://example.invalid/spec?chapter=1#details', label: '项目规范' };
  const date = { tag: 'mention', kind: 'date', target: '2028-02-29', label: '2028-02-29' };
  const content = rich(paragraph(person, ' 请在 ', date, ' 前阅读 ', document));
  const stored = apply(fixture(), [edit(content)]);
  assert.deepEqual(stored.tables[0].records[0].values.description, content);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(stored))), stored);
  const { fields, records } = projectSmartTable(stored);
  assert.equal(formatSmartValue(fields[0], records[0].values.description), '@林遥 请在 2028-02-29 前阅读 项目规范');
  assert.equal(projectSmartTable(stored, { search: '项目规范' }).filteredCount, 1);
  assert.equal(projectSmartTable(stored, { search: 'local_contact_person' }).filteredCount, 0);
  assert.deepEqual(apply(fixture(), [edit(rich(person))]).tables[0].records[0].values.description, rich(person));
});

test('rich text rejects a malformed mention before updating the record', () => {
  const source = fixture();
  const person = { tag: 'mention', kind: 'person', target: 'p-1', label: '林遥' };
  const document = { ...person, kind: 'document', target: 'https://example.invalid/' };
  const date = { ...person, kind: 'date', target: '2028-02-29' };
  assert.doesNotThrow(() => apply(source, [edit(rich(person, document, date))]));
  for (const invalid of [
    { ...person, kind: 'group' }, { ...person, target: ' ' }, { ...person, target: null },
    { ...person, target: 'x'.repeat(257) }, { ...person, label: ' ' }, { ...person, label: '字'.repeat(257) },
    { tag: 'mention', kind: 'person', target: 'p-1' }, { ...person, children: [] }, { ...person, color: '#12aabb' },
    { ...document, target: 'https://guest:secret@example.invalid/' }, { ...document, target: 'https://@example.invalid/' },
    { ...document, target: 'https://[not-ip]/' }, { ...document, target: '/assets/spec' },
    { ...document, target: 'javascript:alert(1)' }, { ...document, target: 'https://example.invalid/white space' },
    { ...date, target: '2027-02-29' }, { ...date, target: '2028-02-29T12:00:00' }, { ...date, target: '0000-01-01' },
  ]) assert.throws(() => apply(source, [edit(rich(invalid))]), /提及|属性|字符/);
  assert.deepEqual(source.tables[0].records[0].values.description, rich('甲'));
});

test('rich text independent columns preserve structure and reading order in JSON and plain export', () => {
  const column = (...children) => ({ tag: 'div', children });
  const columns = { tag: 'div', layout: 'columns', children: [column(paragraph('左栏')), column(paragraph('右栏'))] };
  const stored = apply(fixture(), [edit(rich(paragraph('之前'), columns, paragraph('之后')))]);
  assert.deepEqual(stored.tables[0].records[0].values.description, rich(paragraph('之前'), columns, paragraph('之后')));
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(stored))), stored);
  const { fields, records } = projectSmartTable(stored);
  assert.equal(formatSmartValue(fields[0], records[0].values.description), '之前\n左栏\n右栏\n之后');
  const empty = apply(fixture(), [edit(rich({ ...columns, children: [column(), column()] }))]);
  assert.deepEqual(empty.tables[0].records[0].values.description, rich({ ...columns, children: [column(), column()] }));
  for (const invalid of [
    { ...columns, tag: 'p' },
    { ...columns, layout: 'flow' },
    { ...columns, children: [column()] },
    { ...columns, children: [column(), column(), column(), column(), column()] },
    { ...columns, children: [column(), paragraph('错误')] },
    { ...columns, children: [column(), column(columns)] },
    column(columns),
  ]) assert.throws(() => apply(fixture(), [edit(rich(invalid))]), /分栏|layout/u);
});

test('rich code and quote blocks preserve empty structures and source text without interpreting markup', () => {
  const source = '<b>文字</b>\n  下一行\n';
  const value = rich({ tag: 'pre', children: [source] }, { tag: 'hr' }, { tag: 'blockquote', children: [paragraph('引文')] });
  const stored = apply(fixture(), [edit(value)]);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(stored))), stored);
  const { fields, records } = projectSmartTable(stored);
  assert.equal(formatSmartValue(fields[0], records[0].values.description), source + '---\n引文');
  const empty = rich({ tag: 'pre' }, { tag: 'blockquote', children: [paragraph({ tag: 'br' })] });
  assert.deepEqual(apply(fixture(), [edit(empty)]).tables[0].records[0].values.description, empty);
});

test('retyping literal text into a rich field and back preserves content, line endings, and defaults', () => {
  const original = '  <b>这是文本</b>\r\n第二行\n';
  const doc = fixture('longText', [original, null]);
  doc.tables[0].fields[0].defaultValue = '<img src=x>';
  const formatted = apply(doc, [type('richText')]);
  assert.deepEqual(formatted.tables[0].records[0].values.description, rich(original));
  assert.deepEqual(formatted.tables[0].fields[0].defaultValue, rich('<img src=x>'));
  const reverted = apply(formatted, [type('longText')]);
  assert.equal(reverted.tables[0].records[0].values.description, original);
  assert.equal(reverted.tables[0].fields[0].defaultValue, '<img src=x>');
});

test('rich cells reject disallowed tags, attributes, targets and oversized trees without mutating data', () => {
  const source = fixture();
  let deep = '底层';
  for (let i = 0; i < 9; i++) deep = { tag: 'b', children: [deep] };
  for (const [candidate, pattern] of [
    [rich({ tag: 'script', children: ['alert(1)'] }), /标签/],
    [rich({ tag: 'img', src: 'https://example.org/a.png', onerror: 'alert(1)' }), /属性/],
    [rich({ tag: 'p', href: 'https://example.org/' }), /属性/],
    [rich({ tag: 'img', src: 'data:image/svg+xml,bad' }), /链接/],
    [rich({ tag: 'a', href: 'javascript:alert(1)' }), /链接/],
    [rich({ tag: 'a', href: 'https://user:secret@example.org/' }), /链接/],
    [rich({ tag: 'img', src: '/assets/%2e%2e/private.png' }), /链接/],
    [rich({ tag: 'img', src: '%2Fassets/logo.png' }), /链接/],
    [rich({ tag: 'img', src: '/api/projects/example/assets%2Fa_aabb' }), /链接/],
    [rich({ tag: 'br', children: ['内容'] }), /属性/],
    [[], /普通对象/],
    [rich(deep), /嵌套/], [rich(...Array(1001).fill('字')), /数量/], [rich('字'.repeat(32768)), /字符/],
  ]) assert.throws(() => apply(source, [edit(candidate)]), pattern);
  assert.deepEqual(source.tables[0].records[0].values.description, rich('甲'));
  const cleared = apply(source, [edit(rich(paragraph({ tag: 'br' })))]);
  assert.equal(cleared.tables[0].records[0].values.description, null);
  const required = { ...cleared.tables[0], fields: [{ ...cleared.tables[0].fields[0], required: true }] };
  assert.equal(validateSmartRecord(required, { description: rich(paragraph()) })[0].code, 'required');
});

test('safe rich-text image references preserve the concrete built-in, desktop and project media paths', () => {
  const paths = ['/assets/%E6%96%87.png', 'local-asset:a_0123456789abcdef0123456789abcdef', '/api/projects/example/assets/a_aabb?download=1'];
  const doc = apply(fixture(), [edit(rich(...paths.map(src => ({ tag: 'img', src, alt: '图' }))))]);
  assert.deepEqual(doc.tables[0].records[0].values.description.nodes.map(node => node.src), paths);
});

test('rich values supply plain text to search, filters, formulas, and Lookup aggregates', () => {
  const doc = fixture('richText', [rich({ tag: 'strong', children: ['一致'] }), rich(paragraph('一致')), rich('其他')]);
  doc.tables[0].fields.push({ ...field('formula', 'formula'), formula: 'CONCAT([description], "内容")' });
  doc.tables.push({ id: 'requests', title: '查询', fields: [field('key', 'richText'), {
    ...field('result', 'lookup'), lookupSettings: { source: 'match', tableId: 'items', targetFieldId: 'description',
      rules: [{ currentFieldId: 'key', targetFieldId: 'description' }], aggregation: 'Unique' },
  }], records: [{ id: 'request', values: { key: rich({ tag: 'i', children: ['一致'] }) } }], views: doc.tables[0].views });
  assert.deepEqual(projectSmartTable(doc, { tableId: 'requests' }).records[0].values.result, ['一致']);
  assert.equal(projectSmartTable(doc, { search: '一致' }).filteredCount, 2);
  assert.equal(projectSmartTable(doc, { options: { filters: [{ fieldId: 'description', operator: 'eq', value: '一致' }] } }).filteredCount, 2);
  assert.deepEqual(projectSmartTable(doc).records.map(record => record.values.formula), ['一致内容', '一致内容', '其他内容']);
});

test('sorting and grouping use plain text even when the formatting differs', () => {
  const doc = fixture('richText', [rich('b'), rich({ tag: 'strong', children: ['a'] }), rich(paragraph('a'))]);
  const options = {
    sorts: [{ fieldId: 'description', direction: 'asc' }],
    groups: [{ fieldId: 'description', direction: 'asc' }],
  };
  const result = projectSmartTable(doc, { options });
  assert.deepEqual(result.records.map(record => record.id), ['row_1', 'row_2', 'row_0']);
  assert.deepEqual(result.groups.map(group => [group.label, group.count]), [['a', 2], ['b', 1]]);
});
