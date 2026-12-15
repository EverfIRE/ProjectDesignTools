import test from 'node:test';
import assert from 'node:assert/strict';
import { convertWpsFields, convertWpsRecordValues, parseWpsDateFormat } from '../public/core/wps-dbsheet-fields.js';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { formatSmartValue } from '../public/core/smart-document-query.js';

const mapping = (issue = assert.fail) => ({ fieldId: id => `f_${id}`, issue });
const source = (id, name, type, data) => ({ id, name, type, ...(data === undefined ? {} : { data }) });

test('WPS field definitions preserve order, constraints, choice labels and explicit colors', () => {
  const fields = [
    source('A', '标题', 'SingleLineText'),
    source('B', '备注', 'MultiLineText', { unique_value: true }),
    source('C', '发布日期', 'Date', { number_format: 'yyyy/mm/dd;@', default_value_type: 'Normal', default_value: '2024/2/29' }),
    source('D', '状态', 'SingleSelect', { allow_add_item_while_inputting: false, items: [
      { id: 'opt1', value: '明确', colorHex: '#0081C2' }, { id: 'opt2', value: '其他' },
    ] }),
    source('E', '是否可用', 'Checkbox', null),
    source('F', '执行人', 'Contact', { multiple_contacts: false, support_multi: false, notice_new_contact: false }),
    source('G', '时间', 'Time', { number_format: 'hh:mm:ss;@' }),
  ];
  assert.deepEqual(convertWpsFields(fields, mapping()), [
    { id: 'f_A', title: '标题', type: 'text' },
    { id: 'f_B', title: '备注', type: 'longText', unique: true },
    { id: 'f_C', title: '发布日期', type: 'date', dateFormat: { pattern: 'YYYY/MM/DD', showWeekday: false }, defaultValue: '2024-02-29' },
    { id: 'f_D', title: '状态', type: 'select', options: ['明确', '其他'], optionColors: [{ value: '明确', color: '#0081C2' }], allowAddOptions: false },
    { id: 'f_E', title: '是否可用', type: 'checkbox' },
    { id: 'f_F', title: '执行人', type: 'contact', multipleContacts: false, noticeNewContact: false },
    { id: 'f_G', title: '时间', type: 'time' },
  ]);
});

test('WPS choice fields preserve the explicit in-cell addition setting', () => {
  const fields = [
    source('A', '状态', 'SingleSelect', { allow_add_item_while_inputting: true }),
    source('B', '标签', 'MultipleSelect', { allow_add_item_while_inputting: false }),
    source('C', '未指定', 'SingleSelect'),
  ];
  const converted = convertWpsFields(fields, mapping());
  assert.deepEqual(converted.map(field => field.allowAddOptions), [true, false, undefined]);
  assert.equal(Object.hasOwn(converted.at(-1), 'allowAddOptions'), false);
});

test('read records keep raw text, zero, false and choice ID order', () => {
  const items = [{ id: 'open', value: 'closed' }, { id: 'closed', value: '已完成' }];
  const fields = [
    source('A', '备注', 'MultiLineText'), source('B', '数量', 'Number'),
    source('C', '是否完成', 'Checkbox'), source('D', '标签', 'MultipleSelect', { items }),
    source('E', '状态', 'SingleSelect', { items }), source('F', '金额', 'Currency'),
    source('G', '进度', 'Complete'), source('H', '日期', 'Date'), source('I', '邮箱', 'Email'),
    source('J', '链接', 'Url'), source('K', '时间', 'Time'),
    source('L', '联系人', 'Contact', { multiple_contacts: true }),
  ];
  const original = {
    A: '  001\n  ', B: 0, C: false, D: ['closed', 'open'], E: 'closed', F: 123.05, G: 100,
    H: '2026年11月2日', I: 'user@example.test', J: [{ address: 'https://example.test', displayText: 'https://example.test' }],
    K: '09:12:00', L: [{ id: '0001', nickname: '同名', avatar_url: 'https://example.test/avatar.png' }, { id: '0002', nickname: '同名' }],
  };
  assert.deepEqual(convertWpsRecordValues({ id: 'r1', fieldKeyMode: 'id', fields: JSON.stringify(original) }, fields, mapping()), {
    f_A: '  001\n  ', f_B: 0, f_C: false, f_D: ['已完成', 'closed'], f_E: '已完成', f_F: 123.05, f_G: 100,
    f_H: '2026-11-02', f_I: 'user@example.test', f_J: 'https://example.test', f_K: '09:12:00',
    f_L: [{ id: '0001', name: '同名', avatarUrl: 'https://example.test/avatar.png' }, { id: '0002', name: '同名' }],
  });
  assert.deepEqual(convertWpsRecordValues({ id: 'r2', fieldKeyMode: 'id', fields: { L: { id: '0003' }, B: null, C: false } }, fields, mapping()), {
    f_L: [{ id: '0003' }], f_B: null, f_C: false,
  });
});

