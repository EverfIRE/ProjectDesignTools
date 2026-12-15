import assert from 'node:assert/strict';
import test from 'node:test';

import { emptyGraph } from '../public/core/graph.js';
import { validateProject } from '../public/core/operations.js';
import { applySmartDocumentOperations } from '../public/core/smart-document.js';
import * as publicationModel from '../server/smart-form-publication.js';
const { appendPublishedRecord, describePublishedForm, formQuestionSpec, formTarget } = publicationModel;

const destination = { resourceId: 'resource_one', tableId: 'table_one', viewId: 'fill' };
const stamp = '2026-11-24T09:00:00.000Z';

function fixture() {
  const fields = [
    { id: 'name', type: 'text', title: '名称', required: true, description: '请输入名称', maxLength: 35, unique: true },
    { id: 'memo', type: 'longText', title: '备注' },
    { id: 'internal', type: 'text', title: '内部字段', defaultValue: '私有默认值' },
    { id: 'category', type: 'select', title: '类别', options: ['类别一', '类别二'] },
    { id: 'tags', type: 'multiSelect', title: '标签', options: ['一', '二'] },
    { id: 'confirmed', type: 'checkbox', title: '答复' },
    { id: 'email', type: 'email', title: '邮箱' },
    { id: 'due', type: 'date', title: '日期', dateFormat: { pattern: 'YYYY/MM/DD', showTime: true, showWeekday: false } },
    { id: 'count', type: 'number', title: '数量' },
    { id: 'clock', type: 'time', title: '时间' },
    { id: 'asset', type: 'attachment', title: '资料附件' },
    { id: 'calc', type: 'formula', title: '派生值', formula: '1+1' },
  ];
  const table = id => ({ id, title: `内容 ${id}`, fields: structuredClone(fields),
    records: [{ id: 'row_old', values: { name: '原有值', internal: '私有记录值' } }],
    views: [{ id: 'grid', title: '空白表格', type: 'grid', options: {} },
      { id: 'fill', title: '收集反馈', type: 'form', options: { hiddenFieldIds: ['internal'], fieldOrder: ['memo', 'name', 'category'] } }],
  });
  const resource = id => ({ id, type: 'smartTable', name: '同名资料', smartTable: {
    version: 1, activeTableId: 'table_two', tables: [table('table_one'), table('table_two')],
  } });
  return validateProject({ id: 'Project1', name: '工程', documents: [{ id: 'doc1', name: '图', mode: 'graph', graph: emptyGraph() }],
    resources: [resource('resource_one'), resource('resource_two')], pages: [], revision: 4, createdAt: stamp, updatedAt: stamp });
}

test('form publication resolves the exact resource and table and requires a form view', () => {
  const project = fixture();
  const { table, view, resource } = formTarget(project, destination);
  assert.equal(resource.id, 'resource_one');
  assert.equal(table.id, 'table_one');
  assert.equal(view.title, '收集反馈');
  for (const address of [{ viewId: 'grid' }, { viewId: 'missing' }, { resourceId: 'missing' }, { tableId: 'missing' }]) {
    assert.throws(() => formTarget(project, { ...destination, ...address }), { code: 'FORM_NOT_FOUND', status: 404 });
  }
});

test('public question projection preserves visible form order and only includes configured static options', () => {
  const target = formTarget(fixture(), destination);
  const defaults = formQuestionSpec(target);
  assert.deepEqual(defaults.map(question => question.id), ['memo', 'name', 'confirmed', 'email', 'due', 'count', 'clock', 'asset']);
  const publication = { questionIds: ['category', 'tags', 'name', 'confirmed', 'due'], requiredIds: ['confirmed'],
    title: '收集补充信息', description: '请填写下面各项。' };
  const spec = describePublishedForm(target, publication);
  assert.deepEqual(spec.questions, [
    { id: 'category', type: 'select', title: '类别', required: false, options: ['类别一', '类别二'] },
    { id: 'tags', type: 'multiSelect', title: '标签', required: false, options: ['一', '二'] },
    { id: 'name', type: 'text', title: '名称', required: true, description: '请输入名称' },
    { id: 'confirmed', type: 'checkbox', title: '答复', required: true },
    { id: 'due', type: 'date', title: '日期', required: false, showTime: true },
  ]);
  assert.equal(spec.title, publication.title);
  assert.equal(spec.description, publication.description);
  assert.match(spec.schemaRevision, /^[0-9a-f]{64}$/u);
  assert.doesNotMatch(JSON.stringify(spec), /私有默认值|私有记录值|原有值|table_one|resource_one|内部字段|资料附件/u);
  for (const invalid of [{ questionIds: ['calc'] }, { questionIds: ['name', 'name'] },
    { questionIds: ['internal'] }, { questionIds: [] }, { questionIds: ['name'], requiredIds: ['memo'] }, { title: [] }]) {
    assert.throws(() => describePublishedForm(target, invalid), { code: 'FORM_INVALID_CONFIG', status: 422 });
  }
});

