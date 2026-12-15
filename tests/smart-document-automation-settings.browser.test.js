import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createPage } from '../public/core/wiki.js';
import { smartAutomationContactId } from '../public/smart-document-contact-actor.js';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';
import { hostWpsApplication } from './helpers/wps-application-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('due-date picker changes menu levels and defaults with the selected date field format', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, openAutomation, waitFor, setViewport, press } = await setup(t);
  await setViewport(375, 740);
  await evaluate(`
    sample.tables[0].fields.find(field => field.id === 'end').dateFormat = { pattern:'YYYY/MM/DD', showWeekday:false, showTime:true };
    sample.tables[0].fields.push({ id:'owner', title:'负责人', type:'contact' });
    await reopen();
  `);
  await openAutomation();
  await evaluate(`
    window.dueButton = () => fieldForm().querySelector('[data-automation-time-open]');
    window.dueMenu = () => fieldForm().querySelector('[data-automation-time-menu]');
    window.dueValue = () => fieldForm().elements.automationExecuteTime.value;
    setFieldInput('automationTrigger', 'dueDate');
  `);
  assert.deepEqual(await evaluate(`return [dueButton()?.textContent.trim(), dueValue()]`), ['统一时间 (8:30)', '30600']);
  await evaluate(`dueButton().click()`);
  assert.deepEqual(await evaluate(`
    const choices = [...dueMenu().querySelectorAll('[data-automation-time-value]')];
    const bounds = dueMenu().getBoundingClientRect();
    return [choices.length, choices[0].textContent, choices.at(-1).textContent,
      bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight];
  `), [48, '0:00', '23:30', true]);
  await evaluate(`dueMenu().querySelector('[data-automation-time-value="55800"]').click(); setFieldInput('automationTriggerFieldId', 'end'); dueButton().click()`);
  assert.deepEqual(await evaluate(`return [dueButton().textContent.trim(), dueValue(),
    [...dueMenu().querySelectorAll('button')].map(button => button.textContent.trim())]`),
  ['字段内填写的时间', '', ['字段内填写的时间', '统一时间']]);
  await evaluate(`dueMenu().querySelector('[data-automation-time-fixed]').click()`);
  assert.equal(await evaluate(`return dueMenu().querySelectorAll('[data-automation-time-value]').length`), 48);
  assert.equal(await evaluate(`return dueValue()`), '', 'opening the time list does not select a time');
  await press('Escape', 'Escape', 27);
  assert.deepEqual(await evaluate(`return [dueMenu().hidden, document.activeElement === dueButton(), dueValue()]`), [true, true, '']);
  await evaluate(`setFieldInput('automationTriggerFieldId', 'start')`);
  assert.deepEqual(await evaluate(`return [dueButton().textContent.trim(), dueValue()]`), ['统一时间 (15:30)', '55800']);
  await evaluate(`setFieldInput('automationTriggerFieldId', 'end'); dueButton().click(); editor.setEditable(false)`);
  await waitFor('dueMenu().hidden');
  assert.equal(await evaluate(`return dueButton().disabled`), true);
  await evaluate(`editor.setEditable(true); fieldForm().requestSubmit()`);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate(`return await editor.save()`), true);
  assert.deepEqual(await evaluate(`return sample.tables[0].fields.find(field => field.type === 'automation').automationSettings`),
    { trigger:'dueDate', triggerFieldId:'end', contactFieldId:'owner' });
  await evaluate(`await reopen(); const field = sample.tables[0].fields.find(field => field.type === 'automation');
    document.querySelector('[data-action=field-edit][data-field-id="' + field.id + '"]').click();`);
  await waitFor('fieldForm()');
  assert.deepEqual(await evaluate(`return [dueButton().textContent.trim(), dueValue()]`), ['字段内填写的时间', '']);
  await evaluate(`dueButton().click(); dueMenu().querySelector('[data-automation-time-fixed]').click();
    dueMenu().querySelector('[data-automation-time-value="55800"]').click(); fieldForm().requestSubmit();`);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate(`return await editor.save()`), true);
  await evaluate(`await reopen(); const field = sample.tables[0].fields.find(field => field.type === 'automation');
    document.querySelector('[data-action=field-edit][data-field-id="' + field.id + '"]').click();`);
  await waitFor('fieldForm()');
  assert.deepEqual(await evaluate(`return [dueButton().textContent.trim(), dueValue()]`), ['统一时间 (15:30)', '55800']);
});

test('changing the task type resets the source and deadline choice while retaining the recipient', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, openAutomation } = await setup(t);
  await evaluate(`
    sample.tables[0].fields.push(
      { id: 'owner', title: '负责人', type: 'contact' },
      { id: 'backup', title: '备选', type: 'contact' },
      { id: 'ready', title: '完成', type: 'checkbox' },
      { id: 'reviewed', title: '已验收', type: 'checkbox' },
    );
    sample.tables[0].fields.find(field => field.id === 'start').dateFormat = { pattern:'YYYY/MM/DD', showWeekday:false, showTime:true };
    await reopen();
  `);
  await openAutomation();
  const selections = () => evaluate(`return ['automationTrigger', 'automationTriggerFieldId', 'automationContactFieldId']
    .map(name => fieldForm().elements[name].value)`);
  assert.deepEqual(await selections(), ['checked', 'ready', 'owner']);
  assert.deepEqual(await evaluate(`return [...fieldForm().elements.automationTriggerFieldId.options].filter(option => option.value).map(option => option.value)`),
    ['ready', 'reviewed']);
  await evaluate(`setFieldInput('automationContactFieldId', 'backup'); setFieldInput('automationTriggerFieldId', 'reviewed');
    setFieldInput('automationTrigger', 'updated');`);
  assert.deepEqual(await selections(), ['updated', 'title', 'backup']);
  await evaluate(`setFieldInput('automationTriggerFieldId', 'amount'); setFieldInput('automationTrigger', 'dueDate');`);
  assert.deepEqual(await selections(), ['dueDate', 'start', 'backup']);
  const timing = () => evaluate(`return [fieldForm().querySelector('[data-automation-time-connector]').textContent,
    fieldForm().elements.automationExecuteTime.value, fieldForm().elements.automationExecuteTime.selectedOptions[0].textContent]`);
  assert.deepEqual(await timing(), ['于', '', '字段内填写的时间']);
  await evaluate(`setFieldInput('automationTriggerFieldId', 'end'); setFieldInput('automationExecuteTime', '55800');
    setFieldInput('automationTrigger', 'checked');`);
  assert.deepEqual(await selections(), ['checked', 'ready', 'backup']);
  await evaluate(`setFieldInput('automationTrigger', 'updated')`);
  assert.deepEqual(await selections(), ['updated', 'title', 'backup']);
  await evaluate(`setFieldInput('automationTrigger', 'dueDate')`);
  assert.deepEqual(await selections(), ['dueDate', 'start', 'backup']);
  assert.deepEqual(await timing(), ['于', '', '字段内填写的时间']);
  await evaluate(`setFieldInput('automationTriggerFieldId', 'end')`);
  assert.deepEqual(await timing(), ['于', '30600', '8:30']);
  assert.equal(await evaluate(`return fieldForm().elements.automationEnabled.checked`), false);
});

test('automation notifications are opt-in and preserve a legacy setting on cancel', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, shot } = await setup(t, { width: 1440, height: 950 });
  await evaluate(`
    sample.tables[0].fields.push(
      { id: 'complete', title: '已完成', type: 'checkbox' },
      { id: 'accept', title: '通知审批人', type: 'checkbox' },
      { id: 'reviewer', title: '审批人', type: 'contact' },
      { id: 'notice', title: '通知状态', type: 'automation', automationSettings: {
        trigger: 'checked', triggerFieldId: 'accept', contactFieldId: 'reviewer',
      } },
    );
    window.openNoticeSettings = () => document.querySelector('th[data-field-id=notice] [data-action=field-edit]').click();
    window.inboxOptions = {
      listNotifications: async () => ({ notices: [], unread: 0 }),
      markNotificationRead: async () => ({ notices: [], unread: 0 }),
    };
    await reopen();
    openNoticeSettings();
  `);
  await waitFor('fieldForm()');
  assert.equal(await evaluate('return fieldForm().elements.automationTriggerFieldId.value'), 'accept');
  assert.equal(await evaluate('return fieldForm().elements.automationEnabled?.disabled'), true, 'the unavailable notification switch is disabled');
  assert.match(await evaluate(`return fieldForm().querySelector('[data-automation-notification-status]').textContent`), /共享项目可以启用自动任务/);
  await evaluate('await reopen(true, inboxOptions); openNoticeSettings()');
  await waitFor('fieldForm()');
  assert.deepEqual(await evaluate('return [fieldForm().elements.automationEnabled.disabled, fieldForm().elements.automationEnabled.checked]'), [false, false]);
  assert.match(await evaluate(`return fieldForm().querySelector('[data-automation-notification-status]').textContent`), /络简收件箱/);
  await evaluate(`fieldForm().elements.automationEnabled.click(); fieldForm().querySelector('[data-action=panel-cancel]').click()`);
  assert.equal(await evaluate(`return editor.getDocument().tables[0].fields.find(field => field.id === 'notice').automationSettings.enabled`), undefined);
  await evaluate('openNoticeSettings()');
  await waitFor('fieldForm()');
  await evaluate('fieldForm().elements.automationEnabled.click()');
  await shot('smart-automation-notifications-enable');
  await evaluate('fieldForm().requestSubmit()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate(`return persisted.at(-1).tables[0].fields.find(field => field.id === 'notice').automationSettings.enabled`), true);
  await evaluate('await reopen(true, inboxOptions); openNoticeSettings()');
  await waitFor('fieldForm()');
  assert.equal(await evaluate('return fieldForm().elements.automationEnabled.checked'), true);
  await evaluate('editor.setEditable(false)');
  assert.equal(await evaluate('return fieldForm().elements.automationEnabled.disabled'), true);
  await evaluate('editor.setEditable(true); fieldForm().elements.automationEnabled.click(); fieldForm().requestSubmit()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate(`return persisted.at(-1).tables[0].fields.find(field => field.id === 'notice').automationSettings`), {
    trigger: 'checked', triggerFieldId: 'accept', contactFieldId: 'reviewer', enabled: false,
  });
});