test('schema issues identify unsupported roles, unknown default modes and formatting, and ambiguous colors', () => {
  const issues = [];
  const fields = [
    source('A', '百分比', 'UnknownPercentType'), source('B', '公式', 'Formula', { formula: '=[数量]*2' }),
    source('C', '正文', 'Note'), source('D', '日期', 'Date', { default_value_type: 'Unmapped' }),
    source('E', '金额', 'Currency', { number_format: '[$USD]#,##0.00' }),
    source('F', '状态', 'SingleSelect', { allow_add_item_while_inputting: 'true', items: [{ id: 'o1', value: '完成', color: 0x8000ffff }] }),
    source('G', '联系人', 'Contact', { multiple_contacts: true, support_multi: false, notice_new_contact: 'true' }),
  ];
  assert.deepEqual(convertWpsFields(fields, mapping(issue => issues.push(issue))).map(field => field.id), ['f_D', 'f_E', 'f_F', 'f_G']);
  for (const term of ['UnknownPercentType', 'Formula', 'Note', 'default_value_type', 'number_format', 'allow_add_item_while_inputting', 'color', 'support_multi', 'notice_new_contact']) {
    assert.ok(issues.some(issue => issue.message.includes(term)), term);
  }
});

test('documented WPS ARGB option colors and matching explicit colors are equivalent', () => {
  const options = source('A', '选项', 'MultipleSelect', { items: [
    { id: 'blue', value: '蓝', color: 0xff0081c2 },
    { id: 'cyan', value: '青', color: 0xff00ffff | 0, colorHex: '#00FFFF' },
    { id: 'green', value: '绿', colorHex: '#008002' },
  ] });
  assert.deepEqual(convertWpsFields([options], mapping())[0].optionColors, [
    { value: '蓝', color: '#0081C2' }, { value: '青', color: '#00FFFF' }, { value: '绿', color: '#008002' },
  ]);
  options.data.items[1].colorHex = '#FFFFFF';
  const issues = [];
  convertWpsFields([options], mapping(issue => issues.push(issue)));
  assert.deepEqual(issues.map(issue => issue.code), ['option-color']);
});

test('WPS ID and Phone snapshot types retain their textual value and uniqueness setting', () => {
  const fields = [source('A', '身份证', 'ID', { unique_value: true }), source('B', '电话', 'Phone', { unique_value: false })];
  assert.deepEqual(convertWpsFields(fields, mapping()), [
    { id: 'f_A', title: '身份证', type: 'idCard', unique: true },
    { id: 'f_B', title: '电话', type: 'phone', unique: false },
  ]);
  const syntheticId = '119999200002291237';
  assert.deepEqual(convertWpsRecordValues({ id: 'r1', fields: { A: syntheticId, B: '19900000000' } }, fields, mapping()), {
    f_A: syntheticId, f_B: '19900000000',
  });
  const issues = [];
  const maskedId = '119999***********7';
  const maskedPhone = '199*******0';
  assert.deepEqual(convertWpsRecordValues({ id: 'r1', fields: { A: maskedId, B: maskedPhone } }, fields, mapping(issue => issues.push(issue))), {});
  assert.equal(issues.length, 2);
  assert.ok(issues.every(issue => issue.code === 'record-value' && /脱敏/.test(issue.message) && !issue.message.includes(maskedId) && !issue.message.includes(maskedPhone)));
});