test('form schema revisions change with published input rules and not with record writes', () => {
  const target = formTarget(fixture(), destination);
  const publication = { questionIds: ['name', 'category'] };
  const { schemaRevision } = describePublishedForm(target, publication);
  target.table.records.push({ id: 'another', values: { name: '新记录' } });
  assert.equal(describePublishedForm(target, publication).schemaRevision, schemaRevision);
  target.table.fields.find(field => field.id === 'name').maxLength = 15;
  assert.notEqual(describePublishedForm(target, publication).schemaRevision, schemaRevision);
  const changed = describePublishedForm(target, publication).schemaRevision;
  target.table.fields.find(field => field.id === 'category').options.push('类别三');
  assert.notEqual(describePublishedForm(target, publication).schemaRevision, changed);
});

test('a published manual association offers the approved columns and validates live scoped answers', () => {
  const project = fixture();
  const target = formTarget(project, destination);
  const source = target.resource.smartTable.tables[1];
  source.records = [
    { id:'row_1', values:{ name:'甲', count:1, internal:'不可公开甲', category:'类别一' } },
    { id:'row_2', values:{ name:'乙', count:2, internal:'不可公开乙', category:'类别二' } },
    { id:'row_3', values:{ name:'丙', count:3, internal:'不可公开丙' } },
  ];
  source.views[0].options = { titleFieldId:'category', filters:[{ fieldId:'count', operator:'gt', value:1 }],
    sorts:[{ fieldId:'count', direction:'desc' }], autoSort:true, recordOrder:['row_1','row_2','row_3'] };
  const field = { id:'link', type:'recordLink', title:'供应商', recordLinkSettings:{
    tableId:source.id, multiple:false, viewId:'grid', displayFieldIds:['name', 'count', 'category'],
  } };
  target.table.fields.push(field);
  const settings = { questionIds:['name', 'link'], requiredIds:['link'] };
  assert.throws(() => describePublishedForm(target, settings), { code:'FORM_LINKS_REQUIRE_APPROVAL' });
  const approval = publicationModel.approvePublishedFormLinks(target, settings);
  const publication = { ...settings, linkBindingsRevision:approval };
  const schema = describePublishedForm(target, publication);
  assert.match(schema.questions[1].sourceRevision, /^[a-f0-9]{64}$/u);
  assert.deepEqual({ ...schema.questions[1], sourceRevision:undefined },
    { id:'link', type:'recordLink', title:'供应商', required:true, multiple:false, inputIds:[], sourceRevision:undefined });
  assert.doesNotMatch(JSON.stringify(schema), /不可公开|row_[123]/u);
  const result = publicationModel.publishedFormLinkCandidates(target, publication,
    { schemaRevision:schema.schemaRevision, questionId:'link', values:{} }, stamp);
  assert.deepEqual(result.fields.map(column => column.id), ['name', 'count', 'category']);
  assert.deepEqual(result.fields[2].options, ['类别二']);
  assert.deepEqual(result.records, [
    { id:'row_3', values:{ name:'丙', count:3, category:null } },
    { id:'row_2', values:{ name:'乙', count:2, category:'类别二' } },
  ]);
  const submit = link => appendPublishedRecord(project, target, publication, {
    schemaRevision:schema.schemaRevision, values:{ name:'采购记录', link },
  }, { now:stamp, recordId:'submitted' });
  for (const answer of [[], ['row_1'], ['row_2', 'row_3'], ['missing'], 'row_2']) {
    assert.throws(() => submit(answer), { code:'FORM_INVALID_ANSWER' });
  }
  const stored = formTarget(submit(['row_2']).project, destination);
  assert.deepEqual(stored.table.records.at(-1).values.link, ['row_2']);
  assert.deepEqual(stored.resource.smartTable.tables[1].records.map(row => row.id), ['row_1', 'row_2', 'row_3']);
  source.records[1].values.count = 0;
  source.views[0].options.recordOrder = ['row_3','row_1','row_2'];
  assert.equal(describePublishedForm(target, publication).schemaRevision, schema.schemaRevision);
  assert.throws(() => submit(['row_2']), { code:'FORM_INVALID_ANSWER' });
  field.recordLinkSettings.displayFieldIds.push('internal');
  assert.throws(() => describePublishedForm(target, publication), { code:'FORM_LINKS_REQUIRE_APPROVAL' });
});

