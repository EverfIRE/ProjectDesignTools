import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations, isTrackableSmartField, normalizeSmartDocument, SMART_DOCUMENT_LIMITS } from '../public/core/smart-document.js';
import { getAutomationSchema } from '../server/automation-api.js';
import { createResource } from '../public/core/resources.js';
import { prepareLocalBackup, readProjectBackup } from '../public/project-transfer.js';
import { automationStatusMarkup } from '../public/smart-document-render.js';
import { smartAutomationScheduledDate } from '../public/core/smart-document-automation.js';
import { renderFixture } from './helpers/render-fixture.js';

const tableId = 'tasks';
const field = (id, title, type) => ({ id, title, type });
const add = value => ({ type: 'field:add', tableId, field: value });
const makeAutomation = (trigger, triggerFieldId, extra = {}) => ({
  ...field('notice', '通知负责人', 'automation'),
  automationSettings: { trigger, triggerFieldId, contactFieldId: 'owner', ...extra },
});

function document() {
  return { version: 1, activeTableId: tableId, tables: [{
    id: tableId, title: '任务', fields: [
      field('name', '事项', 'text'), field('done', '完成', 'checkbox'),
      field('deadline', '到期日', 'date'), field('owner', '负责人', 'contact'),
    ],
    records: [{ id: 'one', values: { name: '提交', done: false, deadline: '2026-11-30' } }],
    views: [{ id: 'grid', title: '表格', type: 'grid', options: {} }],
  }] };
}

function saved(trigger, triggerFieldId, extras) {
  return applySmartDocumentOperations(document(), [add(makeAutomation(trigger, triggerFieldId, extras))]);
}

test('automation saves all three WPS presets and preserves optional second-resolution due times', () => {
  for (const [trigger, source, time] of [
    ['checked', 'done'], ['updated', 'name'], ['updated', 'owner'],
    ['dueDate', 'deadline'], ['dueDate', 'deadline', 0], ['dueDate', 'deadline', 86399],
  ]) {
    const extra = time === undefined ? {} : { executeTime: time };
    const doc = saved(trigger, source, extra);
    assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(doc))), doc);
    assert.deepEqual(doc.tables[0].fields.at(-1).automationSettings,
      { trigger, triggerFieldId: source, contactFieldId: 'owner', ...extra });
    assert.equal(doc.tables[0].records[0].values.notice, null);
    assert.equal(isTrackableSmartField(doc.tables[0].fields.at(-1)), false);
  }
});

test('automation rejects invalid settings, nonlocal or wrong-type columns, and self-triggering', () => {
  const valid = makeAutomation('checked', 'done');
  for (const settings of [
    null, { ...valid.automationSettings, trigger: 'any' }, { ...valid.automationSettings, metadata: {} },
    { ...valid.automationSettings, triggerFieldId: 'name' }, { ...valid.automationSettings, triggerFieldId: 'remoteDone' },
    { ...valid.automationSettings, contactFieldId: 'done' }, { ...valid.automationSettings, contactFieldId: 'remoteOwner' },
    { ...valid.automationSettings, triggerFieldId: '__proto__' }, { ...valid.automationSettings, executeTime: 0 },
    makeAutomation('updated', 'notice').automationSettings, makeAutomation('dueDate', 'done').automationSettings,
    ...[-1, 86400, 4500.5, '3600', null].map(executeTime => makeAutomation('dueDate', 'deadline', { executeTime }).automationSettings),
  ]) {
    const doc = document();
    const other = structuredClone(doc.tables[0]);
    other.id = 'other';
    other.fields.push(field('remoteDone', '完成', 'checkbox'), field('remoteOwner', '负责人', 'contact'));
    doc.tables.push(other);
    assert.throws(() => applySmartDocumentOperations(doc, [add({ ...valid, automationSettings: settings })]), /自动任务/);
  }
  assert.throws(() => applySmartDocumentOperations(document(), [add({ ...valid, type: 'text' })]), /自动任务/);
});

test('due automation persists bounded signed offsets and omits an offset of zero', () => {
  const limit = 365 * 86400;
  for (const offsetSeconds of [-limit, -1, 0, 1, limit]) {
    const data = saved('dueDate', 'deadline', { executeTime: 34205, offsetSeconds });
    const settings = data.tables[0].fields.at(-1).automationSettings;
    assert.equal(settings.offsetSeconds, offsetSeconds || undefined);
    assert.equal(settings.executeTime, 34205);
    assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(data))), data);
  }
  for (const offsetSeconds of [-limit - 1, limit + 1, 1.5, null, '3600']) {
    assert.throws(() => saved('dueDate', 'deadline', { offsetSeconds }), /偏移/u);
  }
  assert.throws(() => saved('updated', 'deadline', { offsetSeconds: 0 }), /到期.*偏移/u);
});