test('an automation draft previews just authorized names and clears around history, table, access and saving', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const first = sample.tables[0];
    first.fields.push({ id:'done', title:'完成', type:'checkbox' }, { id:'reviewers', title:'审批人', type:'contact', multipleContacts:true },
      { id:'notice', title:'通知状态', type:'automation', automationSettings:{ trigger:'checked', triggerFieldId:'done', contactFieldId:'reviewers', enabled:true } });
    Object.assign(first.records[0].values, { done:false, reviewers:[{id:'safe', name:'旧人名'}, {id:'removed', name:'失去权限的成员'}] });
    sample.tables.push({ id:'other', title:'其他表', fields:[{id:'title', title:'事项', type:'text'}], records:[], views:[{id:'grid', title:'表格', type:'grid'}] });
    window.recipientReads = 0; window.participantReads = 0; window.holdRoster = false;
    await reopen(true, {
      actorContact:{id:'editor', name:'编辑者'},
      listNotifications:async () => ({ notices:[], unread:0 }),
      markNotificationRead:async () => ({ notices:[], unread:0 }),
      listNotificationRecipients:async ({signal}) => {
        recipientReads++;
        if (holdRoster) {
          window.blockedRoster = signal;
          await new Promise(resolve => {window.completeRoster = resolve;});
        }
        return { contacts:[{id:'safe', name:'WPS 账号尾号 safe'}] };
      },
      listProjectParticipants:async ({signal}) => {
        participantReads++;
        if (holdRoster) window.blockedNames = signal;
        return { contacts:[{id:'safe', name:'已授权审批人'},{id:'removed', name:'验证姓名未带来权限'}] };
      },
      onSave:doc => new Promise(resolve => { window.completeSave = () => { persisted.push(doc); resolve({ message:'已通知 1 位联系人' }); }; }),
    });
    window.reminder = () => document.querySelector('[data-automation-draft-reminder]');
    window.editCheck = () => document.querySelector('[data-cell-record=a][data-cell-field=done]').click();
    window.action = name => document.querySelector('.sd-top-actions [data-action='+name+']').click();
  `);
  assert.deepEqual(await evaluate('return [reminder()?.hidden,recipientReads,participantReads]'), [true, 0, 0]);
  await evaluate('editCheck()');
  await waitFor(`reminder()?.textContent === '保存后提醒已授权审批人'`);
  assert.deepEqual(await evaluate('return [reminder().hidden,recipientReads,participantReads,persisted.length]'), [false, 1, 1, 0]);
  await evaluate(`await editor.flush(); action('undo')`);
  await waitFor('reminder()?.hidden && !reminder().textContent');
  await evaluate(`action('redo')`);
  await waitFor(`reminder()?.textContent === '保存后提醒已授权审批人'`);
  assert.deepEqual(await evaluate('return [recipientReads,participantReads]'), [1, 1]);

  await evaluate(`await editor.selectView('grid', {tableId:'other'})`);
  assert.deepEqual(await evaluate('return [reminder().hidden,reminder().textContent]'), [true, '']);
  await evaluate(`await editor.selectView('grid', {tableId:'t'})`);
  await waitFor(`reminder()?.textContent === '保存后提醒已授权审批人'`);
  await evaluate('editor.setEditable(false)');
  assert.deepEqual(await evaluate('return [reminder().hidden,reminder().textContent]'), [true, '']);
  await evaluate('holdRoster = true; editor.setEditable(true)');
  await waitFor('Boolean(window.completeRoster)');
  assert.deepEqual(await evaluate(`
    editor.setActorContact(null); holdRoster = false; completeRoster();
    await Promise.resolve();
    return [blockedRoster === blockedNames, blockedRoster.aborted, reminder().hidden, reminder().textContent];
  `), [true, true, true, '']);
  await evaluate(`editor.setActorContact({id:'other-editor',name:'另一位编辑者'})`);
  await waitFor(`reminder()?.textContent === '保存后提醒已授权审批人'`);
  assert.deepEqual(await evaluate('return [recipientReads,participantReads]'), [3, 3]);

  await evaluate('window.saving = editor.save()');
  await waitFor('window.completeSave');
  assert.deepEqual(await evaluate('return [reminder().hidden,reminder().textContent,persisted.length]'), [true, '', 0]);
  assert.equal(await evaluate('completeSave(); return await saving'), true);
  assert.deepEqual(await evaluate(`return [reminder().hidden,persisted[0].tables[0].records[0].values.done,document.querySelector('[data-smart-status]').textContent]`),
    [true, true, '已通知 1 位联系人']);
});

test('a read-only editor can view and mark its own inbox notifications read', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, setViewport, press, shot } = await setup(t, { width: 1440, height: 950 });
  await evaluate(`
    window.inboxFixture = [
      { id: 'new', tableTitle: '项目任务', fieldTitle: '到期提醒', recordTitle: '核对合同', trigger: 'dueDate', createdAt: '2026-11-23T01:30:00Z' },
      { id: 'old', tableTitle: '项目任务', fieldTitle: '变更通知', recordTitle: '准备交付', trigger: 'updated', createdAt: '2026-11-22T01:30:00Z', readAt: '2026-11-22T10:00:00Z' },
    ];
    window.markedNotices = [];
    const snapshot = () => ({ notices: structuredClone(inboxFixture), unread: inboxFixture.filter(notice => !notice.readAt).length });
    await reopen(false, {
      listNotifications: async () => snapshot(),
      markNotificationRead: async id => {
        if (window.failMarkNotice) throw Error('暂时无法标为已读');
        markedNotices.push(id);
        inboxFixture.find(notice => notice.id === id).readAt = '2026-11-23T02:00:00Z';
        return snapshot();
      },
    });
  `);
  await waitFor(`document.querySelector('[data-smart-notifications-open]')`);
  await waitFor(`document.querySelector('[data-smart-notifications-count]')?.textContent.trim() === '1'`);
  await evaluate(`document.querySelector('[data-smart-notifications-open]').click()`);
  await waitFor(`document.querySelector('[data-smart-notification-id=new]')`);
  assert.match(await evaluate(`return document.querySelector('[data-smart-notification-id=new]').textContent`), /到期提醒.*项目任务.*核对合同/s);
  assert.equal(await evaluate(`
    const pane = document.querySelector('[data-smart-notifications-pane]');
    const rect = pane.getBoundingClientRect();
    return getComputedStyle(pane).position === 'absolute' && rect.left > innerWidth / 2 && rect.top < 80;
  `), true, 'the desktop inbox opens beneath the top-right toolbar');
  await shot('smart-notifications-inbox');
  await setViewport(375, 690);
  assert.equal(await evaluate(`
    const pane = document.querySelector('[data-smart-notifications-pane]').getBoundingClientRect();
    return pane.width > 250 && pane.left >= 0 && pane.right <= innerWidth && pane.top >= 0 && pane.top < 80 && pane.bottom <= innerHeight;
  `), true);
  await evaluate(`document.querySelector('[data-smart-notifications-filter=unread]').click()`);
  assert.equal(await evaluate(`return !!document.querySelector('[data-smart-notification-id=old]')`), false);
  await shot('smart-notifications-inbox-narrow');
  await evaluate(`window.failMarkNotice = true; document.querySelector('[data-smart-notification-mark-read=new]').click()`);
  await waitFor(`document.querySelector('[data-smart-notifications-status]')?.textContent === '暂时无法标为已读'`);
  assert.equal(await evaluate(`return document.querySelector('[data-smart-notifications-count]').textContent.trim()`), '1');
  assert.equal(await evaluate(`return document.querySelector('[data-smart-notification-id=new]').hasAttribute('data-unread')`), true);
  await evaluate(`window.failMarkNotice = false; document.querySelector('[data-smart-notification-mark-read=new]').click()`);
  await waitFor(`document.querySelector('[data-smart-notifications-count]').hidden`);
  assert.deepEqual(await evaluate('return markedNotices'), ['new']);
  assert.match(await evaluate(`return document.querySelector('[data-smart-notifications-pane]').textContent`), /没有未读通知/);
  await press('Escape', 'Escape', 27);
  assert.equal(await evaluate(`return !!document.querySelector('[data-smart-notifications-pane]')`), false);
  assert.equal(await evaluate(`return document.activeElement.matches('[data-smart-notifications-open]')`), true);
  assert.equal(await evaluate('return editor.isDirty()'), false);
});

test('the project inbox opens committed source records by their original IDs', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await setup(t);
  await evaluate(`
    const { mountSmartDocumentHost } = await import('/typed-smart-document.js');
    editor.destroy();
    const copy = title => {
      const document = structuredClone(sample);
      document.tables[0].records[0].values.title = title;
      return document;
    };
    const current = copy('独立表记录');
    current.tables.push({ ...copy('独立表第二张数据表记录').tables[0], id: 'second', title: '第二张数据表' });
    const project = {
      id: 'project', resources: [{ id: 'resource', type: 'smartTable', name: '独立表', smartTable: current }],
      pages: [{ id: 'wiki', blocks: [{ id: 'table', type: 'smartTable', smartTable: copy('页面原记录') }] }],
      home: { modules: [{ id: 'module', type: 'content', block: { id: 'table', type: 'smartTable', smartTable: copy('首页原记录') } }] },
    };
    window.noticeRequests = [];
    const notice = (id, sourceId, tableId, recordId = 'a') => ({
      id, sourceId, tableId, recordId, trigger: 'contactAdded', createdAt: '2026-11-23T01:30:00Z', readAt: '2026-11-23T04:30:00Z',
    });
    const notices = [notice('current', 'resource:resource', 'second'), notice('page', 'page:wiki:table', 't'),
      notice('home', 'home:module:table', 't'), notice('missing', 'page:wiki:table', 't', 'deleted'),
      notice('old-source', 'resource:deleted', 't')];
    window.noticeSession = {
      project, authoritative: structuredClone(project), writable: false, isShared: true, role: 'viewer', workspace: { workspaceId: 'workspace' },
      room: { projectId: project.id, clientId: 'browser', authProvider: 'wps', token: 'viewer', wpsIdentity: { appId: 'app', companyId: 'org', userId: 'reader' } },
      async request(path, body, options) {
        noticeRequests.push({ path, method: options.method });
        return { notices, unread: 0 };
      },
    };
    window.noticeHost = mountSmartDocumentHost(document.querySelector('#app'), { session: noticeSession, resourceId: 'resource' });
    window.openNoticeInbox = () => document.querySelector('[data-smart-notifications-open]').click();
    window.noticeButton = id => document.querySelector('[data-smart-notification-open-record=' + id + ']');
    openNoticeInbox();
  `);
  await waitFor(`document.querySelector('[data-smart-notification-id=current]')`);
  assert.deepEqual(await evaluate(`return ['current', 'page', 'home', 'missing', 'old-source'].map(id => noticeButton(id)?.textContent ?? null)`),
    ['查看记录', '查看记录', '查看记录', null, null]);
  await evaluate(`noticeButton('current').click()`);
  await waitFor(`document.querySelector('.sd-record-detail')?.textContent.includes('独立表第二张数据表记录')`);
  assert.equal(await evaluate(`return !!document.querySelector('.sd-record-detail [data-cell-record]')`), false);
  await evaluate(`document.querySelector('.sd-record-detail [data-action=detail-close]').click(); openNoticeInbox()`);
  await waitFor(`noticeButton('page')`);
  await evaluate(`noticeSession.project.pages[0].blocks[0].smartTable.tables[0].records[0].values.title = '未确认的页面改动'; noticeButton('page').click()`);
  await waitFor(`document.querySelector('.sd-reader-detail')?.textContent.includes('页面原记录')`);
  assert.equal(await evaluate(`return document.querySelector('.sd-reader-detail').textContent.includes('未确认的页面改动')`), false);
  await evaluate(`document.querySelector('.sd-panel [data-action=panel-cancel]').click(); openNoticeInbox()`);
  await waitFor(`noticeButton('home')`);
  await evaluate(`noticeButton('home').click()`);
  await waitFor(`document.querySelector('.sd-reader-detail')?.textContent.includes('首页原记录')`);
  await evaluate(`document.querySelector('.sd-panel [data-action=panel-cancel]').click(); openNoticeInbox()`);
  await waitFor(`noticeButton('page')`);
  await evaluate(`noticeSession.authoritative.pages[0].archived = true; noticeButton('page').click()`);
  await waitFor(`document.querySelector('[data-smart-notifications-status]')?.textContent.includes('不存在')`);
  assert.equal(await evaluate(`return !!noticeButton('page')`), false);
  await evaluate(`noticeSession.room.token = 'another-session'; noticeButton('home').click()`);
  await waitFor(`document.querySelector('[data-smart-notifications-status]')?.textContent.includes('会话')`);
  assert.equal(await evaluate(`return !!document.querySelector('.sd-reader-detail')`), false);
  await evaluate(`
    document.querySelector('[data-smart-notifications-close]').click();
    noticeSession.room.token = 'viewer';
    noticeSession.writable = true;
    noticeHost.refresh();
    document.querySelector('.sd-tab-list [data-table-id=t]').click();
  `);
  await waitFor(`document.querySelector('.sd-tab-list [data-table-id=t][aria-current=true]')`);
  await evaluate(`
    const input = document.querySelector('.sd-stage input[data-cell-record=a][data-cell-field=title]');
    input.value = '仍待保存的当前表格草稿';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    openNoticeInbox();
  `);
  await waitFor(`noticeButton('current') && !noticeButton('current').disabled`);
  await evaluate(`noticeButton('current').click()`);
  await waitFor(`document.querySelector('.sd-record-detail [data-cell-record=a][data-cell-field=title]')?.value === '独立表第二张数据表记录'`);
  assert.deepEqual(await evaluate(`return [noticeHost.isDirty(), noticeHost.getDocument().tables[0].records[0].values.title,
    noticeSession.authoritative.resources[0].smartTable.tables[0].records[0].values.title]`), [true, '仍待保存的当前表格草稿', '独立表记录']);
  assert.equal(await evaluate(`return noticeRequests.every(request => request.path === '/api/projects/project/smart-notifications' && request.method === 'GET')`), true);
});

for (const scenario of [{
  label: 'formula',
  result: { type: 'formula', formula: '=IF(SUM(stock![amount])>=10,"达标","未达标")' },
  input: { id: 'amount', title: '数量', type: 'number' },
  values: [8, 12, 13],
  expected: ['未达标', '达标'],
}, {
  label: 'text replacement',
  result: { type: 'textReplace', transformSettings: { sourceFieldId: 'source', searchText: '草稿' } },
  link: { id: 'source', title: '关联库存', type: 'recordLink', recordLinkSettings: { tableId: 'stock', multiple: false } },
  input: { id: 'title', title: '物料名', type: 'text' },
  values: ['图纸', '草稿清单', '清单'],
  expected: ['图纸', '清单'],
}]) test(`a shared automatic task previews and sends a notice when a cross-table ${scenario.label} result changes`, {
  skip: !executable, timeout: 60000,
}, async t => {
  const host = await hostWpsApplication({ automationTickMs: 0 });
  t.after(() => host.close());
  const cookie = await host.nodeLogin();
  const contactId = smartAutomationContactId({ appId: 'browser_fixture_app', companyId: 'company', userId: 'owner' });
  const resourceId = 'formula_task_table', pageId = 'formula_task_page';
  const [original, firstEdit, secondEdit] = scenario.values;
  const [originalResult, changedResult] = scenario.expected;
  const smartTable = { version: 1, activeTableId: 'work', tables: [{
    id: 'work', title: '数量核对',
    fields: [
      { id: 'title', title: '事项', type: 'text' },
      { id: 'result', title: '计算结果', ...scenario.result },
      { id: 'owner', title: '负责人', type: 'contact' },
      ...(scenario.link ? [scenario.link] : []),
    ],
    records: [{ id: 'task', values: { title: '合成工单', owner: [{ id: contactId, name: '负责人' }],
      ...(scenario.link ? { source: ['item'] } : {}) } }],
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }, {
    id: 'stock', title: '库存',
    fields: [scenario.input],
    records: [{ id: 'item', values: { [scenario.input.id]: original } }],
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] };
  const created = await host.request('/api/projects', { cookie, body: {
    name: '公式触发验证', accessMode: 'wps',
    pages: [createPage('数量核对', { id: pageId, kind: 'smartTable', resourceId })],
    resources: [{ id: resourceId, name: '数量核对', type: 'smartTable', smartTable }],
  } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { project, token } = created.data;
  const base = `/api/projects/${project.id}`;
  const grid = 'document.querySelector(".sd-editor [data-smart-grid]")';
  const { evaluate, waitFor, openAutomation } = await setup(t, { width: 1440, height: 1000 }, {
    url: `${host.url}/?project=${project.id}#/page/${pageId}`,
    cookie,
    ready: `document.querySelector('#join-form [name=password]')?.disabled || ${grid}`,
  });
  await evaluate(`document.querySelector('#join-form')?.requestSubmit()`);
  await waitFor(`window.WenShu?.state().projectId === ${JSON.stringify(project.id)} && WenShu.state().writable
    && WenShu.state().status === 'synced' && !document.querySelector('dialog[open]') && ${grid}`);

  const inbox = async () => {
    const reply = await host.request(`${base}/smart-notifications`, { token });
    assert.equal(reply.status, 200);
    return reply.data;
  };
  const savedTable = async tableId => {
    const reply = await host.request(base, { token });
    assert.equal(reply.status, 200);
    const resource = reply.data.project.resources.find(item => item.id === resourceId);
    return resource.smartTable.tables.find(table => table.id === tableId);
  };
  let revision = project.revision;
  const save = async () => {
    await evaluate(`document.querySelector('.sd-top-actions [data-action=save]').click()`);
    await waitFor(`WenShu.state().revision === ${++revision} && WenShu.state().status === 'synced'
      && document.querySelector('[data-smart-status]')?.textContent.includes('已保存')`);
  };
  const selectTable = async tableId => {
    const tab = `.sd-tab-list [data-table-id=${tableId}]`;
    await evaluate(`document.querySelector(${JSON.stringify(tab)}).click()`);
    await waitFor(`document.querySelector(${JSON.stringify(`${tab}[aria-current=true]`)})`);
  };
  const sourceCell = `input[data-cell-record=item][data-cell-field=${scenario.input.id}]`;
  const reminder = `document.querySelector('[data-automation-draft-reminder]')`;
  const editSource = value => evaluate(`
    const input = document.querySelector(${JSON.stringify(sourceCell)});
    input.value = ${JSON.stringify(String(value))};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  `);
  const resultCell = `document.querySelector('[data-record-row=task]')
    ?.cells[document.querySelector('th[data-field-id=result]')?.cellIndex]?.textContent.trim()`;

  assert.equal(await evaluate(`return ${resultCell}`), originalResult);
  await openAutomation('计算结果变更');
  await evaluate(`setFieldInput('automationTrigger', 'updated')`);
  assert.equal(await evaluate(`return [...fieldForm().elements.automationTriggerFieldId.options]
    .some(option => option.value === 'result' && !option.disabled)`), true);
  await evaluate(`
    setFieldInput('automationTriggerFieldId', 'result');
    setFieldInput('automationContactFieldId', 'owner');
    fieldForm().elements.automationEnabled.click();
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  await save();
  assert.deepEqual((await savedTable('work')).fields.find(field => field.title === '计算结果变更').automationSettings, {
    trigger: 'updated', triggerFieldId: 'result', contactFieldId: 'owner', enabled: true,
  });
  assert.deepEqual(await inbox(), { notices: [], unread: 0 });

  await selectTable('stock');
  await editSource(firstEdit);
  await waitFor(`${reminder}?.textContent.includes('保存后提醒')`);
  assert.deepEqual(await inbox(), { notices: [], unread: 0 });
  await save();
  assert.equal((await savedTable('stock')).records[0].values[scenario.input.id], firstEdit);
  const delivered = await inbox();
  assert.deepEqual(delivered.notices.map(({ tableId, recordId, trigger }) => [tableId, recordId, trigger]), [['work', 'task', 'updated']]);
  assert.equal(delivered.unread, 1);

  await editSource(secondEdit);
  assert.equal(await evaluate(`return ${reminder}?.hidden`), true);
  await save();
  assert.equal((await savedTable('stock')).records[0].values[scenario.input.id], secondEdit);
  assert.deepEqual(await inbox(), delivered);
  await selectTable('work');
  assert.equal(await evaluate(`return ${resultCell}`), changedResult);
  await evaluate(`document.querySelector('[data-smart-notifications-open]').click()`);
  await waitFor(`document.querySelector('[data-smart-notification-id]')`);
  assert.match(await evaluate(`return document.querySelector('[data-smart-notification-id]').textContent`), /计算结果变更.*内容有变更.*合成工单/su);
});

test('a shared automatic task on scoped modification time ignores unrelated edits', {
  skip: !executable, timeout: 60000,
}, async t => {
  const host = await hostWpsApplication({ automationTickMs: 0 });
  t.after(() => host.close());
  const cookie = await host.nodeLogin();
  const contactId = smartAutomationContactId({ appId: 'browser_fixture_app', companyId: 'company', userId: 'owner' });
  const resourceId = 'audit_watch_table', pageId = 'audit_watch_page';
  const smartTable = { version: 1, activeTableId: 'work', tables: [{
    id: 'work', title: '任务',
    fields: [
      { id: 'title', title: '事项', type: 'text' },
      { id: 'score', title: '评分', type: 'number' },
      { id: 'modified', title: '评分修改时间', type: 'updatedAt', trackedFieldIds: ['score'] },
      { id: 'owner', title: '负责人', type: 'contact' },
    ],
    records: [{ id: 'task', values: { title: '原始任务', score: 1, owner: [{ id: contactId, name: '负责人' }] } }],
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] };
  const created = await host.request('/api/projects', { cookie, body: {
    name: '修改时间提醒验收', accessMode: 'wps',
    pages: [createPage('任务', { id: pageId, kind: 'smartTable', resourceId })],
    resources: [{ id: resourceId, name: '任务', type: 'smartTable', smartTable }],
  } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { project, token } = created.data;
  const base = `/api/projects/${project.id}`;
  const grid = 'document.querySelector(".sd-editor [data-smart-grid]")';
  const { evaluate, waitFor, openAutomation } = await setup(t, { width: 1200, height: 900 }, {
    url: `${host.url}/?project=${project.id}#/page/${pageId}`, cookie,
    ready: `document.querySelector('#join-form [name=password]')?.disabled || ${grid}`,
  });
  await evaluate(`document.querySelector('#join-form')?.requestSubmit()`);
  await waitFor(`WenShu.state().projectId === ${JSON.stringify(project.id)} && WenShu.state().writable
    && WenShu.state().status === 'synced' && !document.querySelector('dialog[open]') && ${grid}`);
  let revision = project.revision;
  const save = async () => {
    await evaluate(`document.querySelector('.sd-top-actions [data-action=save]').click()`);
    await waitFor(`WenShu.state().revision === ${++revision} && WenShu.state().status === 'synced'
      && document.querySelector('[data-smart-status]')?.textContent.includes('已保存')`);
  };
  const inbox = async () => {
    const reply = await host.request(`${base}/smart-notifications`, { token });
    assert.equal(reply.status, 200);
    return reply.data;
  };
  const edit = (fieldId, value) => evaluate(`
    const control = document.querySelector('[data-cell-record=task][data-cell-field=${fieldId}]');
    control.value = ${JSON.stringify(value)};
    control.dispatchEvent(new Event('input', { bubbles: true }));
  `);
  const reminder = "document.querySelector('[data-automation-draft-reminder]')";
  await openAutomation('评分变更');
  await evaluate(`
    setFieldInput('automationTrigger', 'updated');
    setFieldInput('automationTriggerFieldId', 'modified');
    setFieldInput('automationContactFieldId', 'owner');
    fieldForm().elements.automationEnabled.click();
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  await save();

  await edit('title', '只更改标题');
  assert.equal(await evaluate(`return ${reminder}?.hidden`), true);
  await save();
  assert.deepEqual(await inbox(), { notices: [], unread: 0 });

  await edit('score', '2');
  await waitFor(`${reminder}?.textContent.includes('保存后提醒') && !${reminder}.hidden`);
  assert.deepEqual(await inbox(), { notices: [], unread: 0 });
  await save();
  const delivered = await inbox();
  assert.equal(delivered.unread, 1);
  assert.deepEqual(delivered.notices.map(({ recordId, recordTitle, fieldTitle, trigger }) =>
    [recordId, recordTitle, fieldTitle, trigger]), [['task', '只更改标题', '评分变更', 'updated']]);
  const committed = await host.request(base, { token });
  const saved = committed.data.project.resources[0].smartTable.tables[0];
  assert.equal(saved.records[0].values.score, 2);
  assert.deepEqual(saved.fields.find(field => field.id === 'modified').trackedFieldIds, ['score']);
  assert.equal(saved.fields.find(field => field.title === '评分变更').automationSettings.triggerFieldId, 'modified');
});

for (const acrossFiles of [false, true]) test(`a shared automatic task previews and delivers automatic association changes ${acrossFiles ? 'across project files' : 'within one file'}`, {
  skip: !executable, timeout: 60000,
}, async t => {
  const host = await hostWpsApplication({ automationTickMs:0 });
  t.after(() => host.close());
  const cookie = await host.nodeLogin();
  const contactId = smartAutomationContactId({ appId:'browser_fixture_app', companyId:'company', userId:'owner' });
  const resourceId = 'auto_match_table', pageId = 'auto_match_page';
  const stockResourceId = 'stock_file', stockPageId = 'stock_page';
  const grid = [{ id:'grid', title:'表格', type:'grid' }];
  const smartTable = { version:1, activeTableId:'work', tables:[{
    id:'work', title:'用料单', fields:[
      { id:'title', title:'事项', type:'text' }, { id:'code', title:'编号', type:'number' },
      { id:'owner', title:'负责人', type:'contact' },
      { id:'match', title:'自动关联库存', type:'recordLink', recordLinkSettings:{
        tableId:'stock', ...(acrossFiles ? { sourceResourceId:stockResourceId } : {}),
        mode:'automatic', multiple:true, rules:[{ currentFieldId:'code', targetFieldId:'amount' }],
      } },
    ], records:[{ id:'task', values:{ title:'合成工单', code:12, owner:[{ id:contactId, name:'负责人' }] } }], views:grid,
  }, {
    id:'stock', title:'库存', fields:[{ id:'title', title:'物料名', type:'text' }, { id:'amount', title:'编号', type:'number' }],
    records:[{ id:'item', values:{ title:'模型甲', amount:8 } }], views:grid,
  }] };
  const pages = [createPage('用料单', { id:pageId, kind:'smartTable', resourceId })];
  const resources = [{ id:resourceId, name:'用料单', type:'smartTable', smartTable }];
  if (acrossFiles) {
    pages.push(createPage('库存', { id:stockPageId, kind:'smartTable', resourceId:stockResourceId }));
    resources.push({ id:stockResourceId, name:'库存', type:'smartTable', smartTable:{
      version:1, activeTableId:'stock', tables:[smartTable.tables.pop()],
    } });
  }
  const created = await host.request('/api/projects', { cookie, body:{
    name:'自动关联提醒', accessMode:'wps', pages, resources,
  } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { project, token } = created.data;
  const base = `/api/projects/${project.id}`;
  const gridElement = 'document.querySelector(".sd-editor [data-smart-grid]")';
  const { evaluate, waitFor, openAutomation } = await setup(t, { width:1440, height:1000 }, {
    url:`${host.url}/?project=${project.id}#/page/${pageId}`, cookie,
    ready:`document.querySelector('#join-form [name=password]')?.disabled || ${gridElement}`,
  });
  await evaluate(`document.querySelector('#join-form')?.requestSubmit()`);
  await waitFor(`WenShu.state().projectId === ${JSON.stringify(project.id)} && WenShu.state().writable
    && WenShu.state().status === 'synced' && !document.querySelector('dialog[open]') && ${gridElement}`);
  const inbox = async () => {
    const result = await host.request(`${base}/smart-notifications`, { token });
    assert.equal(result.status, 200);
    return result.data;
  };
  let revision = project.revision;
  const save = async () => {
    await evaluate(`document.querySelector('.sd-top-actions [data-action=save]').click()`);
    await waitFor(`WenShu.state().revision === ${++revision} && WenShu.state().status === 'synced'
      && document.querySelector('[data-smart-status]')?.textContent.includes('已保存')`);
  };
  const switchTable = async tableId => {
    if (acrossFiles) {
      await evaluate(`location.hash = '#/page/${tableId === 'stock' ? stockPageId : pageId}';`);
    } else await evaluate(`document.querySelector('.sd-tab-list [data-table-id=${tableId}]').click()`);
    await waitFor(`document.querySelector('.sd-tab-list [data-table-id=${tableId}][aria-current=true]')`);
  };
  const edit = (fieldId, value) => evaluate(`
    const cell = document.querySelector('input[data-cell-record=item][data-cell-field=${fieldId}]');
    cell.value = ${JSON.stringify(value)};
    cell.dispatchEvent(new Event('input', { bubbles:true }));
  `);
  const preview = `document.querySelector('[data-automation-draft-reminder]')`;
  await openAutomation('关联变更提醒');
  await evaluate(`
    setFieldInput('automationTrigger', 'updated');
    setFieldInput('automationTriggerFieldId', 'match');
    setFieldInput('automationContactFieldId', 'owner');
    fieldForm().elements.automationEnabled.click();
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  await save();
  assert.deepEqual(await inbox(), { notices:[], unread:0 });

  await switchTable('stock');
  await edit('amount', '12');
  await waitFor(`${preview}?.textContent.includes('保存后提醒')`);
  assert.deepEqual(await inbox(), { notices:[], unread:0 });
  await save();
  const delivered = await inbox();
  assert.deepEqual(delivered.notices.map(({ sourceId, tableId, recordId, trigger }) => [sourceId, tableId, recordId, trigger]),
    [[`resource:${resourceId}`,'work','task','updated']]);
  assert.equal(delivered.unread, 1);

  await edit('title', '模型新名称');
  assert.equal(await evaluate(`return ${preview}?.hidden`), true);
  await save();
  assert.deepEqual(await inbox(), delivered);
  await switchTable('work');
  await waitFor(`document.querySelector('[data-action=record-detail][data-record-id=item]')?.textContent.includes('模型新名称')`);
  await evaluate(`document.querySelector('[data-smart-notifications-open]').click()`);
  await waitFor(`document.querySelector('[data-smart-notification-id]')`);
  assert.match(await evaluate(`return document.querySelector('[data-smart-notification-id]').textContent`), /关联变更提醒.*内容有变更.*合成工单/su);
});

async function setup(t, viewport, { url, cookie, ready = 'window.ready' } = {}) {
  if (!url) {
    const host = await hostSmartDocument();
    t.after(() => host.close());
    url = host.url;
  }
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const setViewport = (width, height) => cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
  const press = async (key, code, windowsVirtualKeyCode) => {
    const params = { key, code, windowsVirtualKeyCode };
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...params, ...(key === 'Enter' ? { text: '\r' } : {}) }, sessionId);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...params }, sessionId);
  };
  const evaluate = async code => {
    const response = await cdp.send('Runtime.evaluate', {
      expression: `(async () => {${code}})()`, awaitPromise: true, returnByValue: true,
    }, sessionId);
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    return response.result.value;
  };
  const waitFor = async expression => {
    for (let i = 0; i < 240; i++) {
      if (await evaluate(`return Boolean(${expression})`)) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`Timed out waiting for ${expression}`);
  };
  if (viewport) await setViewport(viewport.width, viewport.height);
  if (cookie) {
    const [name, value] = cookie.split('=');
    const result = await cdp.send('Network.setCookie', { name, value, url, path: '/api', httpOnly: true, sameSite: 'Lax' }, sessionId);
    assert.equal(result.success, true);
  }
  await cdp.send('Page.navigate', { url }, sessionId);
  await waitFor(ready);
  await evaluate(`
    window.fieldForm = () => document.querySelector('[data-panel-form]');
    window.setFieldInput = (name, value) => {
      const control = fieldForm().elements[name];
      control.value = value;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    window.quickCreateSource = name => {
      const control = fieldForm().elements[name];
      const create = [...control.options].find(option => option.textContent.includes('创建') && !option.disabled);
      setFieldInput(name, create.value);
    };
  `);
  async function openAutomation(title = '到期提醒') {
    await evaluate(`document.querySelector('[data-action=field-add]').click()`);
    await waitFor('fieldForm()');
    await evaluate(`
      fieldForm().querySelector('[data-field-type-toggle]').click();
      fieldForm().querySelector('[data-choose-type=automation]')?.click();
      setFieldInput('title', ${JSON.stringify(title)});
    `);
  }
  async function shot(name) {
    const directory = process.env.WENSHU_SMART_SCREENSHOT_DIR;
    if (!directory) return;
    await mkdir(directory, { recursive: true });
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
    await writeFile(path.join(directory, `${name}.png`), Buffer.from(data, 'base64'));
  }
  return { evaluate, waitFor, openAutomation, setViewport, press, shot };
}

test('date header reminders open a quick draft, transfer custom time, and save several monitored and contact fields', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor, shot, setViewport } = await setup(t, { width: 1440, height: 950 });
  await evaluate(`
    sample.tables[0].fields.push({ id: 'owner', type: 'contact', title: '负责人' },
      { id: 'reviewer', type: 'contact', title: '审核人' });
    sample.tables[0].fields.find(field => field.id === 'end').dateFormat = { pattern:'YYYY/MM/DD', showWeekday:false, showTime:true };
    await reopen();
  `);
  const openHeader = async field => {
    await evaluate(`document.querySelector('[data-action=field-menu][data-field-id=${field}]').click()`);
    await waitFor('document.querySelector(".sd-floating-menu")');
    return evaluate(`return [...document.querySelectorAll('.sd-floating-menu [data-menu-choice]')].map(button => button.textContent);`);
  };
  const selectRule = async kind => {
    await evaluate(`document.querySelector('[data-menu-choice=date-reminder-${kind}]').click()`);
    await waitFor('fieldForm()');
    return evaluate(`return [fieldForm().closest('[role=dialog]').getAttribute('aria-label'),
      !!fieldForm().querySelector('[data-date-reminder-quick]'), fieldForm().querySelector('[type=submit]').disabled];`);
  };
  const choices = await openHeader('end');
  const hide = choices.indexOf('隐藏字段');
  assert.deepEqual(choices.slice(hide + 1, hide + 3), ['到期后提醒', '内容变更后提醒']);
  await evaluate(`document.querySelector('.sd-grid-scroll').dispatchEvent(new Event('scroll'))`);
  assert.equal(await evaluate(`return !!document.querySelector('[data-menu-choice=date-reminder-due]')`), true,
    'a delayed grid scroll event at the captured position leaves the menu open');
  await shot('smart-date-reminder-menu');
  assert.deepEqual(await selectRule('due'), ['到期后提醒', true, true]);
  assert.deepEqual(await evaluate(`return [fieldForm().elements.reminderDate.value, fieldForm().elements.reminderTime.value,
    fieldForm().elements.reminderOffset.value, fieldForm().querySelectorAll('datalist option').length]`), ['end', '00:00', '0', 48]);
  await shot('smart-date-reminder-quick-due');
  assert.match(await evaluate(`return fieldForm().querySelector('[data-date-reminder-quick]').textContent`), /共享项目可以启用自动任务/);
  assert.equal(await evaluate('return editor.isDirty()'), false);
  await evaluate(`
    window.chooseReminderField = (picker, id) => {
      const control = fieldForm().querySelector('[data-automation-fields="' + picker + '"]');
      control.querySelector('details').open = true;
      control.querySelector('input[value="' + id + '"]').click();
    };
    chooseReminderField('recipients', 'owner'); fieldForm().querySelector('[data-action=panel-cancel]').click();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return editor.getDocument().tables[0].fields.length'), 7);
  assert.equal(await evaluate('return editor.isDirty()'), false);

  await openHeader('end');
  await selectRule('due');
  await evaluate(`
    chooseReminderField('recipients', 'owner');
    setFieldInput('reminderTime', '25:00');
  `);
  assert.equal(await evaluate(`return fieldForm().querySelector('[type=submit]').disabled`), true);
  await evaluate(`setFieldInput('reminderTime', '09:17'); setFieldInput('reminderOffset', 'months:-1');
    fieldForm().querySelector('[data-date-reminder-more]').click();`);
  await waitFor('!!fieldForm()?.querySelector("[data-automation-settings]")');
  assert.deepEqual(await evaluate(`return ['automationTriggerFieldId','automationContactFieldId','automationExecuteTime',
    'automationTimingMode','automationOffsetPeriod','automationOffsetUnit'].map(name => fieldForm().elements[name].value)`),
  ['end', 'owner', '33420', 'early', '1', 'months']);
  await shot('smart-date-reminder-timing');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.deepEqual(await evaluate(`return editor.getDocument().tables[0].fields.at(-1).automationSettings`), {
    trigger: 'dueDate', triggerFieldId: 'end', contactFieldId: 'owner', executeTime: 33420, offsetMonths: -1,
  });

  await openHeader('start');
  assert.deepEqual(await selectRule('updated'), ['内容变更后提醒', true, true]);
  const sourcePicker = `fieldForm().querySelector('[data-automation-fields=sources]')`;
  await evaluate(`chooseReminderField('sources', 'end'); fieldForm().querySelector('[data-reminder-remove=end]').click();`);
  assert.deepEqual(await evaluate(`return [...${sourcePicker}.querySelectorAll('input:checked')].map(input => input.value);`), ['start']);
  assert.equal(await evaluate(`const search = ${sourcePicker}.querySelector('[type=search]'); search.value = '_____';
    search.dispatchEvent(new Event('input', { bubbles:true }));
    return !${sourcePicker}.querySelector('[data-reminder-no-results]').hidden;`), true);
  await evaluate(`const search = ${sourcePicker}.querySelector('[type=search]'); search.value = '';
    search.dispatchEvent(new Event('input', { bubbles:true }));
    chooseReminderField('sources', 'end'); chooseReminderField('recipients', 'owner'); chooseReminderField('recipients', 'reviewer');`);
  await setViewport(375, 740);
  assert.equal(await evaluate(`const { left, right } = fieldForm().closest('.sd-panel').getBoundingClientRect(); return left >= 0 && right <= innerWidth;`), true);
  await shot('smart-date-reminder-quick-changed-mobile');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  await setViewport(1440, 950);
  assert.deepEqual(await evaluate(`return editor.getDocument().tables[0].fields.at(-1).automationSettings`), {
    trigger: 'updated', triggerFieldId: 'start', contactFieldId: 'owner',
    triggerFieldIds: ['start', 'end'], contactFieldIds: ['owner', 'reviewer'],
  });
  await evaluate(`const rule = editor.getDocument().tables[0].fields.at(-1);
    document.querySelector('[data-action=field-edit][data-field-id="' + rule.id + '"]').click();`);
  await waitFor('fieldForm()');
  assert.deepEqual(await evaluate(`return [...fieldForm().querySelectorAll('[data-automation-extra] input:checked')].map(input => input.value);`), ['end', 'reviewer']);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.deepEqual(await evaluate(`return editor.getDocument().tables[0].fields.at(-1).automationSettings.triggerFieldIds`), ['start', 'end']);
  await openHeader('end');
  assert.equal(await evaluate(`
    const grid = document.querySelector('.sd-grid-scroll');
    const before = grid.scrollLeft;
    grid.scrollLeft = before ? 0 : 30;
    return grid.scrollLeft !== before;
  `), true);
  await waitFor('!document.querySelector(".sd-floating-menu")');
  await openHeader('end');
  await selectRule('due');
  await evaluate('editor.setEditable(false)');
  await waitFor('!fieldForm()');
  await evaluate('editor.setEditable(true)');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`await reopen(false)`);
  const readonlyChoices = await openHeader('end');
  assert.equal(readonlyChoices.some(choice => choice.endsWith('后提醒')), false);
});