test('manual association conditions read the currently published draft answers', () => {
  const project = fixture();
  const target = formTarget(project, destination);
  const source = target.resource.smartTable.tables[1];
  source.records = [
    { id:'row_1', values:{ name:'甲', count:1 } },
    { id:'row_2', values:{ name:'乙', count:2 } },
    { id:'row_3', values:{ name:'丙', count:2 } },
  ];
  target.table.fields.push({ id:'link', type:'recordLink', title:'手选目录', recordLinkSettings:{
    tableId:source.id, multiple:true, displayFieldIds:['name'], filter:{ mode:'all',
      rules:[{ targetFieldId:'count', currentFieldId:'count', operator:'eq' }] },
  } });
  assert.throws(() => publicationModel.approvePublishedFormLinks(target, { questionIds:['name','link'] }), { code:'FORM_INVALID_CONFIG' });
  const publication = { questionIds:['name','count','link'] };
  publication.linkBindingsRevision = publicationModel.approvePublishedFormLinks(target, publication);
  const { schemaRevision } = describePublishedForm(target, publication);
  const getCandidates = values => publicationModel.publishedFormLinkCandidates(target, publication,
    { schemaRevision, questionId:'link', values }, stamp).records.map(row => row.id);
  assert.deepEqual(getCandidates({}), []);
  assert.deepEqual(getCandidates({ count:'1' }), ['row_1']);
  assert.deepEqual(getCandidates({ count:'2' }), ['row_2','row_3']);
  assert.throws(() => getCandidates({ count:2, memo:'不可作为筛选输入' }), { code:'FORM_INVALID_ANSWER' });
  const submit = (count, link) => appendPublishedRecord(project, target, publication, {
    schemaRevision, values:{ name:'提交关联', count, link },
  }, { now:stamp, recordId:'submitted' });
  assert.throws(() => submit(1, ['row_2']), { code:'FORM_INVALID_ANSWER' });
  assert.throws(() => submit(2, ['row_2','row_2']), { code:'FORM_INVALID_ANSWER' });
  assert.deepEqual(formTarget(submit(2, ['row_3','row_2']).project, destination).table.records.at(-1).values.link,
    ['row_3','row_2']);
});