test('automation saves ordered local sources and contact fields and rejects invalid list entries', () => {
  const input = document();
  input.tables[0].fields.push(field('reviewer', '审核人', 'contact'));
  const lists = { triggerFieldIds: ['name', 'deadline'], contactFieldIds: ['owner', 'reviewer'] };
  const rule = makeAutomation('updated', 'name', lists);
  const result = applySmartDocumentOperations(input, [add(rule)]);
  assert.deepEqual(result.tables[0].fields.at(-1).automationSettings, rule.automationSettings);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(result))), result);
  for (const invalid of [
    { triggerFieldIds: ['deadline', 'name'] }, { triggerFieldIds: ['name', 'name'] },
    { triggerFieldIds: ['name', 'remote'] }, { triggerFieldIds: ['name', 'notice'] },
    { triggerFieldIds: [] }, { contactFieldIds: ['owner', 'name'] }, { contactFieldIds: ['owner', 'remote'] },
    { contactFieldIds: 'owner' },
  ]) {
    assert.throws(() => applySmartDocumentOperations(input, [add(makeAutomation('updated', 'name', { ...lists, ...invalid }))]), /自动任务/);
  }
  assert.throws(() => applySmartDocumentOperations(input, [add(makeAutomation('dueDate', 'deadline', {
    triggerFieldIds: ['deadline', 'name'],
  }))]), /自动任务/);
});

test('due automation calendar-month offsets preserve wall-clock time and clamp the end of a shorter month', () => {
  for (const [value, offsetMonths, day] of [
    ['2028-01-31', 1, '2028-02-29'], ['2027-01-31', 1, '2027-02-28'],
    ['2026-03-31', -1, '2026-02-28'], ['2026-11-30', 3, '2027-02-28'],
    ['2026-01-31', -1, '2025-12-31'],
  ]) {
    const extras = { executeTime: 33420, offsetMonths };
    const rule = saved('dueDate', 'deadline', extras).tables[0].fields.at(-1).automationSettings;
    assert.equal(rule.offsetMonths, offsetMonths);
    assert.deepEqual(smartAutomationScheduledDate(value, rule), { day, time: '09:17:00' });
  }
  for (const extra of [{ offsetMonths: 4 }, { offsetMonths: -4 }, { offsetMonths: '1' }, { offsetMonths: 1, offsetSeconds: 86400 }]) {
    assert.throws(() => saved('dueDate', 'deadline', extra), /偏移/);
  }
});

test('due automation status uses the shifted Shanghai date and time', () => {
  const status = (deadline, extras, now) => automationStatusMarkup(makeAutomation('dueDate', 'deadline', extras), {
    values: { deadline, owner: [{ id: 'owner_1', name: '测试负责人' }] },
  }, now);
  const earlier = status('2026-12-01T00:15:42', { offsetSeconds: -1800 }, '2026-11-30T23:46:00');
  assert.match(earlier, /data-automation-status="expired"/);
  assert.match(earlier, /2026-11-30 23:45:42（上海时区）/);
  const later = status('2026-11-30T23:50:30', { offsetSeconds: 900 }, '2026-11-30T23:59:59');
  assert.match(later, /data-automation-status="pending"/);
  assert.match(later, /2026-12-01 00:05:30（上海时区）/);
  const fixed = status('2026-11-30T03:00:00', { executeTime: 32400, offsetSeconds: 7201 }, '2026-11-30T11:00:01');
  assert.match(fixed, /data-automation-status="expired"/);
  assert.match(fixed, /2026-11-30 11:00:01（上海时区）/);
  const dateOnly = status('2028-03-01', { offsetSeconds: -1800 }, '2028-02-29T23:29:59');
  assert.match(dateOnly, /data-automation-status="pending"/);
  assert.match(dateOnly, /2028-02-29 23:30:00（上海时区）/);
  assert.match(status('2028-02-29', {}, '2028-02-29T23:29:59'), /data-automation-status="due"/);
});