test('manual local and WPS relation headers open a content reminder for the selected field', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await setup(t, { width: 1440, height: 950 });
  await evaluate(`
    sample.tables[0].fields.push(
      { id:'external', type:'recordLink', title:'跨文件关联', recordLinkSettings:{
        tableId:'source_table', wpsSource:{ driveId:'sample_drive', fileId:'sample_file' }, multiple:false,
      } },
      { id:'local_link', type:'recordLink', title:'同文件关联', recordLinkSettings:{ tableId:'t', multiple:true } },
      { id:'owner', type:'contact', title:'负责人' },
    );
    await reopen();
    window.openRelationHeader = id => document.querySelector('[data-action=field-menu][data-field-id="' + id + '"]').click();
  `);
  const reminderChoices = () => evaluate(`return [...document.querySelectorAll('.sd-floating-menu [data-menu-choice^=date-reminder-]')]
    .map(button => button.textContent.trim());`);
  for (const id of ['local_link', 'external']) {
    await evaluate(`openRelationHeader(${JSON.stringify(id)});`);
    await waitFor('document.querySelector(".sd-floating-menu")');
    assert.deepEqual(await reminderChoices(), ['内容变更后提醒']);
    await evaluate(`document.querySelector('[data-menu-choice=date-reminder-updated]').click()`);
    await waitFor('fieldForm()?.querySelector("[data-date-reminder-quick]")');
    assert.deepEqual(await evaluate(`return [...fieldForm().querySelectorAll('[data-automation-fields=sources] input:checked')]
      .map(input => input.value);`), [id]);
    assert.equal(await evaluate('return editor.isDirty()'), false);
    await evaluate(`
      const recipients = fieldForm().querySelector('[data-automation-fields=recipients]');
      recipients.querySelector('details').open = true;
      recipients.querySelector('input[value=owner]').click();
      fieldForm().querySelector('[type=submit]').click();
    `);
    await waitFor('!fieldForm()');
    assert.equal(await evaluate('return await editor.save()'), true);
  }
  await evaluate('await reopen(false); openRelationHeader("local_link");');
  await waitFor('document.querySelector(".sd-floating-menu")');
  assert.deepEqual(await reminderChoices(), []);
  assert.deepEqual(await evaluate(`return editor.getDocument().tables[0].fields.filter(field => field.type === 'automation')
    .map(field => field.automationSettings);`), [
    { trigger:'updated', triggerFieldId:'local_link', contactFieldId:'owner' },
    { trigger:'updated', triggerFieldId:'external', contactFieldId:'owner' },
  ]);
});

