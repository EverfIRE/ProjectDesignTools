import test from 'node:test';
import assert from 'node:assert/strict';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const tables = [
  { id: 'tasks', title: '任务 & 排期', views: [{ id: 'active', title: '进行中' }] },
  { id: 'contacts', title: '联系人 <团队>', views: [{ id: 'active', title: '合作中' }, { id: 'available', title: '可联系' }] },
];
const existing = { type: 'recordLink', recordLinkSettings: { tableId: 'contacts', viewId: 'active', multiple: false } };

test('association settings show configured source IDs and provide the legacy all-records and multiple defaults', async () => {
  const { recordLinkSettingsMarkup } = await import('../public/smart-document-record-link-settings.js');
  const markup = recordLinkSettingsMarkup(existing, tables, 'tasks');
  assert.match(markup, /value="contacts" selected>联系人 &lt;团队&gt;/);
  assert.match(markup, /name="recordLinkScope" value="active"/);
  assert.match(markup, /data-link-scope-label>指定视图 - 合作中/);
  assert.match(markup, /name="recordLinkMode" value="manual" checked/);
  assert.match(markup, /data-link-automatic hidden/);
  assert.doesNotMatch(markup, /进行中|name="recordLinkMultiple" checked/);
  const legacy = recordLinkSettingsMarkup({ type: 'recordLink' }, tables, 'tasks');
  assert.match(legacy, /value="tasks" selected>任务 &amp; 排期/);
  assert.match(legacy, /data-link-scope-label>全部记录/);
  assert.match(legacy, /name="recordLinkMultiple" checked/);
});

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
async function openSettingsFixture(t) {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const evaluate = async script => {
    const result = await send('Runtime.evaluate', { expression: `(async()=>{${script}})()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  await send('Page.navigate', { url: host.url });
  for (let i = 0; i < 100 && !await evaluate('return window.ready'); i++) await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(await evaluate('return window.ready'), true);
  await evaluate(`window.openRelationScopeViews = form => {
    form.querySelector('[data-link-scope-trigger]').click();
    form.querySelector('[data-link-scope-next=specified]').click();
    form.querySelector('[data-link-scope-next=views]').click();
  };`);
  return evaluate;
}

test('changing a relation source repopulates available views and discards a stale view ID', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openSettingsFixture(t);
  const result = await evaluate(`
    const { recordLinkSettingsMarkup, bindRecordLinkSettings, readRecordLinkSettings } = await import('/smart-document-record-link-settings.js');
    const form = document.createElement('form');
    const tables = ${JSON.stringify(tables)};
    form.innerHTML = recordLinkSettingsMarkup(${JSON.stringify(existing)}, tables, 'tasks');
    document.body.append(form);
    bindRecordLinkSettings(form, tables);
    const before = readRecordLinkSettings(form);
    form.elements.recordLinkTableId.value = 'tasks';
    form.elements.recordLinkTableId.dispatchEvent(new Event('change', { bubbles: true }));
    form.elements.recordLinkMultiple.click();
    const after = readRecordLinkSettings(form);
    const label = form.querySelector('[data-link-scope-label]').textContent;
    openRelationScopeViews(form);
    const views = [...form.querySelectorAll('[data-link-scope-view]')].map(option => option.textContent);
    return { before, after, views, label };
  `);
  assert.deepEqual(result, {
    before: { tableId: 'contacts', viewId: 'active', multiple: false },
    after: { tableId: 'tasks', multiple: true },
    views: ['进行中'], label: '全部记录',
  });
});

test('manual relation scope only changes when a leaf is chosen and restores focus on Escape', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openSettingsFixture(t);
  const result = await evaluate(`
    const { recordLinkSettingsMarkup, bindRecordLinkSettings, readRecordLinkSettings } = await import('/smart-document-record-link-settings.js');
    const tables = ${JSON.stringify(tables)};
    const form = document.createElement('form');
    form.innerHTML = recordLinkSettingsMarkup({ type:'recordLink', recordLinkSettings:{ tableId:'contacts', multiple:true } }, tables, 'tasks')
      + '<footer><button type="submit">确定</button></footer>';
    document.querySelector('.sd-editor').append(form);
    bindRecordLinkSettings(form, tables);
    const scope = form.querySelector('[data-link-scope-trigger]');
    const menu = form.querySelector('[data-link-scope-menu]');
    const submit = form.querySelector('button[type=submit]');
    const filter = form.querySelector('[data-record-link-filter]');
    if (!scope || !menu) return { chooserPresent:false };
    const snapshot = () => ({ label:scope.querySelector('[data-link-scope-label]').textContent, open:!menu.hidden,
      filterHidden:filter.hidden, submitDisabled:submit.disabled });
    const click = selector => menu.querySelector(selector).click();
    const initial = snapshot();
    scope.click();
    click('[data-link-scope-next=specified]');
    const specified = snapshot();
    click('[data-link-scope-next=views]');
    const views = [...menu.querySelectorAll('[data-link-scope-view]')].map(option => option.textContent);
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', bubbles:true, cancelable:true }));
    const canceled = [snapshot(), document.activeElement === scope, readRecordLinkSettings(form, tables)];
    scope.click();
    click('[data-link-scope-next=specified]');
    click('[data-link-scope-choice=conditions]');
    const byCondition = snapshot();
    scope.click();
    click('[data-link-scope-next=specified]');
    click('[data-link-scope-next=views]');
    click('[data-link-scope-view=available]');
    const selected = [snapshot(), document.activeElement === scope, readRecordLinkSettings(form, tables)];
    scope.click();
    click('[data-link-scope-choice=all]');
    const reset = [snapshot(), readRecordLinkSettings(form, tables)];
    return { initial, specified, views, canceled, byCondition, selected, reset };
  `);
  const initial = { label:'全部记录', open:false, filterHidden:true, submitDisabled:false };
  const unrestricted = { tableId:'contacts', multiple:true };
  assert.deepEqual(result, {
    initial,
    specified:{ ...initial, open:true },
    views:['合作中', '可联系'],
    canceled:[initial, true, unrestricted],
    byCondition:{ label:'指定记录 - 符合条件的记录', open:false, filterHidden:false, submitDisabled:true },
    selected:[{ ...initial, label:'指定视图 - 可联系' }, true, { ...unrestricted, viewId:'available' }],
    reset:[initial, unrestricted],
  });
});

test('cross-file source search commits only the confirmed project file and uses its own tables and views', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openSettingsFixture(t);
  const result = await evaluate(`
    const { recordLinkSettingsMarkup, bindRecordLinkSettings, readRecordLinkSettings } = await import('/smart-document-record-link-settings.js');
    const tables = ${JSON.stringify(tables)};
    const files = [{ id:'first', title:'工程任务', document:{ tables:[
      { id:'contacts', title:'同 ID 的外部表', fields:[{id:'name',title:'联系人',type:'text'}], views:[{id:'external',title:'外部范围'}] },
    ] } }, { id:'second', title:'其他来源', document:{ tables:[{ id:'other', title:'其他数据表', fields:[],views:[] }] } }];
    const form = document.createElement('form');
    form.innerHTML = '<select name="type"><option value="recordLink">单向关联</option><option value="recordLinkBoth">双向关联</option></select>'
      + recordLinkSettingsMarkup(undefined, tables, 'tasks', () => files) + '<footer><button type="submit">确定</button></footer>';
    document.querySelector('.sd-editor').append(form);
    bindRecordLinkSettings(form, tables, undefined, () => files);
    const find = selector => form.querySelector(selector);
    const click = selector => find(selector).click();
    const set = (selector, value) => { const control = find(selector); control.value = value; control.dispatchEvent(new Event('input', {bubbles:true})); };
    const sourceOptions = () => [...form.elements.recordLinkTableId.options].map(option => option.textContent);
    if (!find('[data-record-link-file-open]')) return null;
    click('[data-record-link-file-open]');
    const initiallyDisabled = find('[data-record-link-file-confirm]').disabled;
    set('[data-record-link-file-search]', '工程');
    const filtered = [...form.querySelectorAll('[data-record-link-file-option]')].map(option => option.textContent.trim());
    click('[data-record-link-file-option="first"]');
    click('[data-record-link-file-cancel]');
    const canceled = { local: sourceOptions(), select: form.elements.recordLinkTableId.value };
    click('[data-record-link-file-open]');
    click('[data-record-link-file-option="first"]');
    click('[data-record-link-file-confirm]');
    const selectedFile = { options: sourceOptions(), select: form.elements.recordLinkTableId.value, submitDisabled: find('footer button[type=submit]').disabled };
    set('[name=recordLinkTableId]', 'contacts');
    openRelationScopeViews(form);
    click('[data-link-scope-view=external]');
    const settings = readRecordLinkSettings(form, tables);
    const lookupHidden = find('[data-record-link-lookups]').hidden;
    click('[data-record-link-file-clear]');
    const cleared = { options: sourceOptions(), select: form.elements.recordLinkTableId.value };
    return { initiallyDisabled, filtered, canceled, selectedFile, settings, lookupHidden, cleared };
  `);
  assert.deepEqual(result, {
    initiallyDisabled: true,
    filtered: ['工程任务'],
    canceled: { local: ['请选择数据表', '任务 & 排期', '联系人 <团队>'], select: '' },
    selectedFile: { options: ['请选择数据表', '同 ID 的外部表'], select: '', submitDisabled: true },
    settings: { sourceResourceId: 'first', tableId: 'contacts', viewId: 'external', multiple: true },
    lookupHidden: false,
    cleared: { options: ['请选择数据表', '任务 & 排期', '联系人 <团队>'], select: '' },
  });
});

test('one-way WPS settings distinguish colliding project files and preserve their unavailable saved source', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openSettingsFixture(t);
  const result = await evaluate(`
    const { recordLinkSettingsMarkup, bindRecordLinkSettings, readRecordLinkSettings, readRecordLinkLookupFields } = await import('/smart-document-record-link-settings.js');
    const local = { id:'local',title:'本地表',fields:[{id:'task',title:'任务',type:'text'}],views:[],records:[{values:{}}] };
    const target = { id:'remote',title:'云端任务',fields:[{id:'name',title:'云端名称',type:'text'}],views:[{id:'visible',title:'进行中'}] };
    const otherTarget = { id:'archive',title:'归档',fields:[],views:[] };
    const cloudSource = { id:'wps_remote', title:'项目排期.dbt', document:{tables:[target,otherTarget]}, wpsSource:{driveId:'mine',fileId:'project'} };
    const projectSource = { id:cloudSource.id,title:'项目资料排期',document:{tables:[{
      id:target.id,title:'本地任务',fields:[{id:'name',title:'项目名称',type:'text'}],views:[{id:'visible',title:'本地视图'}],
    }]} };
    const requests = [];
    let sources = [projectSource], authorized = false;
    const provider = {
      status: async () => ({ available:true,authorized }),
      authorize: async () => ({ available:true,authorized:(authorized = true) }),
      list: async () => ({ items:[
        { kind:'file',driveId:'mine',fileId:'project',name:'项目排期.dbt' },
        { kind:'file',driveId:'mine',fileId:'other',name:'其他排期.dbt' },
      ] }),
      async select(entries) { requests.push(...entries); sources = [projectSource,cloudSource]; return { source:cloudSource }; },
    };
    let form, dispose;
    const find = selector => form.querySelector(selector);
    const click = selector => {
      const button = find(selector);
      if (!button || !button.getClientRects().length || button.disabled) throw Error('Missing enabled control: ' + selector);
      button.click();
    };
    const waitFor = async selector => {
      for (let i = 0; i < 60; i++) {
        if (find(selector)?.getClientRects().length) return;
        await new Promise(resolve => setTimeout(resolve,20));
      }
      throw Error('Missing visible control: ' + selector);
    };
    const open = field => {
      dispose?.(); form?.remove();
      form = document.createElement('form');
      form.innerHTML = '<select name="type"><option value="recordLink">单向关联</option></select>'
        + recordLinkSettingsMarkup(field,[local],'local',() => sources) + '<footer><button type="submit">确定</button></footer>';
      document.querySelector('.sd-editor').append(form);
      dispose = bindRecordLinkSettings(form,[local],undefined,() => sources,{wpsRelationSources:provider});
      find('[data-record-link-settings]').hidden = false;
    };
    const set = (name,value) => {
      const control = form.elements[name];
      control.value = value;
      control.dispatchEvent(new Event('input',{bubbles:true}));
    };
    const launch = async () => {
      click('[data-record-link-file-open]');
      click('[data-record-link-wps-cloud]');
    };
    open(undefined);
    await launch();
    await waitFor('[data-wps-cloud-authorize]');
    click('[data-wps-cloud-authorize]');
    const options = '[data-wps-cloud-entries] button';
    await waitFor(options);
    click(options + '[data-wps-cloud-key*="other"]');
    click(options + '[data-wps-cloud-key*="project"]');
    click('[data-wps-cloud-confirm]');
    await waitFor('[data-record-link-file-current] [data-record-link-file-name]');
    const chosen = [find('[data-record-link-file-name]').textContent, form.elements.recordLinkTableId.value];
    set('recordLinkTableId','remote');
    click('[data-link-scope-trigger]');
    click('[data-link-scope-next=specified]');
    const wpsScopes = Array.from(form.querySelectorAll('[data-link-scope-menu] button:not([data-link-scope-back])'), item => item.textContent.trim());
    const sourceSettings = readRecordLinkSettings(form,[local]);
    const field = { id:'link',type:'recordLink',recordLinkSettings:{ ...sourceSettings, viewId:'visible' } };
    sources = [projectSource];
    local.fields.push(field);
    local.records[0].values.link = ['saved-record-id'];
    open(field);
    const unavailable = [find('[data-record-link-file-name]').textContent,
      form.querySelector('footer > button[type=submit]').disabled, readRecordLinkSettings(form,[local])];
    click('[data-record-link-file-open]');
    const collidingProjectDisabled = find('[data-record-link-file-option]').disabled;
    click('[data-record-link-wps-cloud]');
    await waitFor(options);
    const otherDisabled = find(options + '[data-wps-cloud-key*="other"]').disabled;
    click(options + '[data-wps-cloud-key*="project"]');
    click('[data-wps-cloud-confirm]');
    await waitFor('[data-link-scope]');
    const restored = readRecordLinkSettings(form,[local]);
    const otherTableDisabled = form.elements.recordLinkTableId.querySelector('option[value=archive]').disabled;
    set('recordLinkTableId','archive');
    const lockedTable = form.elements.recordLinkTableId.value;
    const filter = { mode:'all', rules:[{targetFieldId:'name',value:'保留的条件'}] };
    sources = [projectSource];
    open({ ...field,recordLinkSettings:{ ...sourceSettings, filter, displayFieldIds:['name'] } });
    const unavailableWithFilter = readRecordLinkSettings(form,[local]);
    await launch();
    await waitFor(options);
    click(options + '[data-wps-cloud-key*="project"]');
    click('[data-wps-cloud-confirm]');
    await waitFor('[data-record-link-filter]');
    const restoredWithFilter = readRecordLinkSettings(form,[local]);
    open(undefined);
    await launch();
    await waitFor(options);
    click(options + '[data-wps-cloud-key*="project"]');
    click('[data-wps-cloud-confirm]');
    await waitFor('[data-record-link-file-name]');
    set('recordLinkTableId','remote');
    click('[data-record-link-lookup-field="name"]');
    click('[data-record-link-file-open]');
    click('[data-record-link-file-option]');
    click('[data-record-link-file-confirm]');
    const reset = form.elements.recordLinkTableId.value;
    set('recordLinkTableId','remote');
    click('[data-link-scope-trigger]');
    click('[data-link-scope-next=specified]');
    const projectHasViews = Boolean(find('[data-link-scope-next=views]'));
    const project = [find('[data-record-link-file-name]').textContent, readRecordLinkSettings(form,[local]),
      find('[data-record-link-lookup-name]').textContent, readRecordLinkLookupFields(form)];
    dispose();
    return { requests, chosen, wpsScopes, sourceSettings, unavailable, collidingProjectDisabled, otherDisabled, restored, otherTableDisabled, lockedTable,
      unavailableWithFilter, restoredWithFilter, reset, project, projectHasViews };
  `);
  const settings = { tableId:'remote',sourceResourceId:'wps_remote',wpsSource:{driveId:'mine',fileId:'project'},viewId:'visible',multiple:true };
  const { viewId, ...sourceSettings } = settings;
  const filtered = { ...sourceSettings, filter:{mode:'all',rules:[{targetFieldId:'name',value:'保留的条件'}]}, displayFieldIds:['name'] };
  assert.deepEqual(result, {
    requests: Array.from({length:4}, () => ({driveId:'mine',fileId:'project'})),
    chosen: ['项目排期.dbt',''], wpsScopes:['符合条件的记录'], sourceSettings,
    unavailable: ['WPS 云文件不可用',false,settings], collidingProjectDisabled: true, otherDisabled: true, restored: settings,
    otherTableDisabled: true, lockedTable:'remote', unavailableWithFilter: filtered, restoredWithFilter: filtered,
    reset:'',project:['项目资料排期',{tableId:'remote',sourceResourceId:'wps_remote',multiple:true},'项目名称',[]], projectHasViews:true,
  });
});

test('file picker uses real recent and starred metadata and preserves the pending choice across categories', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openSettingsFixture(t);
  const result = await evaluate(`
    const { recordLinkSettingsMarkup, bindRecordLinkSettings } = await import('/smart-document-record-link-settings.js');
    const tables = ${JSON.stringify(tables)};
    const doc = { tables: [{ id:'resourceTable', title:'资料表', fields:[], views:[] }] };
    let files = [
      { id:'recentOne', title:'工程一', document:doc, recentRank:1 },
      { id:'starOnly', title:'工程星标', document:doc, starred:true },
      { id:'recentZero', title:'工程新建', document:doc, recentRank:0, starred:true },
      { id:'regular', title:'普通文件', document:doc },
    ];
    const list = () => files;
    const form = document.createElement('form');
    form.innerHTML = '<select name="type"><option value="recordLink">单向关联</option></select>'
      + recordLinkSettingsMarkup(undefined, tables, 'tasks', list) + '<footer><button type="submit">确定</button></footer>';
    document.querySelector('.sd-editor').append(form);
    const dispose = bindRecordLinkSettings(form, tables, undefined, list);
    const find = selector => form.querySelector(selector);
    const click = selector => find(selector)?.click();
    const label = () => find('[data-record-link-file-category][aria-pressed=true]')?.textContent;
    const visible = () => [...form.querySelectorAll('[data-record-link-file-option]')].map(option => option.textContent);
    const findFile = value => {
      const search = find('[data-record-link-file-search]');
      search.value = value; search.dispatchEvent(new Event('input', {bubbles:true}));
    };
    const empty = () => find('[data-record-link-file-empty]').textContent;
    const category = id => click('[data-record-link-file-category="' + id + '"]');
    click('[data-record-link-file-open]');
    if (!label()) return null;
    const recent = [label(), visible()];
    click('[data-record-link-file-option=recentOne]');
    category('starred');
    const starred = [label(), visible(), find('[data-record-link-file-confirm]').disabled,
      find('[data-record-link-file-selection]').textContent.trim()];
    findFile('普通');
    const withinStarred = [visible(), empty()];
    category('project');
    const withinProject = [label(), visible()];
    click('[data-record-link-file-confirm]');
    const submitted = form.elements.recordLinkSourceResourceId.value;
    files = [{ id:'regular',title:'普通文件',document:doc }];
    click('[data-record-link-file-open]');
    const fallback = [label(), visible(), find('[data-record-link-file-confirm]').disabled];
    category('recent');
    const noRecent = empty();
    category('starred');
    const noStars = empty();
    dispose();
    return { recent, starred, withinStarred, withinProject, submitted, fallback, noRecent, noStars };
  `);
  assert.deepEqual(result, {
    recent: ['最近', ['工程新建', '工程一']],
    starred: ['星标', ['工程星标', '工程新建'], false, '已选：工程一'],
    withinStarred: [[], '没有匹配的文件'],
    withinProject: ['项目资料', ['普通文件']],
    submitted: 'recentOne',
    fallback: ['项目资料', ['普通文件'], true],
    noRecent: '最近没有打开过可关联的智能表格',
    noStars: '没有星标的智能表格',
  });
});

test('quick lookup choices are scoped to the selected file and revalidated when read', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openSettingsFixture(t);
  const result = await evaluate(`
    const { recordLinkSettingsMarkup, bindRecordLinkSettings, readRecordLinkLookupFields } = await import('/smart-document-record-link-settings.js');
    const sourceTable = title => ({id:'same',title,views:[],fields:[{id:'shared',title,type:'text'}]});
    const tables = [sourceTable('本地字段')];
    const one = sourceTable('第一文件字段'), two = sourceTable('第二文件字段');
    const files = [{id:'first',title:'第一文件', document:{tables:[one]}},{id:'second',title:'第二文件',document:{tables:[two]}}];
    const listRelationSources = () => files;
    const form = document.createElement('form');
    form.innerHTML = '<select name="type"><option value="recordLink">单向关联</option></select>'
      + recordLinkSettingsMarkup(undefined, tables, 'same', listRelationSources) + '<footer><button type="submit">确定</button></footer>';
    document.querySelector('.sd-editor').append(form);
    const dispose = bindRecordLinkSettings(form, tables, undefined, listRelationSources);
    const click = selector => form.querySelector(selector)?.click();
    const chooseTable = () => {
      form.elements.recordLinkTableId.value = 'same';
      form.elements.recordLinkTableId.dispatchEvent(new Event('input',{bubbles:true}));
    };
    const choose = id => {
      click('[data-record-link-file-open]');
      click('[data-record-link-file-option="' + id + '"]');
      click('[data-record-link-file-confirm]');
      chooseTable();
    };
    const checked = () => readRecordLinkLookupFields(form, {tables,listRelationSources});
    const caption = () => form.querySelector('[data-record-link-lookup-name]')?.textContent ?? '';
    const toggle = () => click('[data-record-link-lookup-field="shared"]');
    chooseTable();
    toggle();
    const local = [caption(), checked()];
    choose('first');
    const firstInitial = [caption(), checked()];
    toggle();
    const firstSelected = checked();
    form.elements.recordLinkSourceResourceId.value = 'second';
    const mismatchedResource = checked();
    form.elements.recordLinkSourceResourceId.value = 'first';
    choose('second');
    const secondInitial = [caption(), checked()];
    toggle();
    two.fields = [];
    let stale = '';
    try { checked(); } catch (error) { stale = error.message; }
    click('[data-record-link-file-clear]');
    chooseTable();
    const localAgain = [caption(), checked()];
    dispose();
    return {local, firstInitial, firstSelected, mismatchedResource, secondInitial, stale, localAgain};
  `);
  assert.deepEqual(result, {
    local: ['本地字段', ['shared']],
    firstInitial: ['第一文件字段', []], firstSelected: ['shared'], mismatchedResource: [],
    secondInitial: ['第二文件字段', []], stale: '要创建查找引用的来源字段已改变，请重新选择',
    localAgain: ['本地字段', []],
  });
});

test('manual association settings save and reopen a blank-field condition with no value input', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openSettingsFixture(t);
  const result = await evaluate(`
    const { recordLinkSettingsMarkup, bindRecordLinkSettings, readRecordLinkSettings } = await import('/smart-document-record-link-settings.js');
    const fields = [{ id:'name', title:'名称', type:'text' }];
    const tables = [{ id:'local', title:'本地表', fields, views:[] }, { id:'target', title:'来源', fields, views:[] }];
    function open(settings) {
      const form = document.createElement('form');
      form.innerHTML = recordLinkSettingsMarkup({ type:'recordLink', recordLinkSettings:settings }, tables, 'local')
        + '<footer><button type="submit">确定</button></footer>';
      document.querySelector('.sd-editor').append(form);
      const dispose = bindRecordLinkSettings(form, tables);
      return { form, close() { dispose(); form.remove(); } };
    }
    const editor = open({ tableId:'target', multiple:true });
    editor.form.querySelector('[data-link-scope-trigger]').click();
    editor.form.querySelector('[data-link-scope-next=specified]').click();
    editor.form.querySelector('[data-link-scope-choice=conditions]').click();
    const operator = editor.form.querySelector('[data-lookup-operator]');
    operator.value = 'empty';
    operator.dispatchEvent(new Event('change', { bubbles:true }));
    const saved = readRecordLinkSettings(editor.form, tables);
    editor.close();
    const reopened = open(saved);
    const selected = reopened.form.querySelector('[data-lookup-operator]').value;
    const hasValueInput = Boolean(reopened.form.querySelector('[data-lookup-right]'));
    reopened.close();
    return { saved, selected, hasValueInput };
  `);
  assert.deepEqual(result, {
    saved: { tableId:'target', multiple:true, filter:{ mode:'all', rules:[{ targetFieldId:'name', operator:'empty' }] } },
    selected:'empty', hasValueInput:false,
  });
});

test('manual cross-file conditions select source values and restore saved choices', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openSettingsFixture(t);
  const result = await evaluate(`
    const { recordLinkSettingsMarkup, bindRecordLinkSettings, readRecordLinkSettings } = await import('/smart-document-record-link-settings.js');
    const fields = [{ id:'name', title:'文本', type:'text' }];
    const tables = [{ id:'local', title:'本地表', fields, views:[], records:[{values:{name:'本地值'}}] }];
    const remote = { id:'remote', title:'来源表', fields, views:[], records:[
      { values:{name:'合成甲'} }, { values:{name:'合成乙'} },
    ] };
    const listSources = () => [{id:'external', title:'独立来源', document:{tables:[remote]}}];
    function open(settings) {
      const form = document.createElement('form');
      form.innerHTML = recordLinkSettingsMarkup({type:'recordLink', recordLinkSettings:settings}, tables, 'local', listSources)
        + '<footer><button type="submit">确定</button></footer>';
      document.querySelector('.sd-editor').append(form);
      const dispose = bindRecordLinkSettings(form, tables, undefined, listSources);
      return { form, close() { dispose(); form.remove(); } };
    }
    const original = { tableId:'remote', sourceResourceId:'external', multiple:true };
    const editor = open(original);
    const find = selector => editor.form.querySelector(selector);
    find('[data-link-scope-trigger]').click();
    find('[data-link-scope-next=specified]').click();
    find('[data-link-scope-choice=conditions]').click();
    const select = find('[data-lookup-operator]');
    const operators = [...select.options].map(option => option.value);
    if (!operators.includes('in')) { editor.close(); return { operators }; }
    select.value = 'in';
    select.dispatchEvent(new Event('change', {bubbles:true}));
    const before = find('button[type=submit]').disabled;
    find('[data-button-text-values-open]').click();
    const candidates = [...editor.form.querySelectorAll('[data-button-text-values-list] label span')].map(item => item.textContent);
    const search = find('[data-button-text-values-search]');
    search.value = '乙';
    search.dispatchEvent(new Event('input', {bubbles:true}));
    const filtered = [...editor.form.querySelectorAll('[data-button-text-values-list] label span')].map(item => item.textContent);
    find('[data-button-text-value]').click();
    find('[data-button-text-values-confirm]').click();
    const after = find('button[type=submit]').disabled;
    const saved = readRecordLinkSettings(editor.form, tables);
    editor.close();
    const reopened = open(saved);
    const restored = readRecordLinkSettings(reopened.form, tables);
    reopened.close();
    return { operators, before, candidates, filtered, after, saved, restored };
  `);
  const saved = { tableId:'remote', sourceResourceId:'external', multiple:true,
    filter:{ mode:'all', rules:[{ targetFieldId:'name', operator:'in', value:['合成乙'] }] } };
  assert.deepEqual(result, {
    operators:['in', 'eq', 'ne', 'contains', 'notContains', 'startsWith', 'endsWith', 'empty', 'notEmpty'],
    before:true, candidates:['空白（空单元格）', '合成甲', '合成乙'], filtered:['合成乙'], after:false, saved, restored:saved,
  });
});

test('external association settings restore typed automatic rules and reject an unavailable source file', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openSettingsFixture(t);
  const result = await evaluate(`
    const { recordLinkSettingsMarkup, bindRecordLinkSettings, readRecordLinkSettings } = await import('/smart-document-record-link-settings.js');
    const tables = [{ id:'local', title:'本表', fields:[{id:'localName', title:'当前编号', type:'text'}], views:[] }];
    const field = { type:'recordLink', recordLinkSettings:{sourceResourceId:'external', tableId:'local', mode:'automatic', multiple:true,
      rules:[{targetFieldId:'externalName',currentFieldId:'localName'}] } };
    let files = [{id:'external',title:'外部项目资料',document:{tables:[{
      id:'local',title:'外部来源表',fields:[{id:'externalName',title:'来源编号',type:'text'}],views:[],
    }]}}];
    const form = document.createElement('form');
    form.innerHTML = recordLinkSettingsMarkup(field, tables, 'local', () => files) + '<footer><button type="submit">确定</button></footer>';
    document.querySelector('.sd-editor').append(form);
    const dispose = bindRecordLinkSettings(form, tables, undefined, () => files);
    const actual = readRecordLinkSettings(form, tables);
    const manualHidden = form.querySelector('[data-link-scope]').hidden;
    const selectedSource = form.elements.recordLinkTableId.selectedOptions[0].textContent;
    files = [];
    let rejected = false;
    try { readRecordLinkSettings(form, tables); } catch (error) { rejected = /来源文件不可用/u.test(error.message); }
    dispose();
    form.remove();
    const reopened = document.createElement('form');
    reopened.innerHTML = recordLinkSettingsMarkup(field, tables, 'local', () => files) + '<footer><button type="submit">确定</button></footer>';
    document.querySelector('.sd-editor').append(reopened);
    const cleanup = bindRecordLinkSettings(reopened, tables, undefined, () => files);
    const missing = [reopened.querySelector('[data-record-link-file-name]').textContent, reopened.elements.recordLinkTableId.value,
      reopened.querySelector('footer button[type=submit]').disabled];
    cleanup();
    return { actual, manualHidden, selectedSource, rejected, missing };
  `);
  assert.deepEqual(result, {
    actual: { tableId: 'local', sourceResourceId: 'external', mode: 'automatic', multiple: true,
      rules: [{ targetFieldId: 'externalName', currentFieldId: 'localName' }] },
    manualHidden: true,
    selectedSource: '外部来源表',
    rejected: true,
    missing: ['来源文件不可用', '', true],
  });
});

test('external automatic association selects a specified value from the source table and restores it on reopen', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openSettingsFixture(t);
  const result = await evaluate(`
    const { recordLinkSettingsMarkup, bindRecordLinkSettings, readRecordLinkSettings } = await import('/smart-document-record-link-settings.js');
    const { smartWpsRelationSourceId } = await import('/core/smart-document-wps-source.js');
    const owner = { id:'owner', title:'本表', fields:[{id:'query', title:'本表文本', type:'text'}], views:[] };
    const target = { id:'target', title:'外部表', fields:[{id:'label', title:'名称', type:'text'}], views:[], records:[
      {id:'a', values:{label:'来源甲'}}, {id:'b', values:{label:'来源乙'}}, {id:'blank', values:{label:null}},
    ] };
    const wpsSource = {driveId:'drive', fileId:'source'};
    const sourceId = smartWpsRelationSourceId(wpsSource);
    const files = () => [{id:sourceId, title:'独立 WPS 文件', wpsSource, document:{tables:[target]}}];
    const sample = { type:'recordLink', recordLinkSettings:{sourceResourceId:sourceId, wpsSource, tableId:'target', mode:'automatic', multiple:true,
      rules:[{targetFieldId:'label',currentFieldId:'query'}]} };
    function open(field) {
      const form = document.createElement('form');
      form.innerHTML = recordLinkSettingsMarkup(field, [owner], owner.id, files) + '<footer><button type="submit">确定</button></footer>';
      document.querySelector('.sd-editor').append(form);
      const dispose = bindRecordLinkSettings(form, [owner], undefined, files);
      return {form, dispose};
    }
    const {form, dispose} = open(sample);
    const q = selector => form.querySelector(selector);
    const operator = q('[data-match-operator]');
    if (![...operator.options].some(option => option.value === 'in')) return {missing:true};
    operator.value = 'in';
    operator.dispatchEvent(new Event('change', {bubbles:true}));
    const noValueBlocked = q('footer > button[type=submit]').disabled;
    q('[data-button-text-values-open]').click();
    const search = q('[data-button-text-values-search]');
    search.value = '来源乙';
    search.dispatchEvent(new Event('input', {bubbles:true}));
    q('[data-button-text-value]').click();
    q('[data-button-text-values-confirm]').click();
    const rules = readRecordLinkSettings(form, [owner]).rules;
    const valueAccepted = !q('footer > button[type=submit]').disabled;
    dispose();
    form.remove();
    const reopened = open({ ...sample, recordLinkSettings:{...sample.recordLinkSettings,rules} });
    const reloaded = readRecordLinkSettings(reopened.form, [owner]).rules;
    reopened.dispose();
    return { noValueBlocked, valueAccepted, rules, reloaded };
  `);
  const rules = [{ targetFieldId:'label',operator:'in',value:['来源乙'] }];
  assert.deepEqual(result, { noValueBlocked:true, valueAccepted:true, rules, reloaded:rules });
});

test('an imported automatic source view survives field editing and is explicit when unavailable', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openSettingsFixture(t);
  const result = await evaluate(`
    const { recordLinkSettingsMarkup, bindRecordLinkSettings, readRecordLinkSettings } = await import('/smart-document-record-link-settings.js');
    const fields = [{ id:'name', title:'编号', type:'text' }];
    const tables = [
      { id:'local', title:'本表', fields, views:[] },
      { id:'target', title:'来源表', fields, views:[{ id:'subset', title:'筛选视图' }] },
    ];
    const original = { tableId:'target', viewId:'subset', mode:'automatic', multiple:true,
      rules:[{ targetFieldId:'name', currentFieldId:'name' }] };
    function open(settings) {
      const form = document.createElement('form');
      form.innerHTML = recordLinkSettingsMarkup({ type:'recordLink', recordLinkSettings:settings }, tables, 'local')
        + '<footer><button type="submit">确定</button></footer>';
      document.querySelector('.sd-editor').append(form);
      const dispose = bindRecordLinkSettings(form, tables);
      return { form, scope:form.elements.recordLinkAutomaticViewId, submit:form.querySelector('button[type=submit]'),
        close() { dispose(); form.remove(); } };
    }
    const panel = open(original);
    const roundtrip = [panel.scope.selectedOptions[0].textContent, readRecordLinkSettings(panel.form, tables)];
    panel.close();
    tables[1].views[0].options = { filters:[{ fieldId:'contact', operator:'in', value:{ currentViewer:true } }] };
    const personScoped = open(roundtrip[1]);
    const selected = personScoped.scope.selectedOptions[0];
    let failure;
    try { readRecordLinkSettings(personScoped.form, tables); }
    catch (error) { failure = error.message; }
    const personal = [selected.textContent, selected.disabled, personScoped.submit.disabled, failure];
    personScoped.form.querySelector('[name=recordLinkMode][value=manual]').click();
    const manual = readRecordLinkSettings(personScoped.form, tables);
    personScoped.close();
    tables[1].views = [];
    const reopened = open(roundtrip[1]);
    const missing = [reopened.scope.value, reopened.scope.selectedOptions[0].textContent, reopened.submit.disabled];
    reopened.scope.value = '';
    reopened.scope.dispatchEvent(new Event('input', { bubbles:true }));
    const repaired = [reopened.submit.disabled, readRecordLinkSettings(reopened.form, tables)];
    reopened.close();
    return { roundtrip, personal, manual, missing, repaired };
  `);
  const rules = [{ targetFieldId: 'name', currentFieldId: 'name' }];
  assert.deepEqual(result, {
    roundtrip: ['筛选视图', { tableId: 'target', viewId: 'subset', mode: 'automatic', multiple: true, rules }],
    personal: ['筛选视图（含当前登录人条件）', true, true, '自动匹配来源视图含当前登录人条件，请重新选择'],
    manual: { tableId: 'target', viewId: 'subset', multiple: true },
    missing: ['subset', '原视图不可用', true],
    repaired: [false, { tableId: 'target', mode: 'automatic', multiple: true, rules }],
  });
});

test('a deleted external view keeps its saved ID and requires an explicit scope change', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openSettingsFixture(t);
  const result = await evaluate(`
    const { recordLinkSettingsMarkup, bindRecordLinkSettings, readRecordLinkSettings } = await import('/smart-document-record-link-settings.js');
    const tables = [{ id:'local', title:'本地表', fields:[], views:[] }];
    const target = { id:'remote', title:'外部表', fields:[], views:[{id:'available',title:'当前视图'}] };
    const listSources = () => [{id:'external',title:'外部项目资料',document:{tables:[target]}}];
    const field = { type:'recordLink', recordLinkSettings:{sourceResourceId:'external',tableId:'remote',viewId:'deleted',multiple:true} };
    const form = document.createElement('form');
    form.innerHTML = recordLinkSettingsMarkup(field, tables, 'local', listSources) + '<footer><button type="submit">确定</button></footer>';
    document.querySelector('.sd-editor').append(form);
    const cleanup = bindRecordLinkSettings(form, tables, undefined, listSources);
    const scope = form.querySelector('[data-link-scope-trigger]'), submit = form.querySelector('footer > button[type=submit]');
    const scopeState = () => [form.elements.recordLinkScope.value, scope.querySelector('[data-link-scope-label]').textContent, submit.disabled];
    const read = () => {
      try { return readRecordLinkSettings(form, tables); }
      catch (error) { return error.message; }
    };
    const reopened = [...scopeState(), read()];
    openRelationScopeViews(form);
    form.querySelector('[data-link-scope-view=available]').click();
    const replaced = [submit.disabled, read()];
    openRelationScopeViews(form);
    const staleChoice = form.querySelector('[data-link-scope-view=available]');
    target.views = [];
    const stale = read();
    staleChoice.click();
    const removedWhileOpen = [...scopeState(), !!form.querySelector('[data-link-scope-view=available]')];
    scope.click();
    scope.click();
    form.querySelector('[data-link-scope-choice=all]').click();
    const cleared = [submit.disabled, read()];
    cleanup();
    return { reopened, replaced, stale, removedWhileOpen, cleared };
  `);
  const missing = '关联来源视图已改变，请重新选择';
  assert.deepEqual(result, {
    reopened: ['deleted', '原视图不可用', true, missing],
    replaced: [false, { tableId:'remote', sourceResourceId:'external', viewId:'available', multiple:true }],
    stale: missing,
    removedWhileOpen: ['available', '原视图不可用', true, false],
    cleared: [false, { tableId:'remote', sourceResourceId:'external', multiple:true }],
  });
});

test('lookup settings use the linked file’s fields even when table and field IDs collide with the current file', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openSettingsFixture(t);
  const result = await evaluate(`
    const { fieldPanel, bindSmartFieldSettings, readSmartFieldSettings } = await import('/smart-document-field-settings.js');
    const field = { id:'lookup', type:'lookup', title:'引用外部值', lookupSettings:{ source:'relation', linkFieldId:'linked',
      targetFieldId:'lookup', aggregation:'Origin', rules:[{ targetFieldId:'amount', currentFieldId:'quantity' }] } };
    const current = { id:'sameTable', title:'本地表', fields:[
      { id:'linked', title:'外部关联', type:'recordLink', recordLinkSettings:{sourceResourceId:'external',tableId:'sameTable',multiple:true} },
      { id:'amount', title:'同名本地字段', type:'text' }, { id:'quantity', title:'本地数量', type:'number' }, field,
    ], views:[], records:[] };
    let files = [{ id:'external', title:'外部文件', document:{ tables:[{ id:'sameTable', title:'外部表', fields:[
      { id:'lookup', title:'外部可返回内容', type:'text' }, { id:'amount', title:'外部数量', type:'number' },
    ], views:[], records:[] }] } }];
    const tables = [current], listRelationSources = () => files;
    const mount = () => {
      const spec = fieldPanel(field, { tables, tableId:current.id, listRelationSources });
      const form = document.createElement('form');
      form.innerHTML = '<div class="sd-panel-body">' + spec.body + '</div><p data-panel-error></p><footer><button type="submit">确定</button>' + spec.footerEnd + '</footer>';
      document.querySelector('.sd-editor').append(form);
      const dispose = bindSmartFieldSettings(form, { tables, tableId:current.id, listRelationSources });
      return { form, dispose };
    };
    const first = mount();
    const controls = first.form.elements;
    const options = [...controls.lookupTargetField.options].filter(option => option.value).map(option => option.textContent.trim().split(' ').at(-1));
    if (!options.includes('外部可返回内容')) return {options};
    const restored = readSmartFieldSettings(first.form, current, tables).lookupSettings;
    files = [];
    let revoked;
    try { readSmartFieldSettings(first.form, current, tables); } catch (error) { revoked = /来源文件或数据表不可用/u.test(error.message); }
    first.dispose(); first.form.remove();
    const missing = mount();
    const disabled = missing.form.elements.lookupTargetField.disabled;
    const oneUnavailable = [...missing.form.elements.lookupTargetField.options].map(option => option.textContent.trim());
    missing.dispose(); missing.form.remove();
    return { options, restored, revoked, disabled, oneUnavailable };
  `);
  assert.deepEqual(result, {
    options: ['外部可返回内容', '外部数量'],
    restored: { source: 'relation', linkFieldId: 'linked', targetFieldId: 'lookup', aggregation: 'Origin',
      rules: [{ targetFieldId: 'amount', currentFieldId: 'quantity' }] },
    revoked: true,
    disabled: true,
    oneUnavailable: ['关联来源文件或数据表不可用'],
  });
});