test('sharing a manual association can use a different file in the same project', () => {
  const project = fixture();
  const target = formTarget(project, destination);
  const sourceResource = project.resources.find(resource => resource.id === 'resource_two');
  sourceResource.name = '独立来源文件';
  const source = sourceResource.smartTable.tables[1];
  source.records = [
    { id:'approved', values:{ name:'异源结果', count:2, internal:'未授权资料' } },
    { id:'out_of_scope', values:{ name:'范围外结果', count:2 } },
  ];
  target.resource.smartTable.tables[1].records = [{ id:'approved', values:{ name:'本文件的同 ID', count:2 } }];
  target.table.fields.push({ id:'link', type:'recordLink', title:'外部候选', recordLinkSettings:{
    sourceResourceId:sourceResource.id, tableId:source.id, multiple:false, displayFieldIds:['name'],
    filter:{ mode:'all', rules:[
      { targetFieldId:'count', currentFieldId:'count', operator:'eq' },
      { targetFieldId:'name', operator:'in', value:['异源结果'] },
    ] },
  } });
  const publication = { questionIds:['name', 'count', 'link'] };
  const { linkOptions } = publicationModel.reviewPublishedFormLinks(target);
  assert.equal(linkOptions?.[0].sourceFileTitle, '独立来源文件');
  assert.deepEqual(linkOptions[0].columnTitles, ['名称']);
  assert.throws(() => describePublishedForm(target, publication), { code:'FORM_LINKS_REQUIRE_APPROVAL' });
  publication.linkBindingsRevision = publicationModel.approvePublishedFormLinks(target, publication);
  const { schemaRevision } = describePublishedForm(target, publication);
  const readCandidates = () => publicationModel.publishedFormLinkCandidates(target, publication,
    { schemaRevision, questionId:'link', values:{ count:2 } }, stamp).records;
  assert.deepEqual(readCandidates(), [{ id:'approved', values:{ name:'异源结果' } }]);
  const submit = link => appendPublishedRecord(project, target, publication, {
    schemaRevision, values:{ name:'提交异源关联', count:2, link },
  }, { now:stamp, recordId:'submitted' });
  assert.throws(() => submit(['out_of_scope']), { code:'FORM_INVALID_ANSWER' });
  const originalSource = validateProject(project).resources.find(resource => resource.id === sourceResource.id);
  const saved = submit(['approved']).project;
  assert.deepEqual(formTarget(saved, destination).table.records.at(-1).values.link, ['approved']);
  assert.deepEqual(saved.resources.find(resource => resource.id === sourceResource.id), originalSource);
  sourceResource.name = '变更的来源文件名称';
  assert.throws(readCandidates, { code:'FORM_LINKS_REQUIRE_APPROVAL' });
});

test('changing a formula used through a lookup in the candidate scope invalidates approval', () => {
  const project = fixture();
  let target = formTarget(project, destination);
  const resource = target.resource;
  resource.smartTable = applySmartDocumentOperations(resource.smartTable, [
    { type:'table:add', table:{ id:'rules', title:'候选规则', fields:[
      { id:'rule_name', title:'名称', type:'text' }, { id:'criterion', title:'是否可选', type:'formula', formula:'"停用"' },
    ], records:[{ id:'rule_1', values:{ rule_name:'目录规则' } }] } },
    { type:'field:add', tableId:'table_two', field:{ id:'rule_link', title:'规则关联', type:'recordLink',
      recordLinkSettings:{ tableId:'rules', multiple:false } } },
    { type:'field:add', tableId:'table_two', field:{ id:'available', title:'目录状态', type:'lookup',
      lookupSettings:{ source:'relation', linkFieldId:'rule_link', targetFieldId:'criterion', aggregation:'Origin' } } },
    { type:'record:add', tableId:'table_two', record:{ id:'unavailable', values:{ name:'未显示的目录项', rule_link:['rule_1'] } } },
    { type:'field:add', tableId:'table_one', field:{ id:'picked', title:'手选目录', type:'recordLink',
      recordLinkSettings:{ tableId:'table_two', multiple:false, displayFieldIds:['name'],
        filter:{ mode:'all', rules:[{ targetFieldId:'available', operator:'eq', value:'启用' }] } } } },
  ]);
  target = formTarget(project, destination);
  const publication = { questionIds:['name','picked'] };
  publication.linkBindingsRevision = publicationModel.approvePublishedFormLinks(target, publication);
  const { schemaRevision } = describePublishedForm(target, publication);
  const input = { schemaRevision, questionId:'picked', values:{} };
  assert.deepEqual(publicationModel.publishedFormLinkCandidates(target, publication, input, stamp).records, []);
  resource.smartTable = applySmartDocumentOperations(resource.smartTable, [
    { type:'field:update', tableId:'rules', fieldId:'criterion', patch:{ formula:'"启用"' } },
  ]);
  target = formTarget(project, destination);
  assert.throws(() => publicationModel.publishedFormLinkCandidates(target, publication, input, stamp), { code:'FORM_LINKS_REQUIRE_APPROVAL' });
  publication.linkBindingsRevision = publicationModel.approvePublishedFormLinks(target, publication);
  input.schemaRevision = describePublishedForm(target, publication).schemaRevision;
  assert.deepEqual(publicationModel.publishedFormLinkCandidates(target, publication, input, stamp).records,
    [{ id:'unavailable', values:{ name:'未显示的目录项' } }]);
  resource.smartTable.formulaDashboards = [{ title:'首页看板' }];
  assert.throws(() => describePublishedForm(formTarget(project, destination), publication), { code:'FORM_LINKS_REQUIRE_APPROVAL' });
});