test('confirmed WPS Date formats and creation defaults map without accepting unknown Date encodings', () => {
  const date = source('date', '日期', 'Date', { number_format: 'yyyy"年"m"月"d"日";@', default_value_type: 'RecordCreateTime' });
  assert.deepEqual(convertWpsFields([date], mapping()), [{
    id: 'f_date', title: '日期', type: 'date', dateFormat: { pattern: 'YYYY年M月D日', showWeekday: false }, dateDefault: 'recordCreated',
  }]);
  const issues = [];
  const context = mapping(issue => issues.push(issue));
  convertWpsFields([source('date', '日期', 'Date', { number_format: 'yyyy-mm-dd [hh]:mm;@', default_value_type: 'RecordCreateTime', default_value: '2026/11/02' })], context);
  assert.deepEqual(issues.map(issue => issue.code), ['field-format', 'field-metadata']);
  assert.deepEqual(convertWpsRecordValues({ id: 'r1', fieldKeyMode: 'id', fields: { date: '2026/11/02 09:12+08:00' } }, [date], context), {});
  assert.equal(issues.at(-1).recordId, 'r1');
});

test('WPS shortened display formats keep complete date and time defaults', () => {
  const fields = [
    source('month', '按月显示', 'Date', { number_format: 'yyyy"年"m"月";@', default_value_type: 'Normal', default_value: '2024/2/29' }),
    source('monthDay', '按月日显示', 'Date', { number_format: 'mm/dd hh:mm;@', default_value_type: 'Normal', default_value: '2024/2/29 09:12:53' }),
  ];
  const converted = convertWpsFields(fields, mapping());
  assert.deepEqual(converted.map(field => field.dateFormat), [
    { pattern:'YYYY年M月', showWeekday:false }, { pattern:'MM/DD', showWeekday:false, showTime:true },
  ]);
  assert.deepEqual(converted.map(field => field.defaultValue), ['2024-02-29', '2024-02-29T09:12:53']);
  assert.deepEqual(convertWpsRecordValues({ id:'record', fields:{ month:'2024/3/15', monthDay:'2024/12/31 18:45' } }, fields, mapping()), {
    f_month:'2024-03-15', f_monthDay:'2024-12-31T18:45:00',
  });
});

test('WPS fixed date defaults report missing and partial dates instead of dropping the option', () => {
  for (const value of [undefined, null, ' ', '2024年2月', '02/29']) {
    const settings = { default_value_type:'Normal', ...(value === undefined ? {} : { default_value:value }) };
    const issues = [];
    convertWpsFields([source('date', '日期', 'Date', settings)], mapping(issue => issues.push(issue)));
    assert.equal(issues.length, 1, String(value));
    assert.match(issues[0].message, /默认值 default_value/u);
  }
});

test('WPS Date and Time snapshots preserve localized masks, weekday and time precision', () => {
  const fields = [
    source('A', '日期', 'Date', { number_format: 'yyyy"年"m"月"d"日" aaaa hh:mm;@', default_value_type: 'Normal', default_value: '2024/11/23' }),
    source('B', '原始日期时间', 'Date', { number_format: 'yyyy/mm/dd;@' }),
    source('C', '时间', 'Time', { number_format: '[$-409]h:mm:ss AM/PM;@' }),
  ];
  const records = [
    { id: 'r1', fields: { A: '2026年11月2日 星期一 09:12', B: '2026/11/02 09:12:53', C: '04:00:19 PM' } },
    { id: 'r2', fields: { C: '12:00:02 AM' } },
  ].map(record => ({ id: record.id, values: convertWpsRecordValues(record, fields, mapping()) }));
  const document = normalizeSmartDocument({ version: 1, activeTableId: 't', tables: [{
    id: 't', title: '日期时间', fields: convertWpsFields(fields, mapping()), records,
    views: [{ id: 'v', type: 'grid', title: '表格' }],
  }] });
  const table = document.tables[0];
  assert.deepEqual(table.fields[0].dateFormat, { pattern: 'YYYY年M月D日', showWeekday: true, showTime: true });
  assert.equal(table.fields[0].defaultValue, '2024-11-23');
  assert.equal(table.fields[2].timeFormat, 'hh:mm:ss AM/PM');
  assert.deepEqual(table.records[0].values, { f_A: '2026-11-02T09:12:00', f_B: '2026-11-02T09:12:53', f_C: '16:00:19' });
  assert.equal(table.records[1].values.f_C, '00:00:02');
  assert.deepEqual(table.fields.map(field => formatSmartValue(field, table.records[0].values[field.id])), ['2026年11月2日 星期一 09:12', '2026/11/02', '04:00:19 PM']);
  const issues = [];
  const unknownTime = source('D', '未知时间', 'Time', { number_format: '[$-412]AM/PM h:mm:ss;@' });
  convertWpsFields([unknownTime], mapping(issue => issues.push(issue)));
  convertWpsRecordValues({ id: 'bad', fields: { A: '2026年11月2日 星期日 09:12', C: '4:00:00 PM +08:00' } }, fields, mapping(issue => issues.push(issue)));
  assert.deepEqual(issues.map(issue => issue.fieldId), ['D', 'A', 'C']);
});