test('automation settings validate required sources and preserve a saved due time', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor, openAutomation } = await setup(t);
  const contact = 'owner';
  await evaluate(`sample.tables[0].fields.push({ id:'owner', title:'负责人', type:'contact' }); await reopen();`);
  await openAutomation();
  assert.equal(await evaluate(`
    return fieldForm().querySelector('[data-choose-type=automation]')?.closest('[data-type-group]').querySelector('h4').textContent;
  `), '高级');
  assert.deepEqual(await evaluate(`
    return [...fieldForm().elements.automationTrigger.options].map(option => option.value);
  `), ['checked', 'updated', 'dueDate']);
  assert.equal(await evaluate(`return fieldForm().elements.automationTriggerFieldId.getAttribute('aria-label')`), '状态所在字段');
  assert.match(await evaluate(`return fieldForm().querySelector('[data-automation-settings]').textContent`), /共享项目可以启用自动任务/);
  await evaluate(`setFieldInput('automationTrigger', 'dueDate')`);
  assert.equal(await evaluate(`return fieldForm().elements.automationTriggerFieldId.closest('fieldset').querySelector('legend').textContent`), '设置到期时间');
  await evaluate(`setFieldInput('automationTriggerFieldId', ''); fieldForm().requestSubmit();`);
  await waitFor(`fieldForm().querySelector('[data-panel-error]').textContent.includes('请选择日期所在字段')`);
  assert.deepEqual(await evaluate(`
    return [...fieldForm().elements.automationTriggerFieldId.options].filter(option => option.value).map(option => option.value);
  `), ['start', 'end']);
  assert.deepEqual(await evaluate(`
    const times = [...fieldForm().elements.automationExecuteTime.options].filter(option => option.value);
    return [times.length, times[0].textContent, times.at(-1).textContent];
  `), [48, '0:00', '23:30']);
  await evaluate(`
    setFieldInput('automationTriggerFieldId', 'start');
    setFieldInput('automationExecuteTime', '34200');
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  const saved = await evaluate('return sample.tables[0].fields');
  const automation = saved.find(field => field.type === 'automation');
  assert.deepEqual(automation.automationSettings, {
    trigger: 'dueDate', triggerFieldId: 'start', contactFieldId: contact, executeTime: 34200,
  });
  assert.equal(saved.find(field => field.id === contact)?.type, 'contact');

  await evaluate(`
    sample.tables[0].fields.find(field => field.type === 'automation').automationSettings.executeTime = 33425;
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=${automation.id}]').click();
  `);
  await waitFor('fieldForm()');
  assert.deepEqual(await evaluate(`
    const selected = fieldForm().elements.automationExecuteTime.selectedOptions[0];
    return [selected.value, selected.textContent];
  `), ['33425', '9:17:05']);
  await evaluate(`setFieldInput('automationTrigger', 'updated')`);
  assert.equal(await evaluate(`return fieldForm().elements.automationTriggerFieldId.getAttribute('aria-label')`), '内容所在字段');
  const updateFields = await evaluate(`
    return [...fieldForm().elements.automationTriggerFieldId.options].filter(option => option.value).map(option => option.value);
  `);
  assert.ok(updateFields.includes('title') && updateFields.includes(contact));
  assert.ok(!updateFields.includes(automation.id));
  assert.equal(await evaluate(`return fieldForm().querySelector('[data-automation-due-time]').hidden`), true);
  await evaluate(`setFieldInput('automationTrigger', 'dueDate')`);
  assert.equal(await evaluate(`return fieldForm().elements.automationExecuteTime.value`), '30600');
  await evaluate(`fieldForm().querySelector('[data-action=panel-cancel]').click()`);
  await waitFor('!fieldForm()');
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=${automation.id}]').click()`);
  await waitFor('fieldForm()');
  assert.equal(await evaluate(`return fieldForm().elements.automationExecuteTime.value`), '33425');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate(`return sample.tables[0].fields.find(field => field.type === 'automation').automationSettings.executeTime`), 33425);
});