test('automatic-task status separates configured readiness from date timing and describes the actual notification channel', () => {
  const clock = '2026-11-23T10:00:00';
  const owner = [{ id:'owner_a', name:'负责人' }];
  const render = (deadline, enabled, available, contacts = owner) => automationStatusMarkup(
    makeAutomation('dueDate', 'deadline', { enabled }), { values:{ deadline, owner:contacts } }, clock, undefined, available);
  for (const [deadline, enabled, available, expectedState, expectedAvailability, label] of [
    ['2099-01-01', true, true, 'pending', 'active', '尚未到期'],
    ['2000-01-01', true, true, 'expired', 'expired', '已过期'],
    ['2099-01-01', false, true, 'pending', 'disabled', '尚未到期 · 未启用'],
    ['2099-01-01', true, false, 'pending', 'unavailable', '尚未到期 · 未连接'],
    ['2026-11-23', true, true, 'due', 'active', '当天到期'],
  ]) {
    const html = render(deadline, enabled, available);
    assert.match(html, new RegExp(`data-automation-status="${expectedState}"`));
    assert.match(html, new RegExp(`data-automation-availability="${expectedAvailability}"`));
    assert.match(html, new RegExp(`>${label}<`));
    assert.match(html, /<svg[^>]*aria-hidden="true"/);
    assert.match(html, /tabindex="0"/);
    assert.doesNotMatch(html, /已送达|已发送|通知成功|data-write|data-action/);
  }
  assert.match(render(null, true, true), /data-automation-availability="inactive".*填写到期日期/u);
  assert.match(render('2099-01-01', true, true, []), /data-automation-availability="inactive".*填写通知联系人/u);
  const failedConditions=makeAutomation('dueDate','deadline',{enabled:true,conditions:[{fieldId:'done',operator:'eq',value:true}]});
  assert.match(automationStatusMarkup(failedConditions,{values:{deadline:'2099-01-01',owner,done:false}},clock,
    new Map([['done',field('done','完成','checkbox')]]),true), /data-automation-availability="filtered"/);
});

test('due automation status requires every condition using the projected field type and value', () => {
  const notice = makeAutomation('dueDate', 'deadline', { conditions: [
    { fieldId: 'weight', operator: 'gte', value: 5 },
    { fieldId: 'creator', operator: 'eq', value: { personId: 'creator_a' } },
  ] });
  const fieldsById = new Map([
    ['weight', field('weight', '计算权重', 'formula')], ['creator', field('creator', '创建人', 'createdBy')],
  ]);
  const status = (weight, id) => automationStatusMarkup(notice, { values: {
    deadline: '2099-01-10', owner: [{ id: 'owner_a', name: '负责人' }], weight, creator: { id, name: '同名' },
  } }, '2026-11-23T12:00:00', fieldsById);
  assert.match(status(4, 'creator_a'), /data-automation-status="filtered".*计算权重/u);
  assert.match(status(8, 'creator_b'), /data-automation-status="filtered".*创建人/u);
  assert.match(status(8, 'creator_a'), /data-automation-status="pending"/u);
});

test('content reminders show when every monitored field depends on unavailable data', () => {
  const owner = [{ id:'owner' }];
  const fields = new Map([['outside', {id:'outside', title:'外部品名', type:'lookup'}], ['title', {id:'title', title:'标题', type:'text'}]]);
  const status = triggerFieldIds => automationStatusMarkup(
    makeAutomation('updated', 'outside', { enabled:true, triggerFieldIds }),
    { values:{ owner, title:'本表记录' } }, undefined, fields, true, new Set(['outside']),
  );
  assert.match(status(['outside']), /data-automation-status="inactive".*外部品名/u);
  assert.match(status(['outside', 'title']), /data-automation-status="active"/u);
});

test('automatic-task status names each missing field from the task configuration', () => {
  const owner = [{ id: 'owner_a', name: '负责人' }];
  const fieldsById = new Map([
    ['deadline', field('deadline', '提交 <截止> 日', 'date')],
    ['owner', field('owner', '值班 "负责人" & 替补', 'contact')],
  ]);
  const due = makeAutomation('dueDate', 'deadline', { enabled: true });
  const render = (task, values, fields = fieldsById) => automationStatusMarkup(task, { values },
    '2026-11-23T10:00:00', fields, true);
  assert.match(render(due, { owner }), /请填写「提交 &lt;截止&gt; 日」。/u);
  assert.match(render(due, { deadline: '2099-01-02' }), /请填写「值班 &quot;负责人&quot; &amp; 替补」。/u);
  assert.match(render(due, {}), /请填写「提交 &lt;截止&gt; 日」和「值班 &quot;负责人&quot; &amp; 替补」。/u);
  assert.match(render(due, {}, new Map()), /请填写到期日期和通知联系人。/u);
  assert.match(render(makeAutomation('updated', 'deadline', { enabled: true }), {}), /请填写「值班 &quot;负责人&quot; &amp; 替补」。/u);
});