test('WPS date masks can retain unpadded month and day and show seconds on metadata', () => {
  const fields = convertWpsFields([source('A', '日期', 'Date', { number_format: 'yyyy/m/d;@' })], mapping());
  assert.equal(fields[0].dateFormat.pattern, 'YYYY/M/D');
  const dateFormat = parseWpsDateFormat('yyyy/m/d hh:mm:ss;@');
  assert.deepEqual(dateFormat, { pattern: 'YYYY/M/D', showWeekday: false, showTime: true, showSeconds: true });
  const document = normalizeSmartDocument({ version: 1, activeTableId: 't', tables: [{
    id: 't', title: '修改时间', fields: [...fields, { id: 'f_m', title: '最后修改时间', type: 'updatedAt', dateFormat }],
    records: [], views: [{ id: 'v', type: 'grid', title: '表格' }],
  }] });
  const [date, updated] = document.tables[0].fields;
  assert.equal(formatSmartValue(date, '2026-01-02'), '2026/1/2');
  assert.equal(formatSmartValue(updated, '2026-01-02T08:09:12Z'), '2026/1/2 16:09:12');
});

test('WPS minute display formats keep supplied seconds in both clock systems', () => {
  const fields = [
    source('A', '二十四小时', 'Time', { number_format: 'hh:mm;@' }),
    source('B', '十二小时', 'Time', { number_format: '[$-409]h:mm AM/PM;@' }),
  ];
  const records = [
    { id: 'r1', fields: { A: '09:12:53', B: '4:00:19 pm' } },
    { id: 'r2', fields: { A: '7:05', B: '12:59 AM' } },
  ].map(record => ({ id: record.id, values: convertWpsRecordValues(record, fields, mapping()) }));
  const document = normalizeSmartDocument({ version: 1, activeTableId: 't', tables: [{
    id: 't', title: '时刻', fields: convertWpsFields(fields, mapping()), records,
    views: [{ id: 'v', type: 'grid', title: '表格' }],
  }] });
  const table = normalizeSmartDocument(JSON.parse(JSON.stringify(document))).tables[0];
  assert.deepEqual(table.fields.map(field => field.timeFormat), ['HH:mm', 'hh:mm AM/PM']);
  assert.deepEqual(table.records.map(record => record.values), [
    { f_A: '09:12:53', f_B: '16:00:19' }, { f_A: '07:05:00', f_B: '00:59:00' },
  ]);
  const formatted = table.records.map(({ values }) => table.fields.map(field => formatSmartValue(field, values[field.id])));
  assert.deepEqual(formatted, [['09:12', '04:00 PM'], ['07:05', '12:59 AM']]);
  const issues = [];
  const context = mapping(issue => issues.push(issue));
  convertWpsFields([source('C', '未知样式', 'Time', { number_format: '[hh]:mm' })], context);
  assert.deepEqual(convertWpsRecordValues({ id: 'bad', fields: { A: '24:00', B: '00:23 AM' } }, fields, context), {});
  assert.deepEqual(issues.map(issue => issue.code), ['field-format', 'record-value', 'record-value']);
});