test('due-date timing pairs the date with one time picker and stores signed offsets', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor, openAutomation, setViewport, shot } = await setup(t);
  await setViewport(320, 740);
  await evaluate(`
    sample.tables[0].fields.find(field => field.id === 'end').dateFormat = { pattern:'YYYY/MM/DD', showWeekday:false, showTime:true };
    sample.tables[0].fields.push({ id:'owner', title:'负责人', type:'contact' });
    await reopen();
  `);
  await openAutomation();
  assert.equal(await evaluate(`return fieldForm().elements.automationTimingMode?.closest('[data-automation-due-time]').hidden;`), true);
  const timeVisibility = () => evaluate(`
    const form = fieldForm();
      return [form.querySelector('[data-automation-time-open]'), form.querySelector('[data-automation-time-connector]')]
      .map(part => part.getClientRects().length > 0);
  `);
  await evaluate(`setFieldInput('automationTrigger', 'dueDate')`);
  assert.deepEqual(await timeVisibility(), [true, true], 'the date and time initially use the first date and 8:30');
  await evaluate(`setFieldInput('automationTriggerFieldId', '')`);
  assert.deepEqual(await timeVisibility(), [false, false], 'clearing the date hides the time');
  assert.equal(await evaluate(`
    const date = fieldForm().elements.automationTriggerFieldId, time = fieldForm().querySelector('[data-automation-time-open]');
    date.focus(); time.focus(); return document.activeElement === date;
  `), true, 'a hidden picker cannot receive focus');
  const contactFieldId = 'owner';
  await evaluate(`setFieldInput('automationTriggerFieldId', 'start')`);
  assert.deepEqual(await timeVisibility(), [true, true]);
  assert.equal(await evaluate(`
    const { automationTriggerFieldId: date, automationContactFieldId: contact } = fieldForm().elements;
    const time = fieldForm().querySelector('[data-automation-time-open]');
    const dateRect = date.getBoundingClientRect(), timeRect = time.getBoundingClientRect();
    return dateRect.top === timeRect.top && dateRect.right < timeRect.left && timeRect.bottom < contact.getBoundingClientRect().top;
  `), true, 'the date and time are paired before the recipient');
  assert.deepEqual(await evaluate(`
    const { automationTimingMode: mode, automationExecuteTime: time } = fieldForm().elements;
    return [mode.value, time.value, time.selectedOptions[0].textContent, fieldForm().elements.namedItem('automationUseFieldTime') === null];
  `), ['onTime', '30600', '8:30', true]);
  await shot('smart-automation-deadline-narrow');
  await evaluate(`
    setFieldInput('automationTimingMode', 'early');
    setFieldInput('automationOffsetUnit', 'minutes');
    setFieldInput('automationOffsetPeriod', '90');
    setFieldInput('automationExecuteTime', '34200');
  `);
  assert.equal(await evaluate(`
    const panel = fieldForm().getBoundingClientRect();
    const controls = ['automationTriggerFieldId', 'automationTimingMode', 'automationOffsetPeriod', 'automationOffsetUnit']
      .map(name => fieldForm().elements[name]);
    controls.push(fieldForm().querySelector('[data-automation-time-open]'));
    return controls.every(element => {
      const control = element.getBoundingClientRect();
      return control.width > 0 && control.left >= panel.left && control.right <= panel.right;
    });
  `), true);
  await evaluate(`setFieldInput('automationExecuteTime', ''); setFieldInput('automationTriggerFieldId', 'end');`);
  assert.deepEqual(await evaluate(`return ['automationTriggerFieldId', 'automationExecuteTime'].map(name => fieldForm().elements[name].value);`), ['end', '']);
  await evaluate(`setFieldInput('automationExecuteTime', '34200'); setFieldInput('automationTriggerFieldId', '');`);
  assert.deepEqual(await timeVisibility(), [false, false]);
  await evaluate(`setFieldInput('automationTriggerFieldId', 'start')`);
  assert.deepEqual(await timeVisibility(), [true, true]);
  assert.equal(await evaluate(`return fieldForm().elements.automationExecuteTime.value`), '34200');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  const saved = await evaluate(`return sample.tables[0].fields.find(field => field.type === 'automation');`);
  assert.deepEqual(saved.automationSettings, { trigger: 'dueDate', triggerFieldId: 'start', contactFieldId, executeTime: 34200, offsetSeconds: -5400 });

  await evaluate(`
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=${saved.id}]').click();
  `);
  await waitFor('fieldForm()');
  assert.deepEqual(await evaluate(`return ['automationTimingMode', 'automationOffsetUnit', 'automationOffsetPeriod'].map(name => fieldForm().elements[name].value);`), ['early', 'minutes', '90']);
  await evaluate(`setFieldInput('automationTimingMode', 'late'); setFieldInput('automationOffsetUnit', 'days'); setFieldInput('automationOffsetPeriod', '2'); fieldForm().requestSubmit();`);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate(`return editor.getDocument().tables[0].fields.find(field => field.type === 'automation').automationSettings.offsetSeconds;`), 172800);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=${saved.id}]').click();`);
  await waitFor('fieldForm()');
  await evaluate(`setFieldInput('automationTimingMode', 'late'); setFieldInput('automationOffsetPeriod', '99999999');`);
  assert.equal(await evaluate(`return fieldForm().elements.automationOffsetPeriod.validity.rangeOverflow;`), true);
  await evaluate(`setFieldInput('automationTimingMode', 'onTime'); setFieldInput('automationExecuteTime', '0'); fieldForm().requestSubmit();`);
  await waitFor('!fieldForm()');
  assert.deepEqual(await evaluate(`return editor.getDocument().tables[0].fields.find(field => field.type === 'automation').automationSettings;`),
    { trigger: 'dueDate', triggerFieldId: 'start', contactFieldId, executeTime: 0 });
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=${saved.id}]').click();`);
  await waitFor('fieldForm()');
  await evaluate(`setFieldInput('automationExecuteTime', ''); editor.setEditable(false);`);
  assert.equal(await evaluate(`
    const form = fieldForm();
    return form.elements.automationTriggerFieldId.disabled && form.elements.automationExecuteTime.disabled && form.querySelector('[type=submit]').disabled;
  `), true);
  await evaluate(`fieldForm().querySelector('[data-action=panel-cancel]').click(); editor.setEditable(true);`);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=${saved.id}]').click();`);
  await waitFor('fieldForm()');
  assert.equal(await evaluate(`return fieldForm().elements.automationExecuteTime.value;`), '0');
  await evaluate(`
    delete sample.tables[0].fields.find(field => field.id === '${saved.id}').automationSettings.executeTime;
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=${saved.id}]').click();
  `);
  await waitFor('fieldForm()');
  assert.equal(await evaluate(`return fieldForm().querySelector('[data-automation-time-open]').textContent`), '字段内填写的时间');
  await evaluate(`fieldForm().requestSubmit()`);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate(`return await editor.save()`), true);
  assert.deepEqual(await evaluate(`return sample.tables[0].fields.find(field => field.id === '${saved.id}').automationSettings;`),
    { trigger: 'dueDate', triggerFieldId: 'start', contactFieldId, offsetSeconds: -5400 });
  await evaluate(`await reopen(); document.querySelector('thead [data-action=field-edit][data-field-id=${saved.id}]').click();`);
  await waitFor('fieldForm()');
  assert.equal(await evaluate(`return fieldForm().elements.automationExecuteTime.value;`), '');
});