test('due and change automations retain an ordered list of typed filter conditions', () => {
  const conditions = [
    { fieldId: 'done', operator: 'eq', value: false },
    { fieldId: 'owner', operator: 'notEmpty' },
    { fieldId: 'creator', operator: 'eq', value: { personId: 'creator_1' } },
  ];
  for (const [trigger, input] of [['dueDate', { offsetSeconds: -120 }], ['updated', {}]]) {
    const data = applySmartDocumentOperations(document(), [
      add(field('creator', '创建人', 'createdBy')),
      add(makeAutomation(trigger, 'deadline', { ...input, conditions })),
    ]);
    assert.deepEqual(data.tables[0].fields.at(-1).automationSettings.conditions, conditions);
    assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(data))), data);
  }
  assert.equal(saved('dueDate', 'deadline', { conditions: [] }).tables[0].fields.at(-1).automationSettings.conditions, undefined);
  assert.throws(() => saved('updated', 'deadline', { conditions, executeTime: 0 }), /到期.*时间/u);
});

test('due automation cannot save invalid condition references or discard a condition during field deletion', () => {
  const valid = { fieldId: 'done', operator: 'eq', value: false };
  const invalid = [
    null, {}, Array(SMART_DOCUMENT_LIMITS.conditions + 1).fill(valid),
    [{ ...valid, fieldId: 'notice' }], [{ ...valid, fieldId: 'remote' }],
    [{ ...valid, operator: 'unknown' }], [{ fieldId: 'done', operator: 'eq' }],
    [{ ...valid, value: { personId: 'creator_1' } }], [{ ...valid, metadata: {} }],
  ];
  for (const conditions of invalid) {
    assert.throws(() => saved('dueDate', 'deadline', { conditions }), /conditions/u);
  }
  assert.throws(() => saved('checked', 'done', { conditions: [] }), /conditions.*到期/u);
  const data = saved('dueDate', 'deadline', { conditions: [valid] });
  assert.throws(() => applySmartDocumentOperations(data, [{ type: 'field:remove', tableId, fieldId: 'done' }]), /conditions.*字段不存在/u);
  assert.deepEqual(data.tables[0].fields.at(-1).automationSettings.conditions, [valid]);
});

test('due automation migrates renames and protects referenced option values from deletion', () => {
  const conditions = [{ fieldId: 'status', operator: 'in', value: ['待办', '审核'] }];
  const data = applySmartDocumentOperations(document(), [
    add({ ...field('status', '状态', 'select'), options: ['待办', '审核', '完成'] }),
    add(makeAutomation('dueDate', 'deadline', { conditions })),
  ]);
  const replace = (options, choiceChanges) => ({
    type: 'field:update', tableId, fieldId: 'status', patch: { options }, ...(choiceChanges ? { choiceChanges } : {}),
  });
  const changed = applySmartDocumentOperations(data, [replace(['计划', '审核', '完成'], [{ from: '待办', to: '计划' }])]);
  assert.deepEqual(changed.tables[0].fields.at(-1).automationSettings.conditions, [{ ...conditions[0], value: ['计划', '审核'] }]);
  assert.throws(() => applySmartDocumentOperations(changed, [replace(['审核', '完成'], [{ from: '计划', to: null }])]), /自动任务.*选项/u);
  assert.throws(() => applySmartDocumentOperations(changed, [replace(['审核', '完成'])]), /conditions.*选项/u);
});