test('a manual association that depends on an unsubmitted attachment is unavailable as a sharing question', () => {
  const project = fixture();
  const { resource } = formTarget(project, destination);
  resource.smartTable = applySmartDocumentOperations(resource.smartTable, [
    { type:'field:add', tableId:'table_one', field:{ id:'picked', title:'手选目录', type:'recordLink',
      recordLinkSettings:{ tableId:'table_two', multiple:true,
        filter:{ mode:'all', rules:[{ targetFieldId:'asset', currentFieldId:'asset', operator:'ne' }] } } } },
  ]);
  const target = formTarget(project, destination);
  assert.equal(publicationModel.reviewPublishedFormLinks(target).linkOptions, undefined);
  assert.throws(() => publicationModel.approvePublishedFormLinks(target, { questionIds:['name','asset','picked'] }),
    { code:'FORM_INVALID_CONFIG' });
});

test('published date and time questions expose their input limits and the server still validates saved answers', () => {
  const project = fixture();
  const target = formTarget(project, destination);
  const date = target.table.fields.find(field => field.id === 'due');
  const time = target.table.fields.find(field => field.id === 'clock');
  date.dateFormat.markRestDays = true;
  date.dateRange = { kind:'between', min:'2026-11-24T16:00:00', max:'2026-11-24T17:00:00' };
  date.defaultValue = '2026-11-24T16:32:34';
  time.timeFormat = 'hh:mm:ss AM/PM';
  time.timeRange = { kind:'onOrAfter', value:'17:00:00' };
  const publication = { questionIds:['name', 'due', 'clock'] };
  const schema = describePublishedForm(target, publication);
  assert.deepEqual(schema.questions.slice(1), [
    { id:'due', type:'date', title:'日期', required:false, showTime:true, markRestDays:true, dateRange:date.dateRange },
    { id:'clock', type:'time', title:time.title, required:false, timeFormat:time.timeFormat, timeRange:time.timeRange },
  ]);
  assert.doesNotMatch(JSON.stringify(schema), /16:32:34/u);
  const values = { name:'工作登记', due:'2026-11-24T16:08:43', clock:'18:37:49' };
  const submit = entries => appendPublishedRecord(project, target, publication, { schemaRevision:schema.schemaRevision, values:entries },
    { actor:'测试填写者', now:stamp, recordId:'temporal' });
  for (const outside of [{ due:'2026-11-24T17:00:01' }, { clock:'16:59:59' }]) {
    assert.throws(() => submit({ ...values, ...outside }), { code:'FORM_INVALID_ANSWER' });
  }
  const result = submit(values);
  const saved = formTarget(result.project, destination).table.records.at(-1).values;
  assert.deepEqual([saved.due, saved.clock], [values.due, values.clock]);
});

test('published attachment watermarks use submitted answers and the server time without exposing private settings', () => {
  const project = fixture();
  const target = formTarget(project, destination);
  const attachment = target.table.fields.find(field => field.id === 'asset');
  attachment.attachmentSettings = { display:'thumbnail', cameraOnly:false, watermark:{
    preset:'inspection', title:'内部水印', background:'#123456', opacity:80,
    fields:[{ type:'time' }, { type:'field', fieldId:'name' }, { type:'uploader' }],
  } };
  const publication = { questionIds:['name', 'asset'] };
  const { schemaRevision, questions } = describePublishedForm(target, publication);
  assert.doesNotMatch(JSON.stringify(questions), /内部水印/u);
  const input = { schemaRevision, values:{ name:'新记录' } };
  const asset = { id:'a_' + 'b'.repeat(32), url:'/api/projects/Project1/assets/a_' + 'b'.repeat(32),
    name:'photo.png', mime:'image/png', size:68 };
  const saved = appendPublishedRecord(project, target, publication, input, {
    now:stamp, actor:'表单填写者', uploadedFiles:[{ questionId:'asset', asset }],
  });
  const [file] = formTarget(saved.project, destination).table.records.at(-1).values.asset;
  assert.deepEqual(file.watermark, { title:'内部水印', background:'#123456', opacity:80, rows:[
    { label:'上传时间', value:'2026-11-24 17:00:00' }, { label:'名称', value:'新记录' }, { label:'上传人', value:'表单填写者' },
  ] });
  attachment.attachmentSettings.watermark.title = '修改水印';
  assert.notEqual(describePublishedForm(target, publication).schemaRevision, schemaRevision);
});