test('due-date conditions require operands and restore ordered typed rules after reopening', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor, openAutomation, setViewport } = await setup(t);
  await setViewport(375, 740);
  await evaluate(`sample.tables[0].fields.push(
    { id:'ready', title:'就绪', type:'checkbox' }, { id:'owner', title:'负责人', type:'contact' });
    await reopen();`);
  await openAutomation();
  const contact = 'owner';
  await evaluate(`
    setFieldInput('automationTrigger', 'dueDate');
    setFieldInput('automationTriggerFieldId', 'start');
  `);
  assert.equal(await evaluate(`return fieldForm().querySelector('[data-automation-conditions-open]')?.textContent.includes('添加同时满足的条件');`), true);
  await evaluate(`
    window.conditionPanel = () => fieldForm().querySelector('[data-automation-conditions]');
    window.conditionRow = index => conditionPanel().querySelectorAll('[data-automation-condition]')[index];
    window.setCondition = (index, part, value) => {
      const control = conditionRow(index).querySelector('[data-automation-condition-' + part + ']');
      control.value = value;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    fieldForm().querySelector('[data-automation-conditions-open]').click();
    fieldForm().requestSubmit();
  `);
  await waitFor(`fieldForm().querySelector('[data-panel-error]').textContent.includes('第 1 条条件的字段')`);
  await evaluate(`
    setCondition(0, 'field', 'amount');
    setCondition(0, 'operator', 'gte');
    fieldForm().requestSubmit();
  `);
  await waitFor(`fieldForm().querySelector('[data-panel-error]').textContent.includes('第 1 条条件的值')`);
  await evaluate(`
    setCondition(0, 'value', '4');
    conditionPanel().querySelector('[data-automation-condition-add]').click();
    setCondition(1, 'field', 'ready');
    setCondition(1, 'value', 'false');
    setFieldInput('automationTrigger', 'updated');
    setFieldInput('automationTriggerFieldId', 'title');
  `);
  assert.equal(await evaluate(`return conditionPanel().querySelector('[data-automation-condition-heading]').textContent;`), '记录被修改时同时满足以下条件');
  assert.equal(await evaluate(`return conditionRow(1).querySelector('[data-automation-condition-value]').selectedOptions[0].textContent;`), '否');
  await evaluate(`setFieldInput('automationTrigger', 'checked'); setFieldInput('automationTriggerFieldId', 'ready');`);
  assert.equal(await evaluate(`return conditionPanel().getClientRects().length;`), 0);
  const checked = await evaluate(`
    const { readSmartAutomationSettings } = await import('/smart-document-automation-settings.js');
    return readSmartAutomationSettings(fieldForm());
  `);
  assert.deepEqual(checked, { trigger: 'checked', triggerFieldId: 'ready', contactFieldId: contact });
  await evaluate(`setFieldInput('automationTrigger', 'dueDate'); fieldForm().requestSubmit();`);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save()'), true);
  const saved = await evaluate(`return sample.tables[0].fields.find(field => field.type === 'automation');`);
  assert.deepEqual(saved.automationSettings.conditions, [
    { fieldId: 'amount', operator: 'gte', value: 4 }, { fieldId: 'ready', operator: 'eq', value: false },
  ]);
  await evaluate(`await reopen(); document.querySelector('thead [data-action=field-edit][data-field-id=${saved.id}]').click();`);
  await waitFor('fieldForm()');
  assert.deepEqual(await evaluate(`return [0, 1].map(index => Array.from(conditionRow(index).querySelectorAll('select, input'), input => input.value));`),
    [['amount', 'gte', '4'], ['ready', 'eq', 'false']]);
  await evaluate(`
    conditionRow(1).querySelector('[data-automation-condition-remove]').click();
    conditionRow(0).querySelector('[data-automation-condition-remove]').click();
  `);
  assert.equal(await evaluate(`return conditionPanel().hidden;`), true);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate(`return Object.hasOwn(editor.getDocument().tables[0].fields.find(field => field.id === '${saved.id}').automationSettings, 'conditions');`), false);
});