test('automation values stay null when records are added or updated', () => {
  const doc = saved('checked', 'done');
  const changed = applySmartDocumentOperations(doc, [
    { type: 'record:update', tableId, recordId: 'one', values: { done: true } },
    { type: 'record:add', tableId, record: { id: 'two', values: { done: true, notice: null } } },
    { type: 'record:duplicate', tableId, recordId: 'one' },
  ]);
  assert.ok(changed.tables[0].records.every(record => record.values.notice === null && !record.fieldUpdates?.some(entry => entry.fieldIds.includes('notice'))));
  assert.throws(() => applySmartDocumentOperations(doc, [{ type: 'record:update', tableId, recordId: 'one', values: { notice: true } }]), /不能直接编辑/);
  assert.throws(() => applySmartDocumentOperations(doc, [{ type: 'record:add', tableId, values: { notice: '发送' } }]), /不能直接编辑/);
  const malformed = structuredClone(doc);
  malformed.tables[0].records[0].values.notice = '发送';
  assert.throws(() => normalizeSmartDocument(malformed), /不能存放手填值/);
});

test('removing or changing automation dependencies fails atomically until the task is reconfigured', () => {
  const doc = saved('checked', 'done'), before = structuredClone(doc);
  for (const fieldId of ['done', 'owner']) {
    for (const operation of [
      { type: 'field:remove', tableId, fieldId },
      { type: 'field:update', tableId, fieldId, patch: { type: 'text' } },
    ]) {
      assert.throws(() => applySmartDocumentOperations(doc, [add(field('temporary', '临时', 'text')), operation]), /自动任务.*通知负责人/);
      assert.deepEqual(doc, before);
    }
  }
  const changed = applySmartDocumentOperations(doc, [
    { type: 'field:update', tableId, fieldId: 'notice', patch: { automationSettings: makeAutomation('updated', 'name').automationSettings } },
    { type: 'field:remove', tableId, fieldId: 'done' },
    { type: 'field:update', tableId, fieldId: 'notice', patch: { type: 'text' } },
    { type: 'field:remove', tableId, fieldId: 'owner' },
  ]);
  assert.deepEqual(changed.tables[0].fields.at(-1), field('notice', '通知负责人', 'text'));
});

test('automation can be saved with new dependency fields and copied with local references', () => {
  const doc = document();
  doc.tables[0].fields = [doc.tables[0].fields[0]];
  doc.tables[0].records[0].values = { name: '提交' };
  const configured = makeAutomation('checked', 'done');
  const changed = applySmartDocumentOperations(doc, [
    add(field('owner', '负责人', 'contact')), add(field('done', '完成', 'checkbox')), add(configured),
    { type: 'field:duplicate', tableId, fieldId: 'notice' },
    { type: 'table:duplicate', tableId },
  ]);
  for (const table of changed.tables) {
    const notices = table.fields.filter(item => item.type === 'automation');
    assert.equal(notices.length, 2);
    assert.notEqual(notices[0].id, notices[1].id);
    for (const item of notices) {
      assert.deepEqual(item.automationSettings, configured.automationSettings);
      assert.ok(table.records.every(record => record.values[item.id] === null));
    }
  }
});

test('smartTable API schema publishes the automation field and configured trigger properties', () => {
  const table = getAutomationSchema().$defs.ResourcePatch.properties.smartTable.properties.tables.items;
  const properties = table.properties.fields.items.properties;
  assert.ok(properties.type.enum.includes('automation'));
  const settings = properties.automationSettings;
  assert.deepEqual(settings.required, ['trigger', 'triggerFieldId']);
  assert.deepEqual(settings.dependentRequired, { contactFieldIds:['contactFieldId'] });
  assert.deepEqual(settings.properties.trigger.enum, ['checked', 'updated', 'dueDate']);
  assert.equal(settings.properties.executeTime.maximum, 86399);
  assert.equal(settings.properties.offsetSeconds.minimum, -365 * 86400);
  assert.equal(settings.properties.offsetSeconds.maximum, 365 * 86400);
  assert.equal(settings.properties.conditions.maxItems, SMART_DOCUMENT_LIMITS.conditions);
  assert.deepEqual(settings.properties.conditions.items.required, ['fieldId', 'operator']);
});

test('project ZIP round-trips reminder configuration and keeps notification status out of stored records', async () => {
  const smartTable = saved('dueDate', 'deadline', {
    executeTime: 34205, offsetSeconds: -3600, conditions: [{ fieldId: 'done', operator: 'eq', value: false }],
  });
  const project = renderFixture();
  project.resources = [createResource('smartTable', { id: 'reminder_table', name: '任务列表', smartTable })];
  const exported = await prepareLocalBackup({ project, assets: [] });
  const result = await readProjectBackup(exported.blob);
  assert.deepEqual(result.project.resources[0].smartTable, smartTable);
  assert.equal(result.project.resources[0].smartTable.tables[0].records[0].values.notice, null);
});