test('WPS contact defaults retain the creator mode and exact specified contact IDs', () => {
  const creator = source('A', '创建时填写', 'Contact', { default_value_type: 'RecordCreator', default_value: '' });
  const fixed = source('B', '指定人', 'Contact', { default_value_type: 'Normal', default_value: '000123' });
  assert.deepEqual(convertWpsFields([creator, fixed], mapping()), [
    { id: 'f_A', title: '创建时填写', type: 'contact', contactDefault: 'recordCreator' },
    { id: 'f_B', title: '指定人', type: 'contact', defaultValue: [{ id: '000123' }] },
  ]);
  assert.deepEqual(convertWpsRecordValues({ id: 'r1', fieldKeyMode: 'id', fields: {} }, [creator, fixed], mapping()), {});
  const issues = [];
  const ambiguous = source('C', '歧义', 'Contact', { default_value_type: 'RecordCreator', default_value: 'other', default_value_array: ['id'], notice_new_contact: true });
  assert.deepEqual(convertWpsFields([ambiguous], mapping(issue => issues.push(issue))), [{ id: 'f_C', title: '歧义', type: 'contact', noticeNewContact: true }]);
  for (const term of ['default_value_type', 'default_value_array']) {
    assert.ok(issues.some(issue => issue.message.includes(term)), term);
  }
});

const wpsCreatorProfile = {
  id: '1234567890', nick_name: '张三', avatar: 'https://www.baidu.com/img/PCtm_d9c8750bed0b3c7d089fa7d55720d6cf.png', company_id: '1234567890',
};