test('reminder specified values keep configured choice colors through keyboard selection, rename and reopen', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, press, shot } = await setup(t, { width: 375, height: 740 });
  const long = '待确认的选项'.repeat(19);
  await evaluate(`
    const table = sample.tables[0];
    const status = table.fields.find(field => field.id === 'status');
    status.options.unshift(${JSON.stringify(long)});
    status.optionColors = [{ value: ${JSON.stringify(long)}, color: '#0081c2' }, { value: '待办', color: '#83b3fd' }];
    table.fields.push({ id: 'owner', title: '负责人', type: 'contact' }, {
      id: 'notice', title: '到期提醒', type: 'automation', automationSettings: {
        trigger: 'dueDate', triggerFieldId: 'start', contactFieldId: 'owner',
        conditions: [{ fieldId: 'status', operator: 'in', value: [${JSON.stringify(long)}] }],
      },
    });
    await reopen();
    window.openColorField = id => document.querySelector('thead [data-action=field-edit][data-field-id=' + id + ']').click();
    window.valueMenu = () => fieldForm().querySelector('[data-automation-condition-operand] details');
    window.valueSummary = () => valueMenu().querySelector('summary');
    window.colorTags = root => [...root.querySelectorAll('.sd-tag')].map(tag => [tag.textContent, getComputedStyle(tag).backgroundColor]);
    openColorField('notice');
  `);
  assert.deepEqual(await evaluate('return colorTags(valueSummary());'), [[long, 'rgb(0, 129, 194)']]);
  assert.equal(await evaluate(`
    const summary = valueSummary().getBoundingClientRect();
    const tag = valueSummary().querySelector('.sd-tag').getBoundingClientRect();
    return summary.left >= 0 && summary.right <= innerWidth && tag.right <= summary.right;
  `), true);
  await evaluate('valueSummary().focus();');
  await press('Enter', 'Enter', 13);
  await waitFor('valueMenu().open');
  assert.deepEqual(await evaluate(`return colorTags(valueMenu().querySelector('[data-smart-condition-options]')).slice(0, 2);`),
    [[long, 'rgb(0, 129, 194)'], ['待办', 'rgb(131, 179, 253)']]);
  await press('Tab', 'Tab', 9);
  await press('Tab', 'Tab', 9);
  assert.equal(await evaluate(`return document.activeElement.value;`), '待办');
  await press(' ', 'Space', 32);
  assert.deepEqual(await evaluate('return colorTags(valueSummary());'), [[long, 'rgb(0, 129, 194)'], ['待办', 'rgb(131, 179, 253)']]);
  assert.equal(await evaluate(`
    const shortTag = valueSummary().querySelectorAll('.sd-tag')[1];
    return shortTag.scrollWidth === shortTag.clientWidth;
  `), true);
  await shot('smart-automation-condition-choice-color');
  await press('Tab', 'Tab', 9);
  await press(' ', 'Space', 32);
  assert.deepEqual(await evaluate(`
    const summary = valueSummary();
    return [summary.querySelector('[aria-hidden=true]').textContent, summary.getAttribute('aria-label')];
  `), ['+1', '指定值，已选择 3 项']);
  await press(' ', 'Space', 32);
  await press('Escape', 'Escape', 27);
  assert.equal(await evaluate('return !valueMenu().open && document.activeElement === valueSummary();'), true);
  await evaluate('fieldForm().requestSubmit();');
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save();'), true);
  assert.deepEqual(await evaluate(`return sample.tables[0].fields.find(field => field.id === 'notice').automationSettings.conditions;`),
    [{ fieldId: 'status', operator: 'in', value: [long, '待办'] }]);

  await evaluate(`openColorField('status');`);
  await waitFor(`fieldForm()?.querySelector('[data-choice-row="0"]')`);
  await evaluate(`
    const first = fieldForm().querySelector('[data-choice-row="0"]');
    const input = first.querySelector('[data-choice-label]');
    input.value = '已重新命名';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    first.querySelector('[data-choice-swatch]').click();
    fieldForm().querySelector('[data-choice-color="#78cd6d"]').click();
    fieldForm().requestSubmit();
  `);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return await editor.save();'), true);
  await evaluate(`await reopen(); openColorField('notice');`);
  assert.deepEqual(await evaluate('return colorTags(valueSummary());'), [['已重新命名', 'rgb(120, 205, 109)'], ['待办', 'rgb(131, 179, 253)']]);
});