test('append uses the current schema and writes one canonical row with verified actor metadata', () => {
  const project = fixture();
  const target = formTarget(project, destination);
  const publication = { questionIds: ['name', 'category', 'tags', 'confirmed', 'due', 'clock', 'email', 'count'], requiredIds: ['confirmed'] };
  const { schemaRevision } = describePublishedForm(target, publication);
  const input = { schemaRevision, values: { name: '表单新增', category: '类别二', tags: ['一'], confirmed: false,
    due: '2026-11-27T15:30', clock: '09:17', email: 'hello@example.invalid', count: '12.5' } };
  const actorContact = { id: 'person1', name: '验证用户' };
  const result = appendPublishedRecord(project, target, publication, input, { actor: '验证用户', actorContact, now: stamp, recordId: 'form_row' });
  assert.equal(result.recordId, 'form_row');
  assert.equal(result.project.revision, project.revision);
  const updated = formTarget(result.project, destination).table;
  assert.equal(project.resources[0].smartTable.tables[0].records.length, 1);
  assert.deepEqual(updated.records[0], target.table.records[0]);
  assert.deepEqual(updated.records[1].values, { ...target.table.records[0].values, ...input.values,
    due: '2026-11-27T15:30:00', clock: '09:17:00', count: 12.5, internal: '私有默认值' });
  assert.deepEqual(updated.records[1].createdBy, actorContact);
  assert.equal(updated.records[1].createdAt, stamp);
  assert.deepEqual(result.project.resources[0].smartTable.tables[1], project.resources[0].smartTable.tables[1]);
  assert.deepEqual(result.project.resources[1], project.resources[1]);
});

test('append rejects extra, malformed, missing and stale answers without replacing project data', () => {
  const project = fixture();
  const target = formTarget(project, destination);
  const publication = { questionIds: ['name', 'category', 'tags', 'confirmed', 'email'], requiredIds: ['confirmed'] };
  const { schemaRevision } = describePublishedForm(target, publication);
  const original = structuredClone(project);
  const values = { name: '表单新增', confirmed: true };
  const invalid = [
    { ...values, name: '   ' }, { ...values, confirmed: null }, { ...values, confirmed: 'true' }, { ...values, internal: '越权填写' },
    { ...values, category: ['类别一'] }, { ...values, category: '未发布的选项' }, { ...values, tags: ['一', '一'] },
    { ...values, email: 'invalid' }, { ...values, name: '原有值' }, { ...values, name: { label: 'bad' } },
  ];
  for (const answers of invalid) {
    assert.throws(() => appendPublishedRecord(project, target, publication, { schemaRevision, values: answers }),
      { code: 'FORM_INVALID_ANSWER', status: 422 });
  }
  const latest = structuredClone(project);
  formTarget(latest, destination).table.fields.find(field => field.id === 'category').options.push('新选项');
  assert.throws(() => appendPublishedRecord(latest, target, publication, { schemaRevision, values }),
    { code: 'FORM_SCHEMA_CHANGED', status: 409 });
  assert.deepEqual(project, original);
});

test('missing requirements outside the published page fail without disclosing hidden question data', () => {
  const project = fixture();
  const target = formTarget(project, destination);
  const publication = { questionIds: ['name'] };
  const { schemaRevision } = describePublishedForm(target, publication);
  target.table.fields.find(field => field.id === 'internal').required = true;
  delete target.table.fields.find(field => field.id === 'internal').defaultValue;
  assert.throws(() => describePublishedForm(target, publication), { code: 'FORM_INVALID_CONFIG' });
  assert.throws(() => appendPublishedRecord(project, target, publication, { schemaRevision, values: { name: '表单新增' } }), error => {
    assert.equal(error.code, 'FORM_INVALID_CONFIG');
    assert.doesNotMatch(error.message, /内部字段|私有/u);
    return true;
  });
});

test('a choice question must have preconfigured options', () => {
  const target = formTarget(fixture(), destination);
  target.table.fields.find(field => field.id === 'category').options.length = 0;
  assert.throws(() => describePublishedForm(target, { questionIds: ['category'] }), { code: 'FORM_INVALID_CONFIG' });
});