test('WPS RecordCreator retains its dynamic default when GetField also supplies a creator profile', () => {
  const owner = source('owner', '联系人', 'Contact', {
    default_value_type: 'RecordCreator', default_value_array: [wpsCreatorProfile], multiple_contacts: true, notice_new_contact: true,
  });
  const expected = { id: 'f_owner', title: '联系人', type: 'contact', multipleContacts: true, contactDefault: 'recordCreator', noticeNewContact: true };
  const fields = convertWpsFields([owner], mapping());
  assert.deepEqual(fields, [expected]);
  assert.deepEqual(convertWpsFields([{ ...owner, data: { ...owner.data, default_value_array: [] } }], mapping()), [expected]);
  assert.deepEqual(convertWpsRecordValues({ id: 'old', fields: {} }, [owner], mapping()), {});

  const document = normalizeSmartDocument({ version: 1, activeTableId: 't', tables: [{
    id: 't', title: '记录', fields, records: [{ id: 'old', values: {} }], views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] });
  const operation = { type: 'record:add', tableId: 't', record: { id: 'new' } };
  const actorContact = { id: 'actual-creator', name: '当前创建者' };
  const added = applySmartDocumentOperations(document, [operation], { actorContact });
  assert.deepEqual(added.tables[0].records.map(record => record.values.f_owner), [null, [actorContact]]);
  assert.equal(applySmartDocumentOperations(document, [operation]).tables[0].records.at(-1).values.f_owner, null);
});

test('WPS contact default arrays diagnose malformed profiles and unconfirmed fixed defaults', () => {
  for (const data of [
    { default_value_array: null },
    { default_value_array: [wpsCreatorProfile.id] },
    { default_value_array: [{ nick_name: '缺少标识' }] },
    { default_value_array: [{ ...wpsCreatorProfile, department: '未识别属性' }] },
    { default_value_array: [{ ...wpsCreatorProfile, id: 123 }] },
    { default_value_array: [{ ...wpsCreatorProfile, company_id: true }] },
    { default_value_array: [{ ...wpsCreatorProfile, avatar: 'javascript:alert(1)' }] },
    { default_value_type: 'Normal', default_value_array: [wpsCreatorProfile] },
    { default_value_type: 'Normal', default_value: wpsCreatorProfile.id, default_value_array: [wpsCreatorProfile] },
  ]) {
    const issues = [];
    const field = source('owner', '联系人', 'Contact', { default_value_type: 'RecordCreator', ...data });
    assert.deepEqual(convertWpsFields([field], mapping(issue => issues.push(issue))), [{ id: 'f_owner', title: '联系人', type: 'contact' }]);
    assert.ok(issues.some(issue => issue.fieldId === 'owner' && issue.message.includes('default_value_array')));
  }
});

test('quoted numbers, invalid dates and lossy structured values require explicit review', () => {
  const issues = [];
  const fields = [
    source('A', '数量', 'Number'), source('B', '复选框', 'Checkbox'), source('C', '发布日期', 'Date'),
    source('D', '状态', 'SingleSelect', { items: [{ id: 'D1', value: '懂了' }] }),
    source('E', '冲突的链接标签', 'Url'), source('F', '多链接', 'Url'), source('G', '联系人', 'Contact'),
    source('H', '完成率', 'Complete'), source('I', '时刻', 'Time'), source('J', '金额', 'Currency'),
  ];
  const record = {
    id: 'r_bad', fieldKeyMode: 'id', fields: {
      A: '22', B: 'false', C: '2025/2/29', D: '懂了', E: { address: 'https://example.test', displayText: '外部资源', display: '不同名称' },
      F: [{ address: 'https://example.test' }, { address: 'https://elsewhere.test' }],
      G: [{ id: 'user', avatar_url: 'javascript:alert(1)' }], H: 1.5, I: '25:00:00', J: Number.MAX_SAFE_INTEGER + 1,
      unregistered: 'unknown',
    },
  };
  assert.deepEqual(convertWpsRecordValues(record, fields, mapping(issue => issues.push(issue))), {});
  assert.deepEqual(issues.map(issue => issue.fieldId), ['A','B','C','D','E','F','G','H','I','J','unregistered']);
  assert.ok(issues.every(issue => issue.recordId === 'r_bad'));
});

test('duplicate choice IDs and labels cannot silently identify a different selection', () => {
  const issues = [];
  const fields = [source('A', '选项', 'SingleSelect', { items: [
    { id: 'one', value: '文字' }, { id: 'one', value: '另一项' }, { id: 'two', value: '文字' },
  ] })];
  const context = mapping(issue => issues.push(issue));
  convertWpsFields(fields, context);
  assert.ok(issues.length >= 2);
  assert.deepEqual(convertWpsRecordValues({ id: 'r1', fields: '{"A":"one"}' }, fields, context), {});
});

test('a JSON-encoded field map cannot overwrite source values through duplicate keys', () => {
  const issues = [];
  const fields = [source('A', '数量', 'Number'), source('B', '链接', 'Url')];
  const context = mapping(issue => issues.push(issue));
  const inputs = ['{"A":1,"\\u0041":2}', '{"B":{"address":"https://example.test","address":"https://elsewhere.test"}}'];
  for (const input of inputs) {
    assert.deepEqual(convertWpsRecordValues({ id: 'bad', fields: input }, fields, context), {});
  }
  assert.deepEqual(issues.map(issue => issue.code), ['record-fields', 'record-fields']);
  assert.deepEqual(convertWpsRecordValues({ id: 'valid', fields: '{"A":2,"B":[{"address":"https://example.test/?q={x:y}"}]}' }, fields, mapping()), {
    f_A: 2, f_B: 'https://example.test/?q={x:y}',
  });
});

test('contact and actor snapshots accept known profile spellings while rejecting ambiguous fields', () => {
  const fields = [source('A','创建人','CreatedBy'), source('B','负责人','Contact'), source('C','修改人','LastModifiedBy')];
  const actors = {}, avatar = 'https://example.test/avatar.png';
  const record = { id:'r1', fields: {
    A:{ id:'001', nickname:'张三', avatar_url:avatar },
    B:[{ id:'001', nickName:'张三', avatar }, { id:'002', nick_name:'张三' }],
    C:{ id:'002', nick_name:'张三', nickname:'张三' },
  } };
  const a = { id:'001', name:'张三', avatarUrl:avatar }, b = { id:'002', name:'张三' };
  assert.deepEqual(convertWpsRecordValues(record, fields, { ...mapping(), actors }), { f_B:[a,b] });
  assert.deepEqual(actors, { createdBy:a, updatedBy:b });
  for (const conflict of [{ nickname:'张三', nick_name:'李四' }, { avatar, avatar_url:'https://example.test/other' },
    { company_id:'unverified' }, { avatar:'javascript:bad' }]) {
    const issues = [];
    const result = convertWpsRecordValues({id:'r2',fields:{ B:[{ id:'001', ...conflict }] }},fields,mapping(issue=>issues.push(issue)));
    assert.deepEqual(result, {});
    assert.equal(issues.length,1);
  }
});