test('an unchanged settings save preserves valid imported condition operands', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await setup(t);
  const conditions = [
    { fieldId: 'start', operator: 'eq', value: null },
    { fieldId: 'created', operator: 'eq', value: '2026-11-23T04:00:00Z' },
    { fieldId: 'amount', operator: 'gte', value: '4' },
  ];
  await evaluate(`
    sample.tables[0].fields.push({ id: 'owner', title: '负责人', type: 'contact' },
      { id: 'created', title: '创建时间', type: 'createdAt' },
      { id: 'remind', title: '到期通知', type: 'automation', automationSettings: {
        trigger: 'dueDate', triggerFieldId: 'end', contactFieldId: 'owner', conditions: ${JSON.stringify(conditions)},
      } });
    await reopen();
    document.querySelector('[data-action=field-edit][data-field-id=remind]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate('fieldForm().requestSubmit()');
  await waitFor(`!fieldForm() || fieldForm().querySelector('[data-panel-error]').textContent`);
  const error = await evaluate(`return fieldForm()?.querySelector('[data-panel-error]').textContent;`);
  assert.equal(error, undefined, 'a valid existing rule may be saved without reentering its operand');
  assert.deepEqual(await evaluate(`return editor.getDocument().tables[0].fields.find(field => field.id === 'remind').automationSettings.conditions;`), conditions);
});

test('automatic task source quick creation closes the task and adds each field as a separate undo step', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor, openAutomation } = await setup(t);
  await evaluate(`
    sample.tables[0] = {
      id: 't', title: '任务', fields: [{ id: 'title', title: '任务名称', type: 'text' }],
      records: [], views: [{ id: 'grid', title: '表格', type: 'grid' }],
    };
    await reopen();
    window.currentFields = () => editor.getDocument().tables[0].fields;
  `);
  const trials = [
    { type:'checkbox', title:'复选框', source:'automationTriggerFieldId' },
    { type:'contact', title:'联系人', source:'automationContactFieldId' },
    { type:'date', title:'日期', source:'automationTriggerFieldId', trigger:'dueDate' },
  ];
  for (const { type, title, source, trigger } of trials) {
    await openAutomation('仅测试未提交草稿');
    if (trigger) await evaluate(`setFieldInput('automationTrigger', '${trigger}')`);
    assert.match(await evaluate(`return [...fieldForm().elements.${source}.options].at(-1).textContent`), new RegExp(`创建一个${title}字段`));
    await evaluate(`quickCreateSource('${source}')`);
    assert.equal(await evaluate('return fieldForm() === null'), true);
    assert.deepEqual(await evaluate('return [currentFields().at(-1).type, currentFields().at(-1).title]'), [type, title]);
    assert.equal(await evaluate(`return currentFields().some(field => field.type === 'automation')`), false);
  }
  await evaluate(`document.querySelector('[data-action=undo]').click()`);
  await waitFor('currentFields().length === 3');
  assert.deepEqual(await evaluate('return currentFields().map(field => field.type)'), ['text','checkbox','contact']);
  await evaluate(`document.querySelector('[data-action=redo]').click()`);
  await waitFor('currentFields().length === 4');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen()');
  await openAutomation('到期任务');
  await evaluate(`setFieldInput('automationTrigger', 'dueDate')`);
  const [date, contact] = await evaluate(`return ['automationTriggerFieldId','automationContactFieldId'].map(name => fieldForm().elements[name].value)`);
  assert.deepEqual(await evaluate(`return [currentFields().find(field => field.id === '${date}')?.type,
    currentFields().find(field => field.id === '${contact}')?.type]`), ['date','contact']);
  await evaluate('fieldForm().requestSubmit()');
  await waitFor('!fieldForm()');
  assert.deepEqual(await evaluate(`return currentFields().find(field => field.type === 'automation').automationSettings`),
    { trigger:'dueDate', triggerFieldId:date, contactFieldId:contact, executeTime:30600 });
});

test('quick creation can use the last field slot and respects lost edit permission and the field limit', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor, openAutomation } = await setup(t);
  const limit = await evaluate(`
    const { SMART_DOCUMENT_LIMITS } = await import('/core/smart-document.js');
    sample.tables[0] = {
      id: 't', title: '任务', fields: Array.from({ length: SMART_DOCUMENT_LIMITS.fields - 1 }, (_, index) => ({
        id: 'text_' + index, title: '字段 ' + index, type: 'text',
      })), records: [], views: [{ id: 'grid', title: '表格', type: 'grid' }],
    };
    await reopen();
    window.currentFields = () => editor.getDocument().tables[0].fields;
    return SMART_DOCUMENT_LIMITS.fields;
  `);
  await openAutomation();
  assert.equal(await evaluate(`return fieldForm().elements.automationTriggerFieldId.selectedOptions[0].textContent`), '请指定状态字段');
  await evaluate(`editor.setEditable(false); setFieldInput('automationTriggerFieldId', '+new')`);
  assert.equal(await evaluate('return currentFields().length'), limit - 1);
  await evaluate(`editor.setEditable(true); quickCreateSource('automationTriggerFieldId')`);
  await waitFor('!fieldForm()');
  assert.equal(await evaluate('return currentFields().length'), limit);
  await evaluate(`
    const checkbox = currentFields().at(-1);
    document.querySelector('[data-action=field-edit][data-field-id="' + checkbox.id + '"]').click();
  `);
  await waitFor('fieldForm()');
  await evaluate(`
    fieldForm().querySelector('[data-field-type-toggle]').click();
    fieldForm().querySelector('[data-choose-type=automation]').click();
  `);
  assert.deepEqual(await evaluate(`
    return ['automationTriggerFieldId','automationContactFieldId'].map(name => {
      const option = [...fieldForm().elements[name].options].at(-1);
      return [option.textContent, option.disabled];
    });
  `), [['已达字段数量上限',true],['已达字段数量上限',true]]);
  await evaluate(`setFieldInput('automationContactFieldId', '+new')`);
  assert.equal(await evaluate('return currentFields().length'), limit);
  assert.equal(await evaluate('return currentFields().at(-1).type'), 'checkbox');
});
