import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { chooseButtonAction, hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
async function loadEditor(t) {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const evaluate = async body => {
    const result = await send('Runtime.evaluate', { expression: `(async()=>{${body}})()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  async function waitFor(expression) {
    for (let tries = 0; tries < 100 && !await evaluate(`return !!(${expression})`); tries++) await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(await evaluate(`return !!(${expression})`), true, expression);
  }
  await send('Page.navigate', { url: host.url });
  await waitFor('window.ready');
  await evaluate(`
    window.find = selector => document.querySelector(selector);
    window.click = selector => find(selector).click();
    window.set = (selector, value) => { const input = find(selector); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
    window.chooseButtonAction = ${chooseButtonAction.toString()};
  `);
  return { evaluate, waitFor, send, getTargets: () => cdp.send('Target.getTargets') };
}

test('button condition picker saves and reopens the current contact and evaluates the identity on click', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 870, deviceScaleFactor: 1, mobile: false });
  await evaluate(`
    const table = sample.tables[0];
    const people = ['a', 'b'].map(char => ({ id: 'wps:' + char.repeat(64), name: '同名验收人' }));
    window.activeViewer = people[0].id;
    window.openWithViewer = () => reopen(true, { actorContact: people[0], readViewerContactId: () => activeViewer });
    table.fields.push({ id: 'reviewer', title: '验收人', type: 'contact' }, { id: 'approve', title: '验收', type: 'button' });
    table.records.forEach((record, index) => {
      record.values.reviewer = [people[index]];
      record.values.status = '待办';
    });
    window.openApprove = () => click('thead [data-action=field-edit][data-field-id=approve]');
    await openWithViewer();
    openApprove();
  `);
  await waitFor("find('[data-button-flow-choice]')");
  await evaluate(`
    window.buttonCondition = selector => '[data-button-flow-pane=trigger] ' + selector;
    window.buttonScope = selector => '[data-button-record-scope-conditions] ' + selector;
    chooseButtonAction('updateRecord');
    set('[name=buttonFieldId]', 'status'); set('[name=buttonTargetValue]', '完成');
    set('[name=buttonRecordScope]', 'matching');
    click(buttonScope('[data-automation-conditions-open]'));
    set(buttonScope('[data-automation-condition-field]'), 'reviewer');
    click('[data-button-flow-step=trigger]');
    click(buttonCondition('[data-automation-conditions-open]')); click(buttonCondition('[data-automation-condition-add]'));
    set(buttonCondition('[data-automation-condition-field]'), 'reviewer');
  `);
  assert.equal(await evaluate(`return Boolean(find(buttonCondition('[data-person-filter-open]')))`), true,
    'contact conditions open the person picker');
  await evaluate(`
    click('[data-button-flow-step=action]');
    click(buttonScope('[data-person-filter-open]')); click(buttonScope('[data-person-filter-viewer]'));
    click('[data-button-flow-step=trigger]');
  `);
  await evaluate(`click(buttonCondition('[data-person-filter-open]')); click(buttonCondition('[data-person-filter-viewer]'))`);
  assert.equal(await evaluate(`return find(buttonCondition('[data-automation-condition-value]')).value`), '我（当前登录人）');
  await evaluate(`set(buttonCondition('[data-automation-condition-operator]'), 'in'); click('[data-button-flow-enable]')`);
  await waitFor("!find('[data-button-flow-dialog]')");
  await evaluate("find('[data-panel-form]').requestSubmit()");
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate(`return sample.tables[0].fields.find(field => field.id === 'approve').buttonSettings.conditions`),
    [{ fieldId: 'reviewer', operator: 'in', value: { currentViewer: true } }]);
  assert.deepEqual(await evaluate(`return sample.tables[0].fields.find(field => field.id === 'approve').buttonSettings.action.scope`),
    { type: 'matching', conditions: [{ fieldId: 'reviewer', operator: 'eq', value: { currentViewer: true } }] });
  await evaluate("await openWithViewer(); openApprove()");
  await waitFor("find('[data-button-flow-open]')");
  await evaluate("click('[data-button-flow-open]'); click('[data-button-flow-step=trigger]'); click(buttonCondition('[data-person-filter-open]'))");
  assert.equal(await evaluate(`return find(buttonCondition('[data-person-filter-viewer]')).getAttribute('aria-pressed')`), 'true');
  await evaluate(`
    click('[data-button-flow-cancel]'); click('[data-panel-form] [data-action=panel-cancel]');
    window.approve = recordId => click('[data-smart-button][data-record-id='+recordId+'][data-button-field-id=approve]');
    window.approvalStatuses = () => editor.getDocument().tables[0].records.map(row => row.values.status);
    approve('b');
  `);
  await waitFor(`find('[data-smart-status]').textContent.includes('未符合')`);
  assert.deepEqual(await evaluate('return approvalStatuses()'), ['待办', '待办']);
  await evaluate(`approve('a')`);
  await waitFor(`approvalStatuses()[0] === '完成'`);
  await evaluate(`activeViewer = undefined; approve('b')`);
  await waitFor(`find('[data-smart-status]').textContent.includes('未符合')`);
  assert.deepEqual(await evaluate('return approvalStatuses()'), ['完成', '待办']);
  await evaluate(`activeViewer = 'wps:' + 'b'.repeat(64); approve('b')`);
  await waitFor(`approvalStatuses()[1] === '完成'`);
});

test('button settings save a style-only modification and display its colors in editor and reader', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 850, deviceScaleFactor: 1, mobile: false });
  await evaluate(`
    sample.tables[0].fields.push({id:'paint',title:'标记',type:'button'});
    await reopen();
    window.openPaint = () => click('thead [data-action=field-edit][data-field-id=paint]');
    openPaint();
  `);
  await waitFor("find('[data-button-flow-choice]')");
  await evaluate("chooseButtonAction('updateRecord')");
  assert.equal(await evaluate(`return find('[name=buttonModifyMode]')?.value`), 'values');
  await evaluate(`
    set('[name=buttonModifyMode]', 'styles');
    set('[name=buttonStyleFieldId]', 'title');
    set('[name=buttonTextColorMode]', 'set');
    set('[name=buttonTextColor]', '#960020');
    set('[name=buttonFillColorMode]', 'set');
    set('[name=buttonFillColor]', '#bbddee');
    click('[data-button-flow-enable]');
  `);
  await waitFor("!find('[data-button-flow-dialog]')");
  await evaluate("find('[data-panel-form]').requestSubmit()");
  await waitFor("!find('[data-panel-form]')");
  await evaluate(`window.hitPaint = () => click('[data-smart-button][data-record-id=a][data-button-field-id=paint]'); hitPaint()`);
  const colors = selector => evaluate(`
    const row = find(${JSON.stringify(selector)});
    const index = row.closest('table').querySelector('th[data-field-id=title]').cellIndex;
    const cell = row.cells[index];
    return [getComputedStyle(cell).backgroundColor, getComputedStyle(cell.firstElementChild ?? cell).color];
  `);
  assert.deepEqual(await colors('#app [data-record-row=a]'), ['rgb(187, 221, 238)', 'rgb(150, 0, 32)']);
  assert.equal(await evaluate(`return editor.getDocument().tables[0].records[0].values.title`), '第一条');
  assert.equal(await evaluate("return await editor.save()"), true);
  await evaluate("showReader(); await reopen(); openPaint()");
  await waitFor("find('[data-button-flow-open]')");
  await evaluate("click('[data-button-flow-open]')");
  assert.deepEqual(await evaluate(`return ['buttonModifyMode', 'buttonStyleFieldId', 'buttonTextColor', 'buttonFillColor']
    .map(name => find('[name=' + name + ']').value)`), ['styles', 'title', '#960020', '#bbddee']);
  await evaluate("click('[data-button-flow-cancel]'); click('[data-panel-form] [data-action=panel-cancel]')");
  assert.deepEqual(await colors('#reader [data-record-row=a]'), ['rgb(187, 221, 238)', 'rgb(150, 0, 32)']);
});

test('a published form button resolves the current filling link and can open its sharing settings', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    sample.tables[0].fields.push({id:'fill',title:'收集',type:'button'});
    window.formCalls=[];
    window.publication={canManage:true,active:false,allowCompany:false};
    await reopen(true,{formPublication:async (target, request)=>{
      formCalls.push({target, request});
      if (request.action==='publish') publication={...publication,active:true,shareId:'sf_test',audience:request.audience};
      return {...publication,...(request.action==='ticket' && publication.active ? {url:location.origin+'/smart-form.html#project/sf_test/sft_test'} : {})};
    }});
    click('thead [data-action=field-edit][data-field-id=fill]');
  `);
  await waitFor("find('[data-button-flow-choice]')");
  await evaluate("chooseButtonAction('openForm'); set('[name=buttonFormView]','form'); set('[name=buttonFormDestination]','published'); find('[data-panel-form]').requestSubmit();");
  await waitFor("!find('[data-panel-form]')");
  await evaluate(`
    window.hitButton=()=>click('[data-smart-button][data-record-id=a][data-button-field-id=fill]');
    window.openedFill=[];
    HTMLAnchorElement.prototype.click=function(){openedFill.push([this.href,this.target,this.rel]);};
    hitButton();
  `);
  await waitFor("find('[data-smart-form-share]')");
  assert.deepEqual(await evaluate('return formCalls.map(call=>call.request.action)'), ['ticket','status']);
  await evaluate("find('[data-panel-form]').requestSubmit()");
  await waitFor("find('[data-smart-form-share] [data-share-state]').textContent.includes('已开启')");
  await evaluate("click('[data-panel-form] [data-action=panel-cancel]'); hitButton();");
  await waitFor('openedFill.length===1');
  assert.deepEqual(await evaluate('return openedFill[0].slice(1)'), ['_blank','noopener noreferrer']);
  assert.deepEqual(await evaluate('return editor.getDocument().tables[0].fields.find(field=>field.id===\'fill\').buttonSettings.action'), {type:'openForm',viewId:'form',published:true});
  assert.equal(await evaluate('return editor.getDocument().tables[0].records.length'), 2);
});

test('direct button settings read back and open a row link or a form without creating records', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width:375, height:850, deviceScaleFactor:1, mobile:false });
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push({id:'link_action',title:'打开链接',type:'button'}, {id:'form_action',title:'填写表单',type:'button'});
    table.records[0].values.title='第一条 & next=2';
    await reopen();
    window.openButtonSettings = id => click('thead [data-action=field-edit][data-field-id='+id+']');
    window.buttonCell = id => '[data-smart-button][data-record-id=a][data-button-field-id='+id+']';
    openButtonSettings('link_action');
  `);
  await waitFor("find('[data-button-flow-choice]')");
  await evaluate(`
    chooseButtonAction('openLink');
    const input=find('[name=buttonLinkUrl]');
    window.linkBase = new URL('/?record=',location.origin).href;
    set('[name=buttonLinkUrl]',linkBase);
    input.setSelectionRange(input.value.length,input.value.length);
    const insert=find('[data-button-link-insert]');
    insert.value='title';
    insert.dispatchEvent(new Event('change',{bubbles:true}));
  `);
  assert.deepEqual(await evaluate(`
    const input=find('[name=buttonLinkUrl]'), bounds=input.getBoundingClientRect();
    return [input.placeholder,input.value===linkBase+'{{title}}',bounds.width>0&&bounds.left>=0&&bounds.right<=innerWidth];
  `),['https://',true,true]);
  await evaluate("find('[data-panel-form]').requestSubmit()");
  await waitFor("!find('[data-panel-form]')");
  await evaluate("openButtonSettings('form_action')");
  await waitFor("find('[data-button-flow-choice]')");
  await evaluate("chooseButtonAction('openForm')");
  assert.deepEqual(await evaluate("return [...find('[name=buttonFormView]').options].map(({value})=>value)"), ['', 'form']);
  await evaluate("set('[name=buttonFormView]','form'); find('[data-panel-form]').requestSubmit();");
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'),true);
  assert.deepEqual(await evaluate("return sample.tables[0].fields.find(field=>field.id==='form_action').buttonSettings.action"), {type:'openForm',viewId:'form'});
  await evaluate("await reopen(); openButtonSettings('link_action')");
  await waitFor("find('[data-button-flow-choice]')?.value==='openLink'");
  assert.equal(await evaluate("return find('[name=buttonLinkUrl]').value===linkBase+'{{title}}'"),true);
  await evaluate("chooseButtonAction('addRecord')");
  await waitFor("find('[data-button-flow-dialog][open]')");
  await evaluate("click('[data-button-flow-cancel]')");
  await waitFor("find('[data-button-flow-choice]')?.value==='openLink'");
  await evaluate("click('[data-panel-form] [data-action=panel-cancel]'); openButtonSettings('form_action')");
  await waitFor("find('[data-button-flow-choice]')?.value==='openForm'");
  assert.equal(await evaluate("return find('[name=buttonFormView]').value"),'form');
  await evaluate(`
    click('[data-panel-form] [data-action=panel-cancel]');
    HTMLAnchorElement.prototype.click=function(){window.openedLink={href:this.href,target:this.target,rel:this.rel};};
    click(buttonCell('link_action'));
  `);
  await waitFor('window.openedLink');
  assert.deepEqual(await evaluate(`return {...openedLink,href:openedLink.href.slice(location.origin.length)}`), {
    href:'/?record=%E7%AC%AC%E4%B8%80%E6%9D%A1%20%26%20next%3D2',target:'_blank',rel:'noopener noreferrer',
  });
  await evaluate("click(buttonCell('form_action'))");
  await waitFor("find('[data-select-view=form][aria-current=true]')&&find('[data-record-form]')");
  assert.deepEqual(await evaluate('return [persisted.length,sample.tables[0].records.length]'),[1,2]);
});

test('read-only grids, cards and record details open safe button links without enabling write actions', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, getTargets } = await loadEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    const settings = (label, action, extra) => ({label, color:'teal', successMessage:'', action, ...extra});
    const link = {type:'openLink',url:location.origin+'/?record={{title}}'};
    table.fields.push(
      {id:'link',title:'查看链接',type:'button',buttonSettings:settings('查看链接',link)},
      {id:'write',title:'修改记录',type:'button',buttonSettings:settings('修改记录',{type:'updateRecord',fieldId:'amount',value:100})},
      {id:'unsafe',title:'不安全链接',type:'button',buttonSettings:settings('不安全链接',{type:'openLink',url:'{{destination}}'})},
      {id:'disabled',title:'未启用链接',type:'button',buttonSettings:settings('未启用链接',link,{enabled:false})},
      {id:'destination',title:'链接字段',type:'text'},
    );
    Object.assign(table.records[0].values, {title:'甲 & 乙', destination:'javascript:alert(1)'});
    await reopen(false);
    showReader();
    window.buttonControls = surface => Array.from(find(surface).querySelectorAll('[data-smart-button]'), control => ({
      label:control.textContent.trim(), href:control.getAttribute('href')?.slice(location.origin.length) ?? null,
      target:control.getAttribute('target'), rel:control.getAttribute('rel'), disabled:control.disabled === true,
    }));
  `);
  const expected = [
    {label:'查看链接',href:'/?record=%E7%94%B2%20%26%20%E4%B9%99',target:'_blank',rel:'noopener noreferrer',disabled:false},
    ...['修改记录','不安全链接','未启用链接'].map(label => ({label,href:null,target:null,rel:null,disabled:true})),
  ];
  for (const surface of ['#app [data-record-row=a]', '#reader [data-record-row=a]']) {
    assert.deepEqual(await evaluate(`return buttonControls('${surface}')`), expected);
  }
  await evaluate(`
    const view = find('[data-reader-view]');
    view.value = 'gallery';
    view.dispatchEvent(new Event('change', {bubbles:true}));
  `);
  assert.deepEqual(await evaluate("return buttonControls('#reader [data-card-record=a]')"), expected);
  await evaluate("click('#reader [data-card-record=a] [data-action=record-detail]')");
  assert.deepEqual(await evaluate("return buttonControls('#reader [data-reader-detail]')"), expected);
  const href = await evaluate(`
    const link = find('#reader [data-reader-detail] a[data-smart-button]');
    link.focus();
    return link.href;
  `);
  const enter = {key:'Enter',code:'Enter',windowsVirtualKeyCode:13};
  await send('Input.dispatchKeyEvent', {type:'keyDown',...enter});
  await send('Input.dispatchKeyEvent', {type:'keyUp',...enter});
  let opened;
  for (let attempt = 0; attempt < 100 && !opened; attempt++) {
    const { targetInfos } = await getTargets();
    opened = targetInfos.find(target => target.type === 'page' && target.url === href);
    if (!opened) await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.ok(opened, 'keyboard activation opens the rendered link in a new tab');
  assert.deepEqual(await evaluate('return [persisted.length,editor.getDocument().tables[0].records[0].values.amount]'), [0,2]);
});

test('cross-table form buttons distinguish identical view IDs and keep the source draft when navigating', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width:375, height:850, deviceScaleFactor:1, mobile:false });
  await evaluate(`
    sample.tables[0].fields.push({id:'form_action',title:'填写表单',type:'button'});
    sample.tables.push({id:'archive',title:'归档表',fields:[{id:'entry',title:'归档标题',type:'text'}],records:[],views:[
      {id:'grid',title:'表格',type:'grid'}, {id:'form',title:'表单',type:'form'},
    ]});
    await reopen();
    window.openFormSettings=()=>click('thead [data-action=field-edit][data-field-id=form_action]');
    openFormSettings();
  `);
  await waitFor("find('[data-button-flow-choice]')");
  await evaluate("chooseButtonAction('openForm')");
  assert.deepEqual(await evaluate(`
    const control=find('[name=buttonFormView]');
    return [...control.querySelectorAll('optgroup')].map(group=>[group.label,[...group.querySelectorAll('option')].map(option=>option.text)]);
  `), [['项目任务',['表单']],['归档表',['表单']]]);
  await evaluate(`
    const formSelector='[name=buttonFormView]';
    const options=[...find(formSelector).options].filter(option=>option.text==='表单');
    if (options[0].value===options[1].value) throw Error('同名表单选项必须可区分');
    set(formSelector,options[1].value);
    find('[data-panel-form]').requestSubmit();
  `);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate("return sample.tables[0].fields.find(field=>field.id==='form_action').buttonSettings.action"),
    {type:'openForm',tableId:'archive',viewId:'form'});
  await evaluate('await reopen(); openFormSettings()');
  await waitFor("find('[data-button-flow-choice]')?.value==='openForm'");
  assert.deepEqual(await evaluate(`
    const control=find('[name=buttonFormView]'), bounds=control.getBoundingClientRect();
    return [control.selectedOptions[0].parentElement.label,bounds.width>0&&bounds.left>=0&&bounds.right<=innerWidth];
  `), ['归档表',true]);
  await evaluate(`
    click('[data-panel-form] [data-action=panel-cancel]');
    set('[data-cell-record=a][data-cell-field=title]','原表草稿');
    click('[data-smart-button][data-record-id=a][data-button-field-id=form_action]');
  `);
  await waitFor("find('[data-select-table=archive][data-select-view=form][aria-current=true]')&&find('[data-form-field=entry]')");
  assert.deepEqual(await evaluate('return [persisted.length,...editor.getDocument().tables.map(table=>table.records.length)]'), [1,2,0]);
  await evaluate("click('[data-select-table=t][data-select-view=grid]')");
  await waitFor("find('[data-select-table=t][data-select-view=grid][aria-current=true]')");
  assert.deepEqual(await evaluate(`return [find('[data-cell-record=a][data-cell-field=title]').value,sample.tables[0].records[0].values.title]`),
    ['原表草稿','第一条']);
});

test('form button rechecks editing permission after starting a view switch', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await loadEditor(t);
  await evaluate(`
    sample.tables[0].fields.push({id:'form_action',title:'填写表单',type:'button',buttonSettings:{
      label:'填写',color:'teal',successMessage:'',action:{type:'openForm',viewId:'form'},
    }});
    await reopen();
    click('[data-smart-button][data-record-id=a][data-button-field-id=form_action]');
    editor.setEditable(false);
  `);
  assert.deepEqual(await evaluate(`
    return [find('[data-select-table=t][data-select-view=grid]').getAttribute('aria-current'),
      find('[data-smart-button]')?.disabled,Boolean(find('[data-record-form]')),persisted.length];
  `), ['true',true,false,0]);
});

test('a form button in flight leaves a later view selection active', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await loadEditor(t);
  await evaluate(`
    sample.tables[0].fields.push({id:'form_action',title:'填写表单',type:'button',buttonSettings:{
      label:'填写',color:'teal',successMessage:'已打开归档表单',action:{type:'openForm',tableId:'archive',viewId:'form'},
    }});
    sample.tables.push({id:'archive',title:'归档表',fields:[{id:'entry',title:'归档标题',type:'text'}],records:[],views:[
      {id:'grid',title:'表格',type:'grid'}, {id:'form',title:'表单',type:'form'},
    ]});
  `);
  for (const [tableId, viewId] of [['t', 'kanban'], ['archive', 'grid']]) {
    const outcome = await evaluate(`
      await reopen();
      let formOpenings = 0;
      const observer = new MutationObserver(entries => {
        for (const entry of entries) for (const node of entry.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE && node.matches('[data-smart-form]')) formOpenings++;
        }
      });
      observer.observe(find('.sd-stage'), {childList:true});
      click('[data-smart-button][data-record-id=a][data-button-field-id=form_action]');
      click('[data-select-table=${tableId}][data-select-view=${viewId}]');
      await new Promise(resolve => setTimeout(resolve, 0));
      observer.disconnect();
      const active = find('[data-select-view][aria-current=true]');
      return [active.dataset.selectTable, active.dataset.selectView, formOpenings, find('[data-smart-status]').textContent, persisted.length];
    `);
    assert.deepEqual(outcome, [tableId, viewId, 0, '无未保存修改', 0]);
  }
});

test('WPS collaboration message setup keeps a group alias and three links when reopened', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width:375, height:850, deviceScaleFactor:1, mobile:false });
  await evaluate(`
    sample.tables[0].fields.push({ id:'message', title:'发送消息', type:'button' });
    window.messaging = { load:async()=>({available:true, groups:[{id:'project_chat',label:'测试群聊'}],members:[]}) };
    await reopen(true, {wpsButtonMessages:messaging});
    window.openMessage = () => click('thead [data-action=field-edit][data-field-id=message]');
    window.changeMessage = (selector,value) => { const item=find(selector); item.value=value;item.dispatchEvent(new Event('change',{bubbles:true})); };
    openMessage();
  `);
  await waitFor("find('[data-button-flow-choice]')");
  await evaluate(`chooseButtonAction('sendWpsMessage'); changeMessage('[data-wps-message-target]','chat');`);
  await waitFor("find('[data-wps-message-group]')?.options.length===2");
  await evaluate(`
    changeMessage('[data-wps-message-group]','project_chat');
    set('[data-wps-message-title]','工作事项'); set('[data-wps-message-content]','本周任务');
    changeMessage('[data-wps-message-navigation]','links');
    for(let i=1;i<=3;i++){
      const link=document.querySelectorAll('[data-wps-message-link-url]')[i-1];
      link.value='https://example.test/link-'+i;
      document.querySelectorAll('[data-wps-message-link-label]')[i-1].value='链接 '+i;
      if(i<3)click('[data-wps-message-link-add]');
    }
  `);
  assert.deepEqual(await evaluate(`
    const area=find('[data-button-flow-dialog]').getBoundingClientRect();
    return [area.left>=0&&area.right<=innerWidth,find('[data-wps-message-link-add]').disabled];
  `), [true,true]);
  await evaluate(`click('[data-button-flow-enable]');find('[data-panel-form]').requestSubmit();`);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'),true);
  assert.deepEqual(await evaluate("return persisted[0].tables[0].fields.at(-1).buttonSettings.action.recipient"),{type:'chat',groupId:'project_chat'});
  await evaluate('await reopen(true, {wpsButtonMessages:messaging});openMessage();');
  await waitFor("find('[data-button-flow-open]')");
  await evaluate("click('[data-button-flow-open]')");
  await waitFor("find('[data-wps-message-group]')?.selectedOptions[0].textContent==='测试群聊'");
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[data-wps-message-link-label]')].map(input=>input.value)`),['链接 1','链接 2','链接 3']);
});

test('a WPS message can replace a branch action, be copied with the branch, and run in the background', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    sample.tables[0].fields.push({ id:'message_flow', title:'发送流程', type:'button', buttonSettings:{
      label:'发送', color:'blue', successMessage:'', action:{ type:'sequence', steps:[
        { type:'updateRecord', fieldId:'amount', value:17 },
        { type:'branch', branches:[{ title:'验收分支', conditions:[{ fieldId:'amount', operator:'eq', value:2 }],
          steps:[{ type:'showGlobalPrompt', text:'待替换' }] }] },
      ] },
    } });
    window.messageRuns = [];
    window.mountMessageFlow = () => reopen(true, {
      wpsButtonMessages:{ load:async()=>({ available:true, groups:[{ id:'project_chat', label:'测试群聊' }], members:[] }) },
      buttonDelays:{ start:async request => { messageRuns.push(request);return { status:'sending', stepNumber:4 }; } },
    });
    window.openMessageFlow = () => click('[data-action=field-edit][data-field-id=message_flow]');
    window.setMessageChoice = (selector,value) => { const item=find(selector);item.value=value;item.dispatchEvent(new Event('change',{bubbles:true})); };
    await mountMessageFlow();openMessageFlow();
  `);
  await waitFor("find('[data-button-flow-open]:not([hidden])')");
  await evaluate(`
    click('[data-button-flow-open]');
    click('[data-button-branch-lane] [data-button-flow-replace-step]');
    click('[role=menu][aria-label=更换动作] [data-menu-choice=sendWpsMessage]');
    setMessageChoice('[data-wps-message-target]','chat');
  `);
  await waitFor("find('[data-wps-message-group]')?.options.length===2");
  await evaluate(`
    setMessageChoice('[data-wps-message-group]','project_chat');
    set('[data-wps-message-title]','分支消息');set('[data-wps-message-content]','合成正文');
    click('[data-button-flow-step][data-step-type=branch]');
    click('[data-button-branch-menu]');
    click('[role=menu][aria-label=分支操作] [data-menu-choice=copy]');
  `);
  await waitFor("document.querySelectorAll('[data-button-branch-lane]').length===2");
  await waitFor("Array.from(document.querySelectorAll('[data-wps-message-group]')).every(input=>input.value==='project_chat')");
  await evaluate("click('[data-button-flow-enable]')");
  await waitFor("!find('[data-button-flow-dialog]')");
  await evaluate("find('[data-panel-form]').requestSubmit()");
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'),true);
  const branches = await evaluate("return sample.tables[0].fields.at(-1).buttonSettings.action.steps[1].branches");
  assert.deepEqual(branches.map(({title,steps})=>[title,steps[0].type,steps[0].title]), [
    ['验收分支','sendWpsMessage','分支消息'], ['验收分支副本','sendWpsMessage','分支消息'],
  ]);
  await evaluate("await mountMessageFlow(); click('[data-record-row=a] [data-button-field-id=message_flow]')");
  await waitFor('messageRuns.length===1');
  assert.deepEqual(await evaluate('return messageRuns'), [{ tableId:'t', fieldId:'message_flow', recordId:'a' }]);
});

test('copying an incomplete WPS message branch keeps its draft and validates each copy on save', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    sample.tables[0].fields.push({ id:'draft_message_flow', title:'消息草稿', type:'button', buttonSettings:{
      label:'发送', color:'blue', successMessage:'', action:{ type:'branch', branches:[
        { title:'验收分支', conditions:[{ fieldId:'amount', operator:'eq', value:2 }], steps:[] },
      ] },
    } });
    await reopen(true, {
      wpsButtonMessages:{ load:async()=>({ available:true, groups:[{ id:'project_chat', label:'测试群聊' }], members:[] }) },
      buttonDelays:{ start() { throw Error('Unexpected execution'); } },
    });
    window.messageDraft = index => document.querySelectorAll('[data-wps-message-title]')[index].closest('[data-button-flow-pane]');
    window.changeDraft = (pane, selector, value) => {
      const control = pane.querySelector(selector);
      control.value = value;
      control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? 'change' : 'input', { bubbles:true }));
    };
    window.copyMessageBranch = index => {
      click('[data-button-flow-step][data-step-type=branch]');
      document.querySelectorAll('[data-button-branch-menu]')[index].click();
      click('[role=menu][aria-label=分支操作] [data-menu-choice=copy]');
    };
    click('[data-action=field-edit][data-field-id=draft_message_flow]');
  `);
  await waitFor("find('[data-button-flow-open]:not([hidden])')");
  await evaluate(`
    click('[data-button-flow-open]');
    click('[data-button-branch-add-step]');
    click('[role=menu][aria-label=添加操作] [data-menu-choice=sendWpsMessage]');
    copyMessageBranch(0);
  `);
  assert.equal(await evaluate("return document.querySelectorAll('[data-button-branch-lane]').length"), 2);
  await evaluate(`
    const draft = messageDraft(1);
    changeDraft(draft, '[data-wps-message-target]', 'chat');
    changeDraft(draft, '[data-wps-message-title]', '合成分支标题');
    changeDraft(draft, '[data-wps-message-navigation]', 'links');
    changeDraft(draft, '[data-wps-message-link-label]', '查看结果');
    copyMessageBranch(1);
  `);
  assert.deepEqual(await evaluate(`
    return [...document.querySelectorAll('[data-button-branch-title]')].map(input => input.value);
  `), ['验收分支', '验收分支副本', '验收分支副本副本']);
  assert.deepEqual(await evaluate(`
    return [...Array(3)].map((_, index) => {
      const draft = messageDraft(index);
      return ['target','title','content','navigation','link-label','link-url'].map(name =>
        draft.querySelector('[data-wps-message-'+name+']')?.value ?? null);
    });
  `), [
    ['user','','','none',null,null], ['chat','合成分支标题','','links','查看结果',''],
    ['chat','合成分支标题','','links','查看结果',''],
  ]);
  await evaluate("click('[data-button-flow-enable]')");
  assert.match(await evaluate("return messageDraft(0).querySelector('[data-button-flow-error]').textContent"), /接收者/);
  await evaluate(`
    for (const index of [0,1,2]) {
      const lane = document.querySelectorAll('[data-button-branch-lane]')[index];
      lane.querySelector('[data-button-flow-step=action]').click();
      changeDraft(messageDraft(index), '[data-wps-message-target]', 'chat');
    }
  `);
  await waitFor("[...document.querySelectorAll('[data-wps-message-group]')].every(select=>select.options.length===2)");
  await evaluate(`
    for (const index of [0,1,2]) {
      const draft = messageDraft(index);
      changeDraft(draft, '[data-wps-message-group]', 'project_chat');
      changeDraft(draft, '[data-wps-message-title]', '标题 '+index);
      changeDraft(draft, '[data-wps-message-content]', '正文 '+index);
    }
    changeDraft(messageDraft(1), '[data-wps-message-link-url]', 'https://example.test/first');
    click('[data-button-flow-enable]');
  `);
  assert.match(await evaluate("return messageDraft(2).querySelector('[data-button-flow-error]').textContent"), /完整的 HTTP 或 HTTPS 链接/);
  await evaluate(`
    changeDraft(messageDraft(2), '[data-wps-message-link-url]', 'https://example.test/second');
    click('[data-button-flow-enable]');
    find('[data-panel-form]').requestSubmit();
  `);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  const saved = await evaluate("return sample.tables[0].fields.at(-1).buttonSettings.action.branches.map(path=>path.steps[0])");
  assert.deepEqual(saved.map(step => [step.title, step.content, step.links?.[0]?.url]), [
    ['标题 0','正文 0',undefined], ['标题 1','正文 1','https://example.test/first'], ['标题 2','正文 2','https://example.test/second'],
  ]);
});

test('WPS personal card interaction setup keeps each action and caption after reopening', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width:375, height:850, deviceScaleFactor:1, mobile:false });
  await evaluate(`
    sample.tables[0].fields.push({id:'download',title:'下载地址',type:'url'}, {id:'message',title:'发送互动卡片',type:'button'});
    sample.tables.push({id:'log',title:'活动记录',fields:[{id:'task',title:'任务',type:'text'}],records:[],views:[{id:'grid',title:'表格',type:'grid'}]});
    window.recipientId='wps:'+'a'.repeat(64);
    window.readerId='wps:'+'b'.repeat(64);
    window.messaging={load:async()=>({available:true,groups:[],interactive:true,
      members:[{id:recipientId,name:'编辑者'},{id:readerId,name:'只读成员'}],interactiveMembers:[{id:recipientId,name:'编辑者'}]})};
    await reopen(true,{wpsButtonMessages:messaging});
    window.openMessage=()=>click('thead [data-action=field-edit][data-field-id=message]');
    window.changeMessage=(selector,value)=>{const item=find(selector);item.value=value;item.dispatchEvent(new Event('change',{bubbles:true}));};
    openMessage();
  `);
  await waitFor("find('[data-button-flow-choice]')");
  await evaluate(`chooseButtonAction('sendWpsMessage');`);
  await waitFor("find('[data-wps-message-navigation] option[value=interactions]:not(:disabled)')");
  await evaluate(`
    changeMessage('[data-wps-message-target]','chat');
    if(!find('[data-wps-message-navigation] option[value=interactions]').disabled) throw Error('群聊错误显示互动操作');
    changeMessage('[data-wps-message-target]','user');changeMessage('[data-wps-message-person-kind]','member');
    changeMessage('[data-wps-message-navigation]','interactions');
    if(Array.from(find('[data-wps-message-member]').options).some(option=>option.value===readerId)) throw Error('只读接收者仍可选择');
    changeMessage('[data-wps-message-member]',recipientId);
    set('[data-wps-message-title]','工单处理');set('[data-wps-message-content]','请处理当前工单');
    window.interaction=i=>document.querySelectorAll('[data-wps-message-interactions] > fieldset')[i];
    window.configureInteraction=(index,label,after)=>{const row=interaction(index);row.querySelector('[data-wps-interaction-label]').value=label;row.querySelector('[data-wps-interaction-after-label]').value=after;};
    configureInteraction(0,'填写完成','已完成');
    changeMessage('[data-wps-interaction-action]','updateRecord');
    if (find('[data-wps-interaction-action-settings] [name=buttonFieldId] option[value=download]')) throw Error('互动按钮错误显示超链接字段');
    changeMessage('[data-wps-interaction-action-settings] [name=buttonFieldId]','status');
    set('[data-wps-interaction-action-settings] [name=buttonTargetValue]','完成');
    click('[data-wps-message-interaction-add]');
    configureInteraction(1,'添加日志','已添加');
    const row=interaction(1);
    const target=row.querySelector('[name=buttonTargetTable]');target.value='log';target.dispatchEvent(new Event('change',{bubbles:true}));
    row.querySelector('[data-button-add-update]').click();
    const field=row.querySelector('[name=buttonFieldId]');field.value='task';field.dispatchEvent(new Event('change',{bubbles:true}));
    row.querySelector('[data-button-assignment-source]').click();
    click('[data-button-source-step="1"]');click('[data-button-source-field=title]');
  `);
  const expected = [
    {label:'填写完成',afterLabel:'已完成',action:{type:'updateRecord',updates:[{fieldId:'status',value:'完成'}]}},
    {label:'添加日志',afterLabel:'已添加',action:{type:'addRecord',tableId:'log',updates:[{fieldId:'task',sourceFieldId:'title'}]}},
  ];
  await evaluate(`click('[data-button-flow-enable]');find('[data-panel-form]').requestSubmit();`);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'),true);
  assert.deepEqual(await evaluate("return persisted[0].tables[0].fields.at(-1).buttonSettings.action.interactions"),expected);
  await evaluate('await reopen(true,{wpsButtonMessages:messaging});openMessage();');
  await waitFor("find('[data-button-flow-open]')");
  await evaluate("click('[data-button-flow-open]')");
  await waitFor("find('[data-wps-message-member]')?.selectedOptions[0].textContent==='编辑者'");
  assert.deepEqual(await evaluate(`
    return [...document.querySelectorAll('[data-wps-message-interactions] > fieldset')].map(row=>[
      row.querySelector('[data-wps-interaction-label]').value,
      row.querySelector('[data-wps-interaction-after-label]').value,
      row.querySelector('[data-wps-interaction-action]').value,
    ]);
  `),expected.map(row=>[row.label,row.afterLabel,row.action.type]));
});

test('the button icon picker has the WPS choices and preserves selection through save, cancel and removal', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 850, deviceScaleFactor: 1, mobile: false });
  await evaluate(`click('[data-action=field-add]')`);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`click('[data-field-type-toggle]'); click('[data-choose-type=button]');`);
  assert.deepEqual(await evaluate(`return [find('[name=buttonLabel]').value, find('[name=buttonSuccessMessage]').placeholder,
    find('[data-button-color-choice]:checked').value, find('[data-button-icon-preview]').textContent];`), ['点击按钮','无','teal','无']);
  await evaluate(`set('[name=title]', '登记操作'); set('[name=buttonLabel]', '登记');`);
  assert.equal(await evaluate("return !!find('[data-button-icon-toggle]')"), true);
  await evaluate(`click('[data-button-icon-toggle]')`);
  await waitFor("find('[data-button-icon-menu]:not([hidden])')");
  assert.equal(await evaluate("return document.querySelectorAll('[data-button-icon-choice]').length"), 19);
  assert.equal(await evaluate(`const bounds = find('[data-button-icon-menu]').getBoundingClientRect(); return bounds.width > 0 && bounds.left >= 0 && bounds.right <= innerWidth;`), true);
  if (process.env.WENSHU_BUTTON_ICON_SCREENSHOT) {
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(process.env.WENSHU_BUTTON_ICON_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  assert.equal(await evaluate(`return find('[data-button-icon-menu]').hidden && document.activeElement === find('[data-button-icon-toggle]');`), true);
  await evaluate(`click('[data-button-icon-toggle]')`);
  await evaluate(`click('[data-button-icon-choice=calendarCheck]'); click('[data-button-color-choice=purple]'); find('[data-panel-form]').requestSubmit();`);
  await waitFor("find('[data-smart-button][data-button-color=purple] svg')");
  assert.equal(await evaluate(`return await editor.save()`), true);
  const readIcon = "sample.tables[0].fields.find(field => field.type === 'button').buttonSettings.icon";
  assert.equal(await evaluate(`return ${readIcon}`), 'calendarCheck');
  const open = `window.openButtonSettings = () => {
    const field = sample.tables[0].fields.find(item => item.type === 'button');
    click('thead [data-action=field-edit][data-field-id='+field.id+']');
  };`;
  await evaluate(`await reopen(true); ${open} openButtonSettings();`);
  await waitFor("find('[data-button-icon-toggle]')");
  await evaluate(`click('[data-button-icon-toggle]')`);
  assert.equal(await evaluate(`return find('[data-button-icon-choice=calendarCheck]').getAttribute('aria-pressed')`), 'true');
  await evaluate(`click('[data-button-icon-choice=""]'); click('[data-panel-form] [data-action=panel-cancel]');`);
  assert.equal(await evaluate(`return !!find('[data-smart-button] svg')`), true, 'Cancel discards a replacement icon');
  await evaluate(`openButtonSettings()`);
  await waitFor("find('[data-button-icon-toggle]')");
  await evaluate(`click('[data-button-icon-toggle]'); click('[data-button-icon-choice=""]'); find('[data-panel-form]').requestSubmit();`);
  await waitFor("find('[data-smart-button]') && !find('[data-smart-button] svg')");
  assert.equal(await evaluate(`return await editor.save()`), true);
  assert.equal(await evaluate(`return ${readIcon}`), undefined);
});

test('button color swatches follow WPS order and preserve stored colors through keyboard, cancel and save', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 850, deviceScaleFactor: 1, mobile: false });
  await evaluate(`
    sample.tables[0].fields.push({ id: 'button', title: '执行操作', type: 'button',
      buttonSettings: { label: '登记', color: 'red', successMessage: '', action: null } });
    await reopen();
    window.openButton = () => click('thead [data-action=field-edit][data-field-id=button]');
    openButton();
  `);
  await waitFor('find("[data-button-settings]:not([hidden])")');
  assert.deepEqual(await evaluate('return Array.from(document.querySelectorAll("[data-button-color-choice]"), radio => radio.value)'),
    ['yellow', 'red', 'green', 'teal', 'blue', 'purple', 'magenta', 'slate']);
  assert.equal(await evaluate('return find("[data-button-color-choice]:checked").value'), 'red');
  assert.equal(await evaluate(`const items = [...document.querySelectorAll('[data-button-color-choice]')].map(input => input.parentElement.getBoundingClientRect());
    return items.every(rect => rect.top === items[0].top && rect.left >= 0 && rect.right <= innerWidth && rect.height >= 26);`), true);
  assert.ok(await evaluate(`
    const light = value => value.match(/[0-9]+/g).map(Number).map(channel => channel / 255)
      .map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
      .reduce((total, channel, index) => total + channel * [.2126, .7152, .0722][index], 0);
    return [...document.querySelectorAll('.sd-button-color-options label')].every(label => {
      const { color, backgroundColor } = getComputedStyle(label);
      const a = light(color), b = light(backgroundColor);
      return (Math.max(a,b) + .05) / (Math.min(a,b) + .05) >= 4.5;
    });`), 'each selection mark uses a contrasting foreground');
  await evaluate(`find('[data-button-color-choice=red]').focus()`);
  const key = { key:'ArrowRight', code:'ArrowRight', windowsVirtualKeyCode:39 };
  await send('Input.dispatchKeyEvent', { type:'keyDown', ...key });
  await send('Input.dispatchKeyEvent', { type:'keyUp', ...key });
  assert.equal(await evaluate('return document.activeElement.value'), 'green');
  assert.equal(await evaluate('return find("[data-button-color-choice]:checked").value'), 'green');
  assert.equal(await evaluate('return editor.isDirty()'), true, 'native radio input stages the field draft');
  await evaluate(`click('[data-panel-form] [data-action=panel-cancel]'); openButton();`);
  await waitFor('find("[data-button-settings]:not([hidden])")');
  assert.equal(await evaluate('return find("[data-button-color-choice]:checked").value'), 'red');
  await evaluate(`click('[data-button-color-choice=yellow]')`);
  if (process.env.WENSHU_BUTTON_COLOR_SCREENSHOT) {
    const shot = await send('Page.captureScreenshot', { format:'png' });
    await writeFile(process.env.WENSHU_BUTTON_COLOR_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await evaluate(`find('[data-panel-form]').requestSubmit()`);
  await waitFor('find("[data-smart-button][data-button-color=yellow]")');
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`await reopen(); openButton();`);
  await waitFor('find("[data-button-settings]:not([hidden])")');
  assert.equal(await evaluate('return find("[data-button-color-choice]:checked").value'), 'yellow');
});

test('button action editor stages a separate add-record flow and discards unconfirmed changes', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 850, deviceScaleFactor: 1, mobile: false });
  await evaluate(`
    sample.tables.push({ id:'destination', title:'归档表', fields:[{ id:'name', title:'归档任务', type:'text', required:true }, { id:'logged', title:'归档日期', type:'date' }, { id:'download', title:'下载地址', type:'url' }],
      records:[], views:[{ id:'dest_grid', title:'表格', type:'grid', options:{} }] });
    await reopen();
    click('[data-action=field-add]');
  `);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`click('[data-field-type-toggle]'); click('[data-choose-type=button]'); set('[name=title]', '归档按钮');`);
  await evaluate(`click('[data-button-flow-choice]'); window.dispatchEvent(new Event('resize'));`);
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[role=menu][aria-label=执行操作] button')].map(option => option.textContent)`), ['打开表单', '打开链接', '自动化任务']);
  assert.equal(await evaluate(`return document.activeElement.dataset.menuChoice`), 'openForm');
  const end = { key:'End', code:'End', windowsVirtualKeyCode:35 };
  await send('Input.dispatchKeyEvent', { type:'keyDown', ...end });
  await send('Input.dispatchKeyEvent', { type:'keyUp', ...end });
  const enter = { key:'Enter', code:'Enter', windowsVirtualKeyCode:13 };
  await send('Input.dispatchKeyEvent', { type:'keyDown', text:'\r', ...enter });
  await send('Input.dispatchKeyEvent', { type:'keyUp', ...enter });
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[role=menu][aria-label=自动化任务] button')].map(option => option.dataset.menuChoice)`), ['back', 'addRecord', 'updateRecord', 'printRecord', 'more']);
  assert.equal(await evaluate(`return find('[role=menu][aria-label=自动化任务] [data-menu-choice=printRecord]').textContent`), '打印记录');
  await evaluate(`click('[role=menu][aria-label=自动化任务] [data-menu-choice=more]')`);
  await waitFor("find('dialog[data-button-flow-dialog][open] [role=menu][aria-label=添加操作]')");
  assert.equal(await evaluate("return Boolean(find('[data-button-flow-step=action]'))"), false);
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[role=menu][aria-label=添加操作] button')].map(option => option.dataset.menuChoice)`),
    ['addRecord', 'updateRecord', 'findRecords', 'deleteRecord', 'printRecord', 'showGlobalPrompt', 'branch']);
  const bounds = await evaluate(`
    const menu = find('[role=menu][aria-label=添加操作]');
    const {left, right, top, bottom} = menu.getBoundingClientRect();
    return { left, right, top, bottom, width:innerWidth, height:innerHeight };
  `);
  assert.ok(bounds.left >= 0 && bounds.right <= bounds.width && bounds.top >= 0 && bounds.bottom <= bounds.height && bounds.right > bounds.left,
    JSON.stringify(bounds));
  const dismiss = { key:'Escape', code:'Escape', windowsVirtualKeyCode:27 };
  await send('Input.dispatchKeyEvent', { type:'keyDown', ...dismiss });
  await send('Input.dispatchKeyEvent', { type:'keyUp', ...dismiss });
  assert.equal(await evaluate(`return document.activeElement === find('[data-button-flow-add-step]') && !find('[role=menu][aria-label=添加操作]')`), true);
  await evaluate(`click('dialog[data-button-flow-dialog] footer [data-button-flow-cancel]')`);
  assert.equal(await evaluate(`return document.activeElement === find('[data-button-flow-choice]') && JSON.parse(find('[name=buttonFlowDraft]').value).action === null`), true);
  await evaluate(`click('[data-button-flow-choice]'); click('[role=menu][aria-label=执行操作] [data-menu-choice=automation]'); click('[role=menu][aria-label=自动化任务] [data-menu-choice=addRecord]');`);
  await waitFor("find('dialog[data-button-flow-dialog][open]')");
  assert.match(await evaluate("return find('dialog[data-button-flow-dialog]').textContent"), /点击按钮时[\s\S]*新增记录[\s\S]*配置参数/);
  assert.equal(await evaluate(`const r = find('dialog[data-button-flow-dialog]').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth;`), true);
  await evaluate(`click('[data-button-flow-step=trigger]')`);
  assert.match(await evaluate(`return find('[data-button-flow-pane=trigger]:not([hidden])').textContent;`), /项目任务[\s\S]*归档按钮/);
  await evaluate(`
    click('[data-button-flow-step=action]');
    set('[name=buttonTargetTable]', 'destination');
    click('[data-button-add-update]'); set('[name=buttonFieldId]', 'name');
    click('[data-button-assignment-source]'); click('[data-button-source-step="1"]'); click('[data-button-source-field=title]');
    click('[data-button-add-update]');
    set('[data-button-update]:nth-child(2) [name=buttonFieldId]', 'logged');
    click('[data-button-update]:nth-child(2) [data-button-assignment-source]'); click('[data-button-source-now]');
  `);
  assert.equal(await evaluate("return Boolean(find('[name=buttonFieldId] option[value=download]'))"), false);
  if (process.env.WENSHU_BUTTON_FLOW_SCREENSHOT) {
    const shot = await send('Page.captureScreenshot', { format:'png' });
    await writeFile(process.env.WENSHU_BUTTON_FLOW_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  if (process.env.WENSHU_BUTTON_FLOW_DESKTOP_SCREENSHOT) {
    await send('Emulation.setDeviceMetricsOverride', { width:1440, height:920, deviceScaleFactor:1, mobile:false });
    const shot = await send('Page.captureScreenshot', { format:'png' });
    await writeFile(process.env.WENSHU_BUTTON_FLOW_DESKTOP_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await evaluate(`click('[data-button-flow-save]')`);
  await waitFor("find('[data-button-flow-open]') && !find('dialog[data-button-flow-dialog]')");
  assert.match(await evaluate("return find('[data-button-flow-open]').textContent"), /未启用/);
  await evaluate(`click('[data-button-flow-open]'); find('[data-button-flow-form]').requestSubmit();`);
  await waitFor("!find('dialog[data-button-flow-dialog]')");
  assert.match(await evaluate("return find('[data-button-flow-open]').textContent"), /未启用/, 'implicit submission cannot enable the flow');
  if (process.env.WENSHU_BUTTON_FLOW_CARD_SCREENSHOT) {
    const shot = await send('Page.captureScreenshot', { format:'png' });
    await writeFile(process.env.WENSHU_BUTTON_FLOW_CARD_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  assert.equal(await evaluate('return editor.getDocument().tables[0].fields.some(field => field.type === "button")'), false);
  await evaluate(`click('[data-button-flow-open]'); click('[data-button-remove-source]'); set('[name=buttonTargetValue]', '应取消');`);
  await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 });
  await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 });
  await waitFor("find('[data-panel-form]') && !find('dialog[data-button-flow-dialog]')");
  assert.equal(await evaluate("return document.activeElement === find('[data-button-flow-open]')"), true);
  await evaluate(`click('[data-button-flow-open]')`);
  assert.equal(await evaluate("return find('[data-button-assignment-token]').dataset.sourceField"), 'title');
  await evaluate(`click('[data-button-remove-source]'); set('[name=buttonTargetValue]', '应放弃'); editor.setEditable(false);`);
  await waitFor("find('[data-panel-form]') && !find('dialog[data-button-flow-dialog]')");
  await evaluate(`editor.setEditable(true); click('[data-button-flow-open]');`);
  assert.equal(await evaluate("return find('[data-button-assignment-token]').dataset.sourceField"), 'title');
  assert.equal(await evaluate(`return find('[data-button-update]:nth-child(2) [data-button-assignment-token]').hasAttribute('data-current-time')`), true);
  await evaluate(`click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit();`);
  await waitFor("!find('[data-panel-form]')");
  assert.deepEqual(await evaluate(`return editor.getDocument().tables[0].fields.find(field => field.type === 'button').buttonSettings.action;`),
    { type:'addRecord', tableId:'destination', updates:[{ fieldId:'name', sourceFieldId:'title' }, { fieldId:'logged', currentTime:true }] });
  assert.equal(await evaluate('return persisted.length'), 0);
  assert.equal(await evaluate(`return await editor.save()`), true);
  assert.equal(await evaluate('return persisted[0].tables[0].fields.find(field => field.type === "button").buttonSettings.enabled'), undefined);
});

test('button flow saves a fixed number and position, then adds ten rows in one undoable change', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    sample.tables[0].fields.push({ id:'batch', title:'批量新增', type:'button',
      buttonSettings:{ label:'批量新增', color:'teal', successMessage:'', action:null } });
    await reopen();
    window.openBatch = () => click('thead [data-action=field-edit][data-field-id=batch]');
    openBatch();
  `);
  await waitFor(`find('[data-button-flow-choice]')`);
  await evaluate(`chooseButtonAction('addRecord');`);
  await waitFor(`find('[name=buttonAddCount]')`);
  assert.deepEqual(await evaluate(`return [find('[name=buttonAddCount]').value, find('[name=buttonAddPosition]').value]`), ['1', 'last']);
  await evaluate(`set('[name=buttonAddCount]', '0'); click('[data-button-flow-enable]');`);
  assert.equal(await evaluate(`const input = find('[name=buttonAddCount]');
    return input.validity.rangeUnderflow && find('[data-button-flow-pane=action]:not([hidden]) [data-button-flow-error]').textContent === input.validationMessage;`), true);
  await evaluate(`set('[name=buttonAddCount]', '10'); set('[name=buttonAddPosition]', 'first');
    click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit();`);
  await waitFor(`!find('[data-panel-form]')`);
  assert.equal(await evaluate(`return await editor.save()`), true);
  await evaluate(`await reopen(); openBatch();`);
  await waitFor(`find('[data-button-flow-open]:not([hidden])')`);
  await evaluate(`click('[data-button-flow-open]');`);
  assert.deepEqual(await evaluate(`return [find('[name=buttonAddCount]').value, find('[name=buttonAddPosition]').value]`), ['10', 'first']);
  await evaluate(`
    click('[data-button-flow-insert-after=trigger]'); click('[data-menu-choice=findRecords]');
    click('[data-button-find-fields-open]'); click('[data-button-find-field=title]');
    click('[data-step-type=addRecord]'); click('[data-button-add-update]'); set('[name=buttonFieldId]', 'title');
    click('[data-button-assignment-source]'); click('[data-button-source-step="2"]'); click('[data-button-source-field=title]');
  `);
  assert.equal(await evaluate(`return find('[name=buttonAddCount]').disabled && !find('[name=buttonAddCount]').getClientRects().length && !find('[data-button-add-count-derived]').hidden`), true);
  await evaluate(`click('[data-button-remove-source]');`);
  assert.deepEqual(await evaluate(`return [find('[name=buttonAddCount]').disabled, find('[name=buttonAddCount]').value, find('[data-button-add-count-derived]').hidden]`), [false, '10', true]);
  await evaluate(`click('footer [data-button-flow-cancel]'); click('[data-action=panel-cancel]');
    click('[data-record-row=a] [data-smart-button][data-button-field-id=batch]');`);
  await waitFor(`sample.tables[0].records.length === 12`);
  assert.deepEqual(await evaluate(`return sample.tables[0].records.slice(10).map(row => row.id)`), ['a', 'b']);
  assert.equal(await evaluate(`return sample.tables[0].records.slice(0, 10).every(row => row.values.title === null)`), true);
  await evaluate(`click('.sd-top-actions [data-action=undo]');`);
  await waitFor(`editor.getDocument().tables[0].records.length === 2`);
});

test('button flow edits conjunctive trigger conditions and executes reordered steps after the field is saved', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width:1440, height:920, deviceScaleFactor:1, mobile:false });
  await evaluate(`
    sample.tables.push({ id:'destination', title:'归档', fields:[{id:'task',title:'任务',type:'text',required:true}],
      records:[],views:[{id:'dest_grid',title:'表格',type:'grid',options:{}}] });
    await reopen();
    click('[data-action=field-add]');
  `);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`
    click('[data-field-type-toggle]'); click('[data-choose-type=button]'); set('[name=title]', '归档流程');
    chooseButtonAction('updateRecord'); click('[data-button-flow-step=trigger]');
  `);
  assert.match(await evaluate(`return find('[data-button-flow-dialog] [data-automation-conditions-open]')?.textContent ?? '';`), /添加同时满足的条件/);
  await evaluate(`
    window.flowAssign = (field, value) => {
      const selected = '[data-button-flow-pane=action]:not([hidden]) ';
      set(selected+'[name=buttonFieldId]', field); set(selected+'[name=buttonTargetValue]', value);
    };
    window.addFlowStep = type => { click('[data-button-flow-add-step]'); click('[data-menu-choice='+type+']'); };
    window.condition = selector => '[data-button-flow-dialog] '+selector;
    click(condition('[data-automation-conditions-open]'));
  `);
  assert.deepEqual(await evaluate(`return [
    find(condition('[data-automation-conditions]')).hidden,
    document.querySelectorAll(condition('[data-automation-condition]')).length,
  ];`), [false, 0]);
  await evaluate(`click(condition('[data-automation-condition-add]'));`);
  assert.deepEqual(await evaluate(`return [
    find(condition('[data-automation-condition-field]')).value,
    find(condition('[data-automation-condition-operator]')).selectedOptions[0].textContent,
  ];`), ['title', '指定值']);
  await evaluate(`
    set(condition('[data-automation-condition-field]'), 'status');
    click(condition('[data-smart-condition-choices] > summary'));
    click(condition('[data-smart-condition-choice][value=完成]'));
    click(condition('[data-smart-condition-choices] > summary'));
    click(condition('[data-automation-condition-add]'));
    const second = condition('[data-automation-condition]:nth-child(2) ');
    set(second+'[data-automation-condition-field]', 'amount');
    set(second+'[data-automation-condition-operator]', 'gt'); set(second+'[data-automation-condition-value]', '3');
    click('[data-button-flow-step=action]'); flowAssign('amount','11');
    addFlowStep('updateRecord'); flowAssign('amount','19');
  `);
  const pointer = await evaluate(`
    const handle = find('[data-button-flow-step-row]:has([aria-pressed=true]) [data-field-drag]').getBoundingClientRect();
    const target = find('[data-button-flow-step-row]').getBoundingClientRect();
    return { from:{ x:handle.x+handle.width/2, y:handle.y+handle.height/2 }, to:{ x:target.x+target.width/2, y:target.y+target.height/4 } };
  `);
  await send('Input.dispatchMouseEvent', { type:'mousePressed', ...pointer.from, button:'left', buttons:1, clickCount:1 });
  await send('Input.dispatchMouseEvent', { type:'mouseMoved', ...pointer.to, button:'left', buttons:1 });
  await waitFor("find('[data-button-flow-step-row][data-field-drop=before]')");
  await send('Input.dispatchMouseEvent', { type:'mouseReleased', ...pointer.to, button:'left', buttons:0, clickCount:1 });
  assert.equal(await evaluate("return find('[data-button-flow-step-row] [data-button-flow-step]').getAttribute('aria-pressed')"), 'true');
  await evaluate(`
    const selected = '[data-button-flow-step-row]:has([aria-pressed=true]) ';
    click(selected+'[data-button-flow-step-menu]'); click('[data-menu-choice=down]');
    click(selected+'[data-button-flow-step-menu]'); click('[data-menu-choice=up]');
    addFlowStep('addRecord');
    set('[data-button-flow-pane=action]:not([hidden]) [name=buttonTargetTable]', 'destination'); click('[data-button-flow-pane=action]:not([hidden]) [data-button-add-update]');
    set('[data-button-flow-pane=action]:not([hidden]) [name=buttonFieldId]', 'task');
    click('[data-button-flow-pane=action]:not([hidden]) [data-button-assignment-source]');
    click('[data-button-source-step="1"]'); click('[data-button-source-field=title]');
  `);
  await evaluate(`
    addFlowStep('updateRecord');
    click('[data-button-flow-step-row]:has([aria-pressed=true]) [data-button-flow-step-menu]'); click('[data-menu-choice=delete]');
  `);
  if (process.env.WENSHU_BUTTON_FLOW_SEQUENCE_SCREENSHOT || process.env.WENSHU_BUTTON_FLOW_SEQUENCE_NARROW_SCREENSHOT) {
    await evaluate(`click('[data-button-flow-step=trigger]')`);
    for (const [filename, width] of [[process.env.WENSHU_BUTTON_FLOW_SEQUENCE_SCREENSHOT, 1440], [process.env.WENSHU_BUTTON_FLOW_SEQUENCE_NARROW_SCREENSHOT, 375]]) {
      if (!filename) continue;
      await send('Emulation.setDeviceMetricsOverride', { width, height:920, deviceScaleFactor:1, mobile:false });
      const shot = await send('Page.captureScreenshot', { format:'png' });
      await writeFile(filename, Buffer.from(shot.data, 'base64'));
    }
    await send('Emulation.setDeviceMetricsOverride', { width:1440, height:920, deviceScaleFactor:1, mobile:false });
  }
  await evaluate(`click('[data-button-flow-enable]')`);
  await waitFor("!find('dialog[data-button-flow-dialog]')");
  assert.match(await evaluate(`return find('[data-button-flow-open]').textContent;`), /3 个执行步骤/);
  assert.equal(await evaluate('return persisted.length'), 0);
  await evaluate(`click('[data-button-flow-open]'); click('[data-button-flow-step=trigger]')`);
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll(condition('[data-automation-condition-value]'))].map(input => input.value);`), ['["完成"]', '3']);
  await evaluate(`click(condition('[data-smart-condition-choices] > summary')); click(condition('[data-smart-condition-choice][value=待办]'));
    click('[data-button-flow-cancel]'); find('[data-panel-form]').requestSubmit();`);
  await waitFor("!find('[data-panel-form]')");
  assert.deepEqual(await evaluate(`return editor.getDocument().tables[0].fields.find(field => field.type === 'button').buttonSettings.conditions;`),
    [{ fieldId:'status', operator:'in', value:['完成'] }, { fieldId:'amount', operator:'gt', value:3 }]);
  assert.deepEqual(await evaluate(`return editor.getDocument().tables[0].fields.find(field => field.type === 'button').buttonSettings.action.steps;`),
    [{ type:'updateRecord', fieldId:'amount', value:19 }, { type:'updateRecord', fieldId:'amount', value:11 },
      { type:'addRecord', tableId:'destination', updates:[{ fieldId:'task', sourceFieldId:'title' }] }]);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`click('[data-record-row=a] [data-smart-button]')`);
  assert.equal(await evaluate('return editor.getDocument().tables[0].records[0].values.amount'), 2);
  assert.equal(await evaluate('return editor.getDocument().tables[1].records.length'), 0);
  assert.match(await evaluate("return find('[data-smart-status]').textContent"), /当前记录未符合点击按钮的条件/);
  await evaluate(`click('[data-record-row=b] [data-smart-button]')`);
  await waitFor('persisted.length === 2');
  assert.equal(await evaluate('return persisted[1].tables[0].records[1].values.amount'), 11);
  assert.equal(await evaluate('return persisted[1].tables[1].records[0].values.task'), '第二条');
});

test('button trigger specified text values are staged, saved and matched exactly', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width:375, height:600, deviceScaleFactor:1, mobile:false });
  const longValue = `${'长文本内容'.repeat(65)}完整尾部`;
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push({ id:'trigger_text', title:'文本条件', type:'text' },
      { id:'trigger_long', title:'长文本条件', type:'longText' },
      { id:'process', title:'处理', type:'button', buttonSettings:{
        label:'处理', color:'green', successMessage:'', action:{ type:'updateRecord', fieldId:'amount', value:19 },
      } });
    table.records[0].values.trigger_text = table.records[1].values.trigger_text = '甲,乙';
    for (const [id, value, status = '待办'] of ${JSON.stringify([
      ['blank', null], ['empty', ''], ['literal', '空白'], ['spaced', ' 保留  空格 '],
      ['less_space', '保留 空格'], ['long', longValue], ['extra', '甲,乙追加'],
      ['filtered', '当前视图外的值', '完成'], ['prefix', '甲'],
    ])}) table.records.push({ id, values:{ title:id, status, amount:0, trigger_text:value } });
    table.views[0].options.filters = [{ fieldId:'status', operator:'eq', value:'待办' }];
    await reopen();
    window.editProcess = () => click('thead [data-action=field-edit][data-field-id=process]');
    window.openTrigger = () => { click('[data-button-flow-open]'); click('[data-button-flow-step=trigger]'); };
    window.trigger = selector => '[data-button-flow-pane=trigger] '+selector;
    window.operator = () => find(trigger('[data-automation-condition-operator]'));
    window.setTriggerField = id => set(trigger('[data-automation-condition-field]'), id);
    window.operand = () => find(trigger('[data-automation-condition-value]'));
    window.openValues = () => click(trigger('[data-button-text-values-open]'));
    window.valuesDialog = () => find('[data-button-text-values-dialog]');
    window.searchValues = query => set('[data-button-text-values-search]', query);
    window.candidates = () => [...valuesDialog().querySelectorAll('[data-button-text-value]')]
      .filter(input => input.getClientRects().length);
    window.candidateLabel = input => input.closest('label').textContent.trim();
    window.hitProcess = id => click('[data-record-row='+id+'] [data-smart-button][data-button-field-id=process]');
    editProcess();
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`openTrigger(); click(trigger('[data-automation-conditions-open]')); click(trigger('[data-automation-condition-add]')); setTriggerField('trigger_long');`);
  assert.deepEqual(await evaluate(`return [operator().value, operator().selectedOptions[0].text]`), ['in', '指定值']);
  await evaluate(`setTriggerField('trigger_text');`);
  assert.equal(await evaluate(`return operator().value`), 'in');
  await evaluate(`set(trigger('[data-automation-condition-operator]'), 'eq');`);
  assert.deepEqual(await evaluate(`return [operand().type, !!find(trigger('[data-button-text-values-open]'))]`), ['text', false]);
  await evaluate(`set(trigger('[data-automation-condition-operator]'), 'in'); openValues();`);
  assert.equal(await evaluate(`return find('[data-button-text-values-confirm]').disabled`), true);
  assert.equal(await evaluate(`return candidates().length`), 9);
  assert.equal(await evaluate(`
    const bounds = valuesDialog().getBoundingClientRect(), list = find('[data-button-text-values-list]');
    return bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight
      && list.scrollHeight > list.clientHeight;
  `), true);
  assert.equal(await evaluate(`return !find('[data-record-row=filtered]') && candidates().some(input => candidateLabel(input) === '当前视图外的值')`), true);
  assert.equal(await evaluate(`return candidates().filter(input => candidateLabel(input) === '甲,乙').length`), 1);
  assert.equal(await evaluate(`return candidates().filter(input => input.matches('[data-button-text-blank]')).length`), 1);
  await evaluate(`searchValues('完整尾部');`);
  assert.deepEqual(await evaluate(`
    return [!!find('[data-button-text-values-expand]'), candidateLabel(candidates()[0]).includes('完整尾部')];
  `), [true, false]);
  await evaluate(`click('[data-button-text-values-expand]');`);
  assert.equal(await evaluate(`return candidateLabel(candidates()[0])`), longValue);
  await evaluate(`click('[data-button-text-values-expand]');`);
  assert.equal(await evaluate(`return candidateLabel(candidates()[0]).includes('完整尾部')`), false);
  await evaluate(`searchValues('');`);
  assert.equal(await evaluate(`return candidateLabel(candidates().find(input => input.matches('[data-button-text-blank]'))) !== '空白'`), true);

  await evaluate(`searchValues('甲,乙'); candidates().find(input => candidateLabel(input) === '甲,乙').click();`);
  await evaluate(`searchValues('保留  空格'); click('[data-button-text-values-all]');`);
  assert.deepEqual(await evaluate(`return candidates().map(input => [candidateLabel(input), input.checked])`), [['保留  空格', true]]);
  await evaluate(`searchValues('不存在的候选值');`);
  assert.deepEqual(await evaluate(`return [candidates().length, find('[data-button-text-values-confirm]').disabled]`), [0, true]);
  await evaluate(`searchValues('');`);
  assert.equal(await evaluate(`return candidates().filter(input => input.checked).length`), 0);
  await evaluate(`click('[data-button-text-values-cancel]');`);
  await waitFor('!valuesDialog()');
  assert.deepEqual(await evaluate(`return [document.activeElement.matches('[data-button-text-values-open]'), JSON.parse(operand().value)]`), [true, []]);

  await evaluate(`openValues();`);
  assert.equal(await evaluate(`return candidates().filter(input => input.checked).length`), 0);
  await evaluate(`
    candidates().find(input => candidateLabel(input) === '甲,乙').click();
    searchValues('保留  空格'); click('[data-button-text-values-all]');
    click('[data-button-text-values-confirm]');
  `);
  await waitFor('!valuesDialog()');
  assert.deepEqual(await evaluate(`return JSON.parse(operand().value)`), [' 保留  空格 ']);

  await evaluate(`openValues(); searchValues('甲,乙'); click('[data-button-text-values-append]');
    candidates().find(input => candidateLabel(input) === '甲,乙').click();
    searchValues('甲,乙追'); searchValues('甲,乙');
  `);
  assert.deepEqual(await evaluate(`return [find('[data-button-text-values-append]').checked,
    candidates().some(input => input.checked), find('[data-button-text-values-confirm]').disabled]`), [true, false, false]);
  await evaluate(`candidates().find(input => candidateLabel(input) === '甲,乙').click(); click('[data-button-text-values-confirm]');`);
  await waitFor('!valuesDialog()');
  assert.deepEqual(await evaluate(`return JSON.parse(operand().value)`), [' 保留  空格 ', '甲,乙']);

  await evaluate(`openValues(); searchValues('甲,乙'); click('[data-button-text-values-append]');
    candidates().find(input => candidateLabel(input) === '甲,乙').click(); click('[data-button-text-values-confirm]');`);
  await waitFor('!valuesDialog()');
  assert.deepEqual(await evaluate(`return JSON.parse(operand().value)`), [' 保留  空格 ']);

  await evaluate(`openValues(); searchValues('甲,乙追'); click('[data-button-text-values-append]');
    click('[data-button-text-values-only]');`);
  await waitFor(`!valuesDialog() && find('[data-button-flow-dialog]')?.open`);
  assert.deepEqual(await evaluate(`return [JSON.parse(operand().value), persisted.length]`), [['甲,乙追加'], 0]);
  await evaluate(`openValues(); searchValues('保留  空格'); click('[data-button-text-values-only]');`);
  await waitFor('!valuesDialog()');
  assert.deepEqual(await evaluate(`return JSON.parse(operand().value)`), [' 保留  空格 ']);

  await evaluate(`openValues();
    candidates().find(input => candidateLabel(input) === '甲,乙').click();
    candidates().find(input => input.matches('[data-button-text-blank]')).click();
    candidates().find(input => !input.matches('[data-button-text-blank]') && candidateLabel(input) === '空白').click();
    searchValues('完整尾部'); click('[data-button-text-values-append]'); candidates()[0].click();
    click('[data-button-text-values-confirm]');
  `);
  await waitFor('!valuesDialog()');
  const selected = ['', '甲,乙', '空白', ' 保留  空格 ', longValue].sort();
  assert.deepEqual(await evaluate(`return JSON.parse(operand().value).sort()`), selected);
  await evaluate(`click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit();`);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate(`return await editor.save()`), true);
  const saved = await evaluate(`return persisted[0].tables[0].fields.find(field => field.id === 'process').buttonSettings.conditions`);
  assert.deepEqual(saved.map(({ fieldId, operator, value }) => ({ fieldId, operator, value:value.sort() })),
    [{ fieldId:'trigger_text', operator:'in', value:selected }]);

  await evaluate(`await reopen(); editProcess();`);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`openTrigger(); openValues();`);
  assert.equal(await evaluate(`return candidates().filter(input => input.checked).length`), selected.length);
  assert.deepEqual(await evaluate(`return JSON.parse(operand().value).sort()`), selected);
  await evaluate(`candidates().find(input => candidateLabel(input) === '甲,乙追加').click();`);
  const escape = { key:'Escape', code:'Escape', windowsVirtualKeyCode:27 };
  await send('Input.dispatchKeyEvent', { type:'keyDown', ...escape });
  await send('Input.dispatchKeyEvent', { type:'keyUp', ...escape });
  await waitFor(`!valuesDialog() && find('[data-button-flow-dialog]')`);
  assert.deepEqual(await evaluate(`return JSON.parse(operand().value).sort()`), selected);

  await evaluate(`openValues(); candidates().find(input => candidateLabel(input) === '甲,乙追加').click(); editor.setEditable(false);`);
  await waitFor(`!valuesDialog() && !find('[data-button-flow-dialog]')`);
  assert.deepEqual(await evaluate(`return [find('[data-record-row=a] [data-smart-button]').disabled, persisted.length]`), [true, 1]);
  await evaluate(`editor.setEditable(true); openTrigger();`);
  assert.deepEqual(await evaluate(`return JSON.parse(operand().value).sort()`), selected);
  await evaluate(`click('[data-button-flow-cancel]'); click('[data-action=panel-cancel]');`);
  for (const id of ['less_space', 'extra', 'prefix']) {
    await evaluate(`hitProcess('${id}')`);
    assert.match(await evaluate(`return find('[data-smart-status]').textContent`), /未符合/);
  }
  for (const id of ['a', 'blank', 'empty', 'literal', 'spaced', 'long']) {
    await evaluate(`hitProcess('${id}')`);
    await waitFor(`sample.tables[0].records.find(record => record.id === '${id}').values.amount === 19`);
  }
  assert.deepEqual(await evaluate(`return sample.tables[0].records.filter(record => record.values.amount === 19).map(record => record.id)`),
    ['a', 'blank', 'empty', 'literal', 'spaced', 'long']);
});

test('button trigger match mode persists and resets when fewer than two conditions remain', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width:375, height:850, deviceScaleFactor:1, mobile:false });
  await evaluate(`
    sample.tables[0].fields.push({ id:'complete', title:'处理', type:'button', buttonSettings:{
      label:'处理记录', color:'green', successMessage:'', action:{ type:'updateRecord', fieldId:'amount', value:19 },
      conditions:[{ fieldId:'status', operator:'in', value:['待办'] }, { fieldId:'amount', operator:'gt', value:10 }],
    } });
    await reopen();
    window.openCompleteButton = () => click('thead [data-action=field-edit][data-field-id=complete]');
    window.openTrigger = () => { click('[data-button-flow-open]'); click('[data-button-flow-step=trigger]'); };
    openCompleteButton();
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate("openTrigger()");
  const modeSelector = '[data-automation-condition-mode]';
  assert.deepEqual(await evaluate(`
    const select = find('${modeSelector}');
    return select ? Array.from(select.options, option => [option.value, option.text, option.selected]) : [];
  `), [['and', '满足所有条件', true], ['or', '满足任一条件', false]]);
  assert.equal(await evaluate(`
    const bounds = find('${modeSelector}').getBoundingClientRect();
    return bounds.width > 0 && bounds.left >= 0 && bounds.right <= innerWidth;
  `), true);
  await evaluate(`set('${modeSelector}', 'or'); click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit();`);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate("return sample.tables[0].fields.find(field => field.id === 'complete').buttonSettings.conditionMode"), 'or');

  await evaluate('await reopen(); openCompleteButton()');
  await waitFor("find('[data-button-flow-open]')");
  await evaluate('openTrigger()');
  assert.equal(await evaluate(`return find('${modeSelector}').value`), 'or');
  await evaluate("click('[data-button-flow-cancel]'); click('[data-action=panel-cancel]')");
  await evaluate("click('[data-record-row=b] [data-smart-button][data-button-field-id=complete]')");
  assert.match(await evaluate("return find('[data-smart-status]').textContent"), /未符合/);
  await evaluate("click('[data-record-row=a] [data-smart-button][data-button-field-id=complete]')");
  await waitFor('persisted.length === 2');
  assert.deepEqual(await evaluate("return sample.tables[0].records.map(record => record.values.amount)"), [19, 5]);

  await evaluate('openCompleteButton()');
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`
    openTrigger(); click('[data-button-flow-pane=trigger] [data-automation-condition]:nth-child(2) [data-automation-condition-remove]');
  `);
  assert.equal(await evaluate(`return find('${modeSelector}').getClientRects().length`), 0);
  await evaluate(`click('[data-button-flow-pane=trigger] [data-automation-condition-add]')`);
  assert.deepEqual(await evaluate(`
    const mode = find('${modeSelector}');
    return [mode.getClientRects().length > 0, mode.value];
  `), [true, 'and']);
  const triggerCondition = selector => '[data-button-flow-pane=trigger] '+selector;
  await evaluate(`click('${triggerCondition('[data-automation-conditions-remove]')}');`);
  assert.equal(await evaluate(`return Boolean(find('[data-automation-condition-delete-dialog]')?.open)`), true);
  await evaluate(`click('[data-automation-condition-delete-cancel]');`);
  assert.deepEqual(await evaluate(`return [
    find('[data-automation-condition-delete-dialog]').open,
    document.querySelectorAll('${triggerCondition('[data-automation-condition]')}').length,
  ];`), [false, 2]);
  await evaluate(`click('${triggerCondition('[data-automation-conditions-remove]')}');`);
  const escape = { key:'Escape', code:'Escape', windowsVirtualKeyCode:27 };
  await send('Input.dispatchKeyEvent', { type:'keyDown', ...escape });
  await send('Input.dispatchKeyEvent', { type:'keyUp', ...escape });
  await waitFor(`!find('[data-automation-condition-delete-dialog]')?.open`);
  assert.deepEqual(await evaluate(`return [Boolean(find('[data-button-flow-dialog]')?.open),
    document.activeElement.matches('[data-automation-conditions-remove]'),
    document.querySelectorAll('${triggerCondition('[data-automation-condition]')}').length]`), [true, true, 2]);
  await evaluate(`
    click('${triggerCondition('[data-automation-condition-remove]')}');
    click('${triggerCondition('[data-automation-condition-remove]')}');
  `);
  assert.deepEqual(await evaluate(`return [
    find('${triggerCondition('[data-automation-conditions]')}').hidden,
    document.querySelectorAll('${triggerCondition('[data-automation-condition]')}').length,
  ];`), [false, 0]);
  await evaluate(`
    click('${triggerCondition('[data-automation-condition-add]')}');
    click('${triggerCondition('[data-automation-conditions-remove]')}');
    click('[data-automation-condition-delete-confirm]');
  `);
  assert.deepEqual(await evaluate(`return [
    find('${triggerCondition('[data-automation-conditions-open]')}').hidden,
    document.querySelectorAll('${triggerCondition('[data-automation-condition]')}').length,
  ];`), [false, 0]);
  await evaluate(`
    click('${triggerCondition('[data-automation-conditions-open]')}');
    click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit();
  `);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate(`
    const saved = editor.getDocument().tables[0].fields.find(field => field.id === 'complete').buttonSettings;
    return Object.hasOwn(saved, 'conditions') || Object.hasOwn(saved, 'conditionMode');
  `), false);
});

test('button trigger specified numeric values match raw values and replace legacy choices only on explicit apply', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push({ id:'quantity', title:'用量', type:'number', numberFormat:{ decimalPlaces:2, useGrouping:false } },
      { id:'process', title:'处理', type:'button', buttonSettings:{
        label:'处理', color:'green', successMessage:'', action:{ type:'updateRecord', fieldId:'amount', value:19 },
      } });
    table.records[0].values.quantity = 1.231;
    table.records[1].values.quantity = 1.234;
    for (const [id, value] of [['zero', 0], ['blank', null], ['negative', -7.5], ['duplicate', 1.231]]) {
      table.records.push({ id, values:{ title:id, amount:0, quantity:value } });
    }
    table.records.push({ id:'missing', values:{ title:'缺值', amount:0 } });
    await reopen();
    window.editNumericButton = () => click('thead [data-action=field-edit][data-field-id=process]');
    window.openNumericTrigger = () => { click('[data-button-flow-open]'); click('[data-button-flow-step=trigger]'); };
    window.numericTriggerControl = selector => '[data-button-flow-pane=trigger] '+selector;
    window.openNumericValues = () => click(numericTriggerControl('[data-button-text-values-open]'));
    window.numericCandidate = label => [...document.querySelectorAll('[data-button-text-value]')]
      .find(input => input.closest('label').textContent.trim() === label);
    window.numericOperand = () => JSON.parse(find(numericTriggerControl('[data-automation-condition-value]')).value);
    window.runNumericButton = id => click('[data-record-row='+id+'] [data-smart-button][data-button-field-id=process]');
    editNumericButton();
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`
    openNumericTrigger();
    click(numericTriggerControl('[data-automation-conditions-open]'));
    click(numericTriggerControl('[data-automation-condition-add]'));
    set(numericTriggerControl('[data-automation-condition-field]'), 'quantity');
  `);
  assert.deepEqual(await evaluate(`
    const operator = find(numericTriggerControl('[data-automation-condition-operator]'));
    return [operator.value, operator.selectedOptions[0].text];
  `), ['in', '指定值']);
  assert.equal(await evaluate(`return ['gt', 'empty', 'notEmpty'].every(value =>
    find(numericTriggerControl('[data-automation-condition-operator] option[value='+value+']')))`), true);

  await evaluate(`openNumericValues();`);
  assert.equal(await evaluate(`return document.querySelectorAll('[data-button-text-blank]').length`), 1);
  assert.equal(await evaluate(`return document.querySelectorAll('[data-button-text-value]').length`), 5);
  assert.equal(await evaluate(`return ['0', '1.231', '1.234', '-7.5'].every(value => numericCandidate(value))`), true);
  await evaluate(`
    numericCandidate('0').click();
    set('[data-button-text-values-search]', '-7.5');
    click('[data-button-text-values-append]');
    numericCandidate('-7.5').closest('label').parentElement.querySelector('[data-button-text-values-only]').click();
  `);
  await waitFor("!find('[data-button-text-values-dialog]')");
  assert.deepEqual(await evaluate(`return [numericOperand(), find('[data-button-flow-dialog]').open, persisted.length]`),
    [['-7.5'], true, 0]);
  assert.equal(await evaluate(`return editor.getDocument().tables[0].fields.find(field => field.id === 'process').buttonSettings.conditions`), undefined);

  await evaluate(`
    openNumericValues();
    numericCandidate('1.231').click();
    numericCandidate('0').click();
    click('[data-button-text-blank]');
    click('[data-button-text-values-confirm]');
  `);
  await waitFor("!find('[data-button-text-values-dialog]')");
  const expected = ['', '-7.5', '0', '1.231'];
  assert.deepEqual(await evaluate(`return numericOperand().sort()`), expected);
  await evaluate(`click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit();`);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate(`
    const [{ fieldId, operator, value }] = persisted[0].tables[0].fields.find(field => field.id === 'process').buttonSettings.conditions;
    return { fieldId, operator, value:[...value].sort() };
  `), { fieldId:'quantity', operator:'in', value:expected });

  await evaluate('await reopen(); editNumericButton()');
  await waitFor("find('[data-button-flow-open]')");
  await evaluate('openNumericTrigger(); openNumericValues();');
  assert.deepEqual(await evaluate(`return [numericCandidate('1.231').checked, numericCandidate('1.234').checked,
    numericCandidate('0').checked, find('[data-button-text-blank]').checked, numericCandidate('-7.5').checked]`),
    [true, false, true, true, true]);
  await evaluate(`click('[data-button-text-values-cancel]'); click('[data-button-flow-cancel]'); click('[data-action=panel-cancel]');`);
  await evaluate("runNumericButton('b')");
  assert.match(await evaluate("return find('[data-smart-status]').textContent"), /未符合/);
  for (const id of ['a', 'zero', 'blank', 'negative', 'duplicate', 'missing']) {
    await evaluate(`runNumericButton('${id}')`);
    await waitFor(`sample.tables[0].records.find(record => record.id === '${id}').values.amount === 19`);
  }
  assert.equal(await evaluate(`return sample.tables[0].records.find(record => record.id === 'b').values.amount`), 5);

  await evaluate(`
    sample.tables[0].fields.find(field => field.id === 'process').buttonSettings.conditions =
      [{ fieldId:'quantity', operator:'in', value:['0', '0x0'] }];
    await reopen(); editNumericButton();
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`openNumericTrigger(); click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit();`);
  await waitFor("!find('[data-panel-form]')");
  const savedNumericValues = `return editor.getDocument().tables[0].fields.find(field => field.id === 'process').buttonSettings.conditions[0].value`;
  assert.deepEqual(await evaluate(savedNumericValues), ['0', '0x0']);
  await evaluate(`editNumericButton();`);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`openNumericTrigger(); openNumericValues();
    numericCandidate('0').closest('label').parentElement.querySelector('[data-button-text-values-only]').click();`);
  await waitFor("!find('[data-button-text-values-dialog]')");
  await evaluate(`click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit();`);
  await waitFor("!find('[data-panel-form]')");
  assert.deepEqual(await evaluate(savedNumericValues), ['0']);
});

test('button trigger numeric ranges save optional inclusive bounds and apply them after reopening', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push({ id:'quantity', title:'用量', type:'number', numberFormat:{ decimalPlaces:2, useGrouping:false } },
      { id:'passed', title:'已执行', type:'checkbox' },
      { id:'process', title:'处理', type:'button', buttonSettings:{ label:'处理', color:'green', successMessage:'',
        action:{ type:'updateRecord', fieldId:'passed', value:true } } });
    table.records = [
      ['negative', -1], ['zero', 0], ['below', 1.2324], ['lower', 1.2325], ['inside', 1.233],
      ['upper', 1.2335], ['above', 1.2336], ['blank', null], ['missing'],
    ].map(([id, quantity]) => ({ id, values:{ title:id, passed:false, ...(quantity === undefined ? {} : { quantity }) } }));
    window.rangeControl = selector => '[data-button-flow-pane=trigger] '+selector;
    window.openRangeField = () => click('thead [data-action=field-edit][data-field-id=process]');
    window.openRangeTrigger = () => { click('[data-button-flow-open]'); click('[data-button-flow-step=trigger]'); };
    window.rangeOperator = () => find(rangeControl('[data-automation-condition-operator]'));
    window.addRangeRule = () => {
      click(rangeControl('[data-automation-conditions-open]'));
      click(rangeControl('[data-automation-condition-add]'));
      set(rangeControl('[data-automation-condition-field]'), 'quantity');
    };
    window.rangeInput = side => rangeControl('[data-smart-numeric-range-'+side+']');
    window.setRangeBounds = (min, max) => { set(rangeInput('min'), min ?? ''); set(rangeInput('max'), max ?? ''); };
    window.rangeSettings = document => document.tables[0].fields.find(field => field.id === 'process').buttonSettings;
    window.runRangeButton = id => click('[data-record-row='+id+'] [data-smart-button][data-button-field-id=process]');
    await reopen(); openRangeField();
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate('openRangeTrigger(); addRangeRule();');
  assert.equal(await evaluate(`return rangeOperator().querySelector('option[value=between]')?.text`), '介于');
  await evaluate(`set(rangeControl('[data-automation-condition-operator]'), 'between');`);
  for (const width of [375, 1440]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height:900, deviceScaleFactor:1, mobile:false });
    assert.equal(await evaluate(`
      const operator = rangeOperator().getBoundingClientRect();
      const panel = find(rangeControl('[data-automation-conditions]')).getBoundingClientRect();
      const [min, max] = ['min', 'max'].map(side => find(rangeInput(side)).getBoundingClientRect());
      return min.top >= operator.bottom && Math.abs(min.top - max.top) <= 1 &&
        min.width > 0 && max.width > 0 && min.right <= max.left && min.left >= panel.left && max.right <= panel.right + 1;
    `), true, `range bounds fit side by side below the operator at ${width} px`);
  }
  await evaluate(`find(rangeInput('min')).focus();`);
  await send('Input.insertText', { text:'1e309' });
  assert.deepEqual(await evaluate(`const min = find(rangeInput('min')); return [min.value, min.validity.badInput];`), ['', true]);
  await evaluate(`click('[data-button-flow-enable]');`);
  assert.match(await evaluate(`return find(rangeControl('[data-button-flow-error]')).textContent`), /下限.*有效数字/);
  assert.equal(await evaluate(`return document.activeElement === find(rangeInput('min'))`), true);
  await evaluate(`setRangeBounds('1.2325', '1.2335');`);
  assert.deepEqual(await evaluate(`return ['min', 'max'].map(side => find(rangeInput(side)).value)`), ['1.2325', '1.2335']);
  await evaluate(`click('[data-button-flow-cancel]'); click('[data-action=panel-cancel]');`);
  assert.deepEqual(await evaluate(`return [persisted.length, rangeSettings(editor.getDocument()).conditions ?? null]`), [0, null]);

  const cases = [
    { min:1.2325, max:1.2335, matched:['lower', 'inside', 'upper'] },
    { min:1.233, max:1.233, matched:['inside'] },
    { min:1.2335, max:1.2325, matched:[] },
    { min:0, max:null, matched:['zero', 'below', 'lower', 'inside', 'upper', 'above'] },
    { min:null, max:0, matched:['negative', 'zero'] },
    { min:null, max:null, matched:['negative', 'zero', 'below', 'lower', 'inside', 'upper', 'above', 'blank', 'missing'] },
  ];
  for (const { min, max, matched } of cases) {
    await evaluate(`
      for (const record of sample.tables[0].records) record.values.passed = false;
      await reopen(); openRangeField();
    `);
    await waitFor("find('[data-button-flow-open]')");
    await evaluate(`
      openRangeTrigger();
      if (!rangeOperator()) addRangeRule();
      set(rangeControl('[data-automation-condition-operator]'), 'between');
      setRangeBounds(${JSON.stringify(min)}, ${JSON.stringify(max)});
      click('[data-button-flow-enable]');
    `);
    await waitFor("!find('[data-button-flow-dialog]')");
    await evaluate("find('[data-panel-form]').requestSubmit()");
    await waitFor("!find('[data-panel-form]')");
    assert.equal(await evaluate('return await editor.save()'), true);
    assert.deepEqual(await evaluate(`return rangeSettings(persisted.at(-1)).conditions`),
      [{ fieldId:'quantity', operator:'between', value:{ min, max } }]);

    await evaluate('await reopen(); openRangeField();');
    await waitFor("find('[data-button-flow-open]')");
    await evaluate('openRangeTrigger();');
    assert.deepEqual(await evaluate(`return [rangeOperator().value, ...['min', 'max'].map(side => find(rangeInput(side)).value)]`),
      ['between', String(min ?? ''), String(max ?? '')]);
    await evaluate(`click('[data-button-flow-cancel]'); click('[data-action=panel-cancel]');`);
    const recordIds = await evaluate(`return sample.tables[0].records.map(record => record.id)`);
    for (const id of recordIds) {
      await evaluate(`runRangeButton(${JSON.stringify(id)})`);
      if (matched.includes(id)) {
        await waitFor(`sample.tables[0].records.find(record => record.id === ${JSON.stringify(id)}).values.passed`);
      } else {
        assert.match(await evaluate(`return find('[data-smart-status]').textContent`), /未符合/, id);
      }
    }
    assert.deepEqual(await evaluate(`return sample.tables[0].records.filter(record => record.values.passed).map(record => record.id)`), matched);
  }

  await evaluate(`
    for (const record of sample.tables[0].records) record.values.passed = false;
    await reopen(); openRangeField();
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`
    openRangeTrigger(); click(rangeControl('[data-automation-condition-add]'));
    const second = selector => rangeControl('[data-automation-condition]:nth-child(2) '+selector);
    set(second('[data-automation-condition-field]'), 'title');
    set(second('[data-automation-condition-operator]'), 'eq');
    set(second('[data-automation-condition-value]'), 'inside');
    set(rangeControl('[data-automation-condition-mode]'), 'or');
    click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit();
  `);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`runRangeButton('blank');`);
  assert.match(await evaluate(`return find('[data-smart-status]').textContent`), /未符合/);
  await evaluate(`runRangeButton('inside');`);
  await waitFor(`sample.tables[0].records.find(record => record.id === 'inside').values.passed`);
});

test('button branch editor saves named matching paths and runs the shared step after their actions', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await evaluate(`
    sample.tables[0].fields.push({ id:'minimum', title:'阈值', type:'number' }, { id:'matched', title:'第二路径', type:'checkbox' },
      { id:'finished', title:'汇合步骤', type:'checkbox' });
    sample.tables[0].records[0].values.minimum = 1;
    await reopen(); click('[data-action=field-add]');
  `);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`click('[data-field-type-toggle]'); click('[data-choose-type=button]'); set('[name=title]', '按条件执行');`);
  await waitFor("find('[data-button-flow-choice]')");
  await evaluate("chooseButtonAction('branch')");
  await waitFor("find('[data-button-branch-config]')");
  await evaluate(`
    window.branch = (number, selector) => '[data-button-branch-config-item]:nth-child('+number+') '+selector;
    window.stepPane = selector => '[data-button-flow-pane=action]:not([hidden]) '+selector;
    window.child = (number, type) => { click('[data-button-branch-lane]:nth-child('+number+') [data-button-branch-add-step]'); click('[data-menu-choice='+type+']'); };
    set(branch(1, '[data-button-branch-title]'), '更新状态');
    set(branch(2, '[data-button-branch-title]'), '登记数量');
    for (const number of [1,2]) {
      click(branch(number, '[data-automation-conditions-open]'));
      set(branch(number, '[data-automation-condition-field]'), 'amount');
      set(branch(number, '[data-automation-condition-operator]'), 'gt');
    }
    click(branch(1, '[data-button-scope-source]'));
    click('[data-button-source-step="1"]'); click('[data-button-source-field=minimum]');
    set(branch(2, '[data-automation-condition-value]'), '1');
    child(1,'updateRecord'); set(stepPane('[name=buttonFieldId]'),'status'); set(stepPane('[name=buttonTargetValue]'),'完成');
    child(2,'updateRecord'); set(stepPane('[name=buttonFieldId]'),'matched');
    click(stepPane('[data-button-assignment-source]'));
    if (!find('[data-button-source-step="1"]')) throw Error('应能选择按钮触发的记录');
    if (find('[data-button-source-step="3"]')) throw Error('并列分支不应显示为赋值来源');
    click(stepPane('[data-button-assignment-source]'));
    click(stepPane('[name=buttonTargetValue]'));
    click('[data-button-flow-add-step]'); click('[data-menu-choice=updateRecord]');
    set(stepPane('[name=buttonFieldId]'),'finished'); click(stepPane('[name=buttonTargetValue]'));
    click('[data-button-flow-enable]');
    find('[data-panel-form]').requestSubmit();
  `);
  await waitFor("find('[data-record-row=a] [data-smart-button]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  const saved = await evaluate("return persisted[0].tables[0].fields.find(field=>field.type==='button').buttonSettings.action");
  assert.deepEqual(saved.steps[0].branches.map(({title,conditions})=>[title,conditions]), [
    ['更新状态',[{fieldId:'amount',operator:'gt',sourceFieldId:'minimum'}]],
    ['登记数量',[{fieldId:'amount',operator:'gt',value:1}]],
  ]);
  await evaluate(`click('[data-record-row=a] [data-smart-button]')`);
  await waitFor('persisted.length === 2');
  assert.deepEqual(await evaluate('const v=persisted[1].tables[0].records[0].values; return [v.status,v.matched,v.finished];'), ['完成',true,true]);
  await evaluate(`
    const id = sample.tables[0].fields.find(field => field.type === 'button').id;
    click('[data-action=field-edit][data-field-id='+id+']');
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate("click('[data-button-flow-open]')");
  await waitFor("find('[data-button-branch-config]')");
  assert.equal(await evaluate("return find(branch(1,'[data-button-branch-title]')).value"), '更新状态');
  assert.deepEqual(await evaluate("return [...document.querySelectorAll('[data-step-number]')].map(node=>node.textContent)"), ['第2步','第3步','第4步','第5步']);
  for (const [width, screenshot] of [[1440, process.env.WENSHU_BUTTON_BRANCH_SCREENSHOT], [375, process.env.WENSHU_BUTTON_BRANCH_NARROW_SCREENSHOT]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height:900, deviceScaleFactor:1, mobile:false });
    assert.equal(await evaluate(`return ['.sd-button-flow-canvas','[data-button-flow-pane=branch]'].every(selector=>{
      const pane=find(selector);return pane.scrollWidth<=pane.clientWidth+1;
    });`),true,`branch layout fits ${width} px`);
    assert.equal(await evaluate(`const [first, second] = document.querySelectorAll('[data-button-branch-lane]');
      return first.getBoundingClientRect().top === second.getBoundingClientRect().top;`),width===1440);
    if (screenshot) {
      const result = await send('Page.captureScreenshot', { format:'png' });
      await writeFile(screenshot, Buffer.from(result.data, 'base64'));
    }
  }
});

test('button assignment chips keep their source step through searches, reordering, deletion and reopening', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width:375, height:850, deviceScaleFactor:1, mobile:false });
  await evaluate(`
    sample.tables.push({ id:'archive', title:'归档表', fields:[
      { id:'stamped', title:'归档内容', type:'text' }, { id:'other', title:'其他文本', type:'text' }, { id:'count', title:'数量', type:'number' }
    ], records:[], views:[{id:'archive_grid',title:'表格',type:'grid',options:{}}] });
    sample.tables.push({ id:'alternative', title:'另一张表', fields:[{ id:'stamped', title:'别的来源', type:'text' }], records:[],
      views:[{id:'other_grid',title:'表格',type:'grid',options:{}}] });
    await reopen(); click('[data-action=field-add]');
  `);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`
    click('[data-field-type-toggle]'); click('[data-choose-type=button]'); set('[name=title]', '发布');
    chooseButtonAction('addRecord'); set('[name=buttonTargetTable]', 'archive');
    window.action = selector => '[data-button-flow-pane=action]:not([hidden]) '+selector;
    click(action('[data-button-add-update]')); set(action('[name=buttonFieldId]'), 'stamped'); set(action('[name=buttonTargetValue]'), '归档后的文字');
    click('[data-button-flow-add-step]'); click('[data-menu-choice=updateRecord]');
    set(action('[name=buttonFieldId]'), 'title');
  `);
  assert.ok(await evaluate("return !!find(action('[data-button-assignment-source]'))"), 'the assignment field has a source picker');
  const point = await evaluate(`
    const anchor = find(action('[data-button-assignment-source]'));
    anchor.scrollIntoView({block:'nearest'});
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const bounds = anchor.getBoundingClientRect();
    return { x:bounds.x+bounds.width/2, y:bounds.y+bounds.height/2 };
  `);
  await send('Input.dispatchMouseEvent', { type:'mousePressed', ...point, button:'left', buttons:1, clickCount:1 });
  await send('Input.dispatchMouseEvent', { type:'mouseReleased', ...point, button:'left', buttons:0, clickCount:1 });
  await waitFor("find('.sd-button-assignment-popup')");
  if (process.env.WENSHU_BUTTON_SOURCE_MENU_SCREENSHOT) {
    const shot = await send('Page.captureScreenshot', { format:'png' });
    await writeFile(process.env.WENSHU_BUTTON_SOURCE_MENU_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await evaluate(`click('[data-button-source-step="2"]')`);
  assert.match(await evaluate("return find('.sd-button-assignment-popup').textContent"), /记录内容/);
  assert.ok(await evaluate(`const popup = find('.sd-button-assignment-popup').getBoundingClientRect(), frame = find('dialog[data-button-flow-dialog]').getBoundingClientRect();
    return popup.left >= frame.left && popup.right <= frame.right && popup.top >= frame.top && popup.bottom <= frame.bottom;`));
  assert.equal(await evaluate("return !!find('[data-button-source-field=count]')"), false, 'copy only compatible field types');
  if (process.env.WENSHU_BUTTON_SOURCE_FIELDS_SCREENSHOT) {
    const shot = await send('Page.captureScreenshot', { format:'png' });
    await writeFile(process.env.WENSHU_BUTTON_SOURCE_FIELDS_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await evaluate(`set('[data-button-source-search]', '归档');`);
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('.sd-button-assignment-popup [data-button-source-field]')].map(button => button.dataset.buttonSourceField);`), ['stamped']);
  await evaluate(`click('[data-button-source-field=stamped]');`);
  const token = mentioned => evaluate(`return find(action('[data-button-assignment-token]')).${mentioned};`);
  assert.match(await token('textContent'), /第2步\s*\|\s*归档内容/);
  if (process.env.WENSHU_BUTTON_SOURCE_CHIP_SCREENSHOT) {
    const shot = await send('Page.captureScreenshot', { format:'png' });
    await writeFile(process.env.WENSHU_BUTTON_SOURCE_CHIP_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await evaluate(`click('[data-step-type=addRecord]'); set(action('[name=buttonTargetTable]'), 'alternative'); click('[data-step-type=updateRecord]');`);
  assert.equal(await token("hasAttribute('data-invalid-source')"), true, 'reusing a field ID in a different source table cannot retarget the chip');
  await evaluate(`click('[data-step-type=addRecord]'); set(action('[name=buttonTargetTable]'), 'archive'); click('[data-step-type=updateRecord]');`);
  assert.equal(await token("hasAttribute('data-invalid-source')"), false);
  await evaluate(`
    window.stepMenu = (type, command) => {
      click('[data-button-flow-step-row]:has([data-step-type='+type+']) [data-button-flow-step-menu]'); click('[data-menu-choice='+command+']');
    };
    stepMenu('addRecord','down'); click('[data-button-flow-enable]');
  `);
  assert.match(await evaluate(`return find(action('[data-button-flow-error]')).textContent;`), /引用.*(?:前序|之前)/);
  assert.equal(await token("hasAttribute('data-invalid-source')"), true);
  await evaluate(`
    stepMenu('addRecord','up');
    click('[data-button-flow-insert-after=trigger]'); click('[data-menu-choice=updateRecord]');
    set(action('[name=buttonFieldId]'), 'amount'); set(action('[name=buttonTargetValue]'), '17'); click('[data-button-flow-enable]');
    click('[data-button-flow-open]');
    [...document.querySelectorAll('[data-step-type=updateRecord]')].at(-1).click();
  `);
  assert.match(await token('textContent'), /第3步\s*\|\s*归档内容/);
  await evaluate(`stepMenu('addRecord','delete'); click('[data-button-flow-enable]');`);
  assert.equal(await token("hasAttribute('data-invalid-source')"), true);
  await evaluate(`click('[data-button-flow-cancel]'); click('[data-button-flow-open]'); [...document.querySelectorAll('[data-step-type=updateRecord]')].at(-1).click();`);
  assert.match(await token('textContent'), /第3步\s*\|\s*归档内容/);
  await evaluate(`click(action('[data-button-remove-source]'));`);
  assert.equal(await token('hidden'), true);
  await evaluate(`click('[data-button-flow-cancel]'); find('[data-panel-form]').requestSubmit();`);
  await waitFor("!find('[data-panel-form]')");
  assert.deepEqual(await evaluate(`return editor.getDocument().tables[0].fields.find(field => field.type==='button').buttonSettings.action.steps.at(-1);`),
    { type:'updateRecord', updates:[{ fieldId:'title', sourceFieldId:'stamped', sourceStep:3 }] });
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`click('[data-record-row=a] [data-smart-button]')`);
  await waitFor("persisted.length === 2 || find('[data-smart-status].has-error')");
  assert.equal(await evaluate('return persisted.length'), 2, await evaluate("return find('[data-smart-status]').textContent"));
  assert.equal(await evaluate('return persisted[1].tables[0].records[0].values.title'), '归档后的文字');
});

test('copying local button steps inserts independent actions in the same lane and preserves step references', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    sample.tables.push({ id:'archive', title:'归档表', fields:[{id:'stamped',title:'归档内容',type:'text'}], records:[],
      views:[{id:'archive_grid',title:'表格',type:'grid',options:{}}] });
    table.fields.push({id:'echo',title:'副本',type:'text'}, {id:'run',title:'记录归档',type:'button',buttonSettings:{label:'归档',color:'blue',successMessage:'已归档',action:{
      type:'sequence',steps:[
        {type:'addRecord',tableId:'archive',position:'first',updates:[{fieldId:'stamped',value:'主流程内容'}]},
        {type:'updateRecord',updates:[{fieldId:'title',sourceFieldId:'stamped',sourceStep:2}]},
        {type:'branch',branches:[
          {title:'待办',conditions:[{fieldId:'status',operator:'eq',value:'待办'}],steps:[
            {type:'addRecord',tableId:'archive',updates:[{fieldId:'stamped',value:'分支内容'}]},
            {type:'updateRecord',updates:[{fieldId:'echo',sourceFieldId:'stamped',sourceStep:5}]},
          ]},
          {title:'完成',conditions:[{fieldId:'status',operator:'eq',value:'完成'}],steps:[{type:'showGlobalPrompt',text:'完成'}]},
        ]},
      ],
    }}});
    await reopen();
    window.rowsAt = (parent, selector) => [...document.querySelectorAll(parent + ' > [data-button-flow-step-row]')].map(row => row.querySelector(selector)?.textContent.trim());
    window.main = '[data-button-flow-steps]';
    window.lane = '[data-button-branch-lane]:first-child .sd-button-branch-steps';
    window.openMenu = (parent, position) => click(parent + ' > [data-button-flow-step-row]:nth-child('+position+') [data-button-flow-step-menu]');
    window.activePane = selector => '[data-button-flow-pane=action]:not([hidden]) '+selector;
    click('[data-action=field-edit][data-field-id=run]');
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`click('[data-button-flow-open]'); openMenu(main, 1);`);
  assert.equal(await evaluate(`return find('[data-menu-choice=copy]')?.textContent`), '复制操作');
  await evaluate(`click('[data-menu-choice=copy]')`);
  assert.deepEqual(await evaluate(`return rowsAt(main,'[data-field-name]')`), ['新增记录','新增记录','修改记录','分支']);
  assert.deepEqual(await evaluate(`return ['[name=buttonAddCount]','[name=buttonAddPosition]','[name=buttonTargetTable]','[name=buttonTargetValue]'].map(control=>find(activePane(control)).value)`),
    ['1','first','archive','主流程内容']);
  await evaluate(`
    set(activePane('[name=buttonTargetValue]'), '主流程副本'); set(activePane('[name=buttonAddCount]'), '2'); openMenu(main, 4);
  `);
  assert.equal(await evaluate(`return !!find('[data-menu-choice=copy]')`), false, 'a branch container is excluded');
  await evaluate(`openMenu(main, 4); openMenu(lane, 2); click('[data-menu-choice=copy]')`);
  assert.deepEqual(await evaluate(`return rowsAt(lane,'[data-step-number]')`), ['第6步','第7步','第8步']);
  assert.match(await evaluate(`return find(activePane('[data-button-assignment-token]')).textContent`), /第6步\s*\|\s*归档内容/u);
  assert.equal(await evaluate(`return find(activePane('[data-invalid-source]')) === null`), true);
  await evaluate(`click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit();`);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  const saved = await evaluate(`return persisted[0].tables[0].fields.find(field => field.id === 'run').buttonSettings.action.steps`);
  assert.deepEqual(saved.slice(0, 3).map(step => [step.type, step.count, step.updates[0]]), [
    ['addRecord',undefined,{fieldId:'stamped',value:'主流程内容'}],
    ['addRecord',2,{fieldId:'stamped',value:'主流程副本'}],
    ['updateRecord',undefined,{fieldId:'title',sourceFieldId:'stamped',sourceStep:2}],
  ]);
  assert.deepEqual(saved[3].branches.map(branch => branch.steps.map(step => [step.type, step.updates?.[0]?.sourceStep ?? null])), [
    [['addRecord',null],['updateRecord',6],['updateRecord',6]], [['showGlobalPrompt',null]],
  ]);
  await evaluate(`await reopen(); click('[data-action=field-edit][data-field-id=run]');`);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`click('[data-button-flow-open]'); click(lane + ' > [data-button-flow-step-row]:last-child [data-button-flow-step]')`);
  assert.match(await evaluate(`return find(activePane('[data-button-assignment-token]')).textContent`), /第6步\s*\|\s*归档内容/u);
  await evaluate(`await reopen(); click('[data-record-row=a] [data-smart-button]')`);
  await waitFor("persisted.length === 2 || find('[data-smart-status].has-error')");
  assert.equal(await evaluate('return persisted.length'), 2, await evaluate("return find('[data-smart-status]').textContent"));
  assert.deepEqual(await evaluate(`
    const [table,archive]=persisted[1].tables;
    const {title,echo}=table.records[0].values;
    return [title,echo,archive.records.map(record=>record.values.stamped)];
  `), ['主流程内容','分支内容',['主流程副本','主流程副本','主流程内容','分支内容']]);
});

test('copying a button branch preserves main-flow references and requires reconnecting branch-local assignments and update scope', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push({ id:'otherText', title:'主流程文本', type:'text' });
    table.fields.push({id:'run', title:'分支测试', type:'button', buttonSettings:{label:'运行', color:'blue', successMessage:'', action:{
      type:'sequence',steps:[
        {type:'findRecords',tableId:table.id,scope:{type:'all'},fieldIds:['title'],onEmpty:'continue'},
        {type:'branch',branches:[
          {title:'待办',conditions:[{findStep:2,operator:'notEmpty'}],steps:[
            {type:'addRecord',tableId:table.id,updates:[{fieldId:'title',value:'分支新增'}]},
            {type:'updateRecord',tableId:table.id,scope:{type:'step',sourceStep:4},updates:[
              {fieldId:'title',sourceFieldId:'title',sourceStep:4},
              {fieldId:'otherText',sourceFieldId:'title',sourceStep:2},
            ]},
          ]},
          {title:'完成',conditions:[{fieldId:'status',operator:'eq',value:'完成'}],steps:[{type:'showGlobalPrompt',text:'完成'}]},
        ]},
      ],
    }}});
    await reopen();
    click('[data-action=field-edit][data-field-id=run]');
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`click('[data-button-flow-open]'); click('[data-step-type=branch]');`);
  const branchChoice = '[role=menu] [data-menu-choice=branch]';
  for (const control of ['[data-button-branch-add-step]', '[data-button-branch-lane] [data-button-flow-replace-step]']) {
    await evaluate(`click(${JSON.stringify(control)})`);
    assert.equal(await evaluate(`return find('${branchChoice}')?.getAttribute('aria-disabled')`), 'true');
    await evaluate(`click('${branchChoice}')`);
    assert.equal(await evaluate(`return find('[role=menu] [role=status]')?.textContent`), '暂不支持条件指令嵌套使用');
    assert.equal(await evaluate(`return document.querySelectorAll('[data-step-type=branch]').length`), 1);
  }
  await evaluate(`
    click('[data-button-branch-config-item]:first-child [data-button-branch-menu]');
  `);
  assert.deepEqual(await evaluate("return [...document.querySelectorAll('[role=menu][aria-label=分支操作] button')].map(item => item.textContent)"), ['重命名','复制','删除']);
  await evaluate(`
    click('[data-menu-choice=rename]');
  `);
  assert.equal(await evaluate("return document.activeElement === find('[data-button-branch-config-item]:first-child [data-button-branch-title]')"), true);
  await evaluate(`
    click('[data-button-branch-config-item]:first-child [data-button-branch-menu]');
    click('[data-menu-choice=copy]');
  `);
  assert.equal(await evaluate("return find('[data-button-flow-dialog] [data-button-branch-copy-notice]')?.textContent"), '复制成功');
  const scope = '[data-button-flow-pane=action]:not([hidden]) [name=buttonRecordScope]';
  const pane = '[data-button-flow-pane=action]:not([hidden])';
  await evaluate(`click('[data-button-branch-lane]:nth-child(2) [data-step-type=updateRecord]');`);
  assert.equal(await evaluate(`return find(${JSON.stringify(scope)}).value;`), '');
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('${pane} [data-button-assignment-token]')]
    .map(token => [token.hasAttribute('data-invalid-source'), token.dataset.sourceStep ?? null]);`), [[true,null],[false,'2']]);
  assert.equal(await evaluate(`return find('${pane} [data-invalid-source] [data-button-assignment-label]').textContent`), '步骤已被删除');
  await evaluate(`
    click('[data-step-type=branch]');
    click('[data-button-branch-config-item]:nth-child(2) [data-button-branch-menu]');
    click('[data-menu-choice=copy]');
  `);
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[data-button-branch-title]')].map(input => input.value)`),
    ['待办','待办副本','待办副本副本','完成']);
  await evaluate(`click('[data-button-branch-lane]:nth-child(3) [data-step-type=updateRecord]');`);
  assert.equal(await evaluate(`return find('${scope}').value`), '');
  assert.equal(await evaluate(`return find('${pane} [data-invalid-source] [data-button-assignment-label]').textContent`), '步骤已被删除');
  assert.equal(await evaluate(`return find('${pane} [data-source-step="2"] [data-button-assignment-label]')?.textContent.includes('第2步')`), true);
  await evaluate(`
    click('[data-step-type=branch]');
    click('[data-button-branch-config-item]:nth-child(3) [data-button-branch-menu]');
    click('[data-menu-choice=delete]');
    click('[data-button-branch-lane]:nth-child(2) [data-step-type=updateRecord]');
  `);
  await evaluate("click('[data-button-flow-enable]');");
  assert.equal(await evaluate(`return find(${JSON.stringify(scope)})?.validity.valueMissing;`), true);
  await evaluate(`
    const selector = ${JSON.stringify(scope)};
    const copiedSource = find(selector).querySelector('[data-source-step="6"]');
    set(selector, copiedSource.value);
  `);
  await evaluate("click('[data-button-flow-enable]');");
  assert.match(await evaluate(`return find('${pane} [data-button-flow-error]').textContent`), /步骤已删除.*重新选择赋值来源/u);
  await evaluate(`
    click('${pane} [data-button-update]:first-child [data-button-assignment-source]');
    click('[data-button-source-step="6"]'); click('[data-button-source-field=title]');
  `);
  await evaluate("click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit();");
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  const branches = await evaluate("return persisted[0].tables[0].fields.find(field=>field.id==='run').buttonSettings.action.steps[1].branches;");
  assert.deepEqual(branches.map(branch => branch.title), ['待办','待办副本','完成']);
  assert.deepEqual(branches[1].conditions, [{findStep:2,operator:'notEmpty'}]);
  assert.deepEqual(branches[1].steps, [branches[0].steps[0], {
    type:'updateRecord',tableId:branches[0].steps[0].tableId,scope:{type:'step',sourceStep:6},
    updates:[{fieldId:'title',sourceFieldId:'title',sourceStep:6}, {fieldId:'otherText',sourceFieldId:'title',sourceStep:2}],
  }]);
  assert.equal(branches[0].steps[1].scope.sourceStep, 4);
  assert.deepEqual(branches[0].steps[1].updates.map(update => update.sourceStep), [4, 2]);
});

for (const entry of ['add', 'replace']) test(`branch copy preserves an unfinished record action from ${entry} and still requires assignments on save`, {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    const prompt = {type:'showGlobalPrompt',text:'分支任务'};
    table.fields.push({id:'run',title:'分支测试',type:'button',buttonSettings:{label:'运行',color:'blue',successMessage:'',action:{
      type:'sequence',steps:[prompt,{type:'branch',branches:[
        {title:'待办',conditions:[{fieldId:'status',operator:'eq',value:'待办'}],steps:[prompt]},
        {title:'完成',conditions:[{fieldId:'status',operator:'eq',value:'完成'}],steps:[prompt]},
      ]}],
    }}});
    sample.tables.push({id:'archive',title:'归档表',fields:[{id:'name',title:'名称',type:'text'}],records:[],
      views:[{id:'archive_grid',title:'表格',type:'grid'}]});
    await reopen(); click('[data-action=field-edit][data-field-id=run]');
    window.activeAction = selector => '[data-button-flow-pane=action]:not([hidden]) '+selector;
    window.branchAddRecord = number => '[data-button-branch-lane]:nth-child('+number+') [data-step-type=addRecord]';
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`
    click('[data-button-flow-open]');
    click('[data-button-branch-lane]:first-child [data-button-${entry === 'add' ? 'branch-add-step' : 'flow-replace-step'}]');
    click('[data-menu-choice=addRecord]');
    set(activeAction('[name=buttonTargetTable]'), 'archive');
    set(activeAction('[name=buttonAddCount]'), '2');
    click('[data-step-type=branch]');
    click('[data-button-branch-config-item]:first-child [data-button-branch-menu]');
    click('[data-menu-choice=copy]');
  `);
  assert.deepEqual(await evaluate("return [...document.querySelectorAll('[data-button-branch-title]')].map(input=>input.value)"),
    ['待办','待办副本','完成']);
  await evaluate(`click(branchAddRecord(2))`);
  assert.deepEqual(await evaluate(`return [find(activeAction('[name=buttonTargetTable]')).value,
    find(activeAction('[name=buttonAddCount]')).value, !!find(activeAction('[name=buttonFieldId]'))]`), ['archive','2',false]);
  await evaluate(`
    click('[data-button-flow-enable]');
  `);
  assert.match(await evaluate(`return find(activeAction('[data-button-flow-error]'))?.textContent ?? ''`), /至少设置一个字段/);
  await evaluate(`
    click(branchAddRecord(1)); click(activeAction('[data-button-add-update]'));
    set(activeAction('[name=buttonFieldId]'), 'name'); set(activeAction('[name=buttonTargetValue]'), '原分支补齐');
    click('[data-button-flow-enable]');
  `);
  assert.equal(await evaluate(`return find(branchAddRecord(2)).getAttribute('aria-pressed')`), 'true');
  assert.match(await evaluate(`return find(activeAction('[data-button-flow-error]')).textContent`), /至少设置一个字段/);
  assert.equal(await evaluate('return persisted.length'), 0);
});

for (const kind of ['updateRecord', 'findRecords']) test(`branch copy keeps an unfinished ${kind} draft and validates both branches on save`, {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    const prompt = {type:'showGlobalPrompt',text:'分支任务'};
    sample.tables.push({id:'later',title:'第二张表',fields:[
      {id:'name',title:'名称',type:'text'},{id:'status',title:'状态',type:'text'},
      {id:'run',title:'分支测试',type:'button',buttonSettings:{label:'运行', color:'blue', successMessage:'', action:{
        type:'sequence', steps:[prompt,{type:'branch',branches:[
          {title:'待办',conditions:[{fieldId:'status',operator:'eq',value:'待办'}],steps:[]},
          {title:'完成',conditions:[{fieldId:'status',operator:'eq',value:'完成'}],steps:[prompt]},
        ]}],
      }}},
    ],records:[],views:[{id:'later_grid',title:'表格',type:'grid'}]});
    sample.activeTableId = 'later';
    await reopen(); click('[data-action=field-edit][data-field-id=run]');
    window.activeDraft = selector => '[data-button-flow-pane=action]:not([hidden]) '+selector;
    window.branchAction = number => '[data-button-branch-lane]:nth-child('+number+') [data-step-type=${kind}]';
    window.draftScope = () => ['[name=buttonTargetTable]','[name=buttonRecordScope]'].map(selector=>find(activeDraft(selector)).value);
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`
    click('[data-button-flow-open]');
    click('[data-button-branch-lane]:first-child [data-button-branch-add-step]');
    click('[data-menu-choice=${kind}]');
    window.initialScope = draftScope();
    set(activeDraft('[name=buttonTargetTable]'), 't');
    set(activeDraft('[name=buttonRecordScope]'), 'all');
    click('[data-step-type=branch]');
    click('[data-button-branch-config-item]:first-child [data-button-branch-menu]');
    click('[data-menu-choice=copy]');
  `);
  assert.deepEqual(await evaluate("return [...document.querySelectorAll('[data-button-branch-title]')].map(input=>input.value)"),
    ['待办','待办副本','完成']);
  assert.deepEqual(await evaluate('return initialScope'), ['t','all']);
  await evaluate('click(branchAction(2))');
  assert.deepEqual(await evaluate('return draftScope()'), ['t','all']);
  const findAction = kind === 'findRecords';
  const error = findAction ? /请选择要返回的字段/ : /请选择要设置的字段/;
  const fill = findAction
    ? `click(activeDraft('[data-button-find-fields-open]')); click(activeDraft('[data-button-find-field=title]'));`
    : `set(activeDraft('[name=buttonFieldId]'), 'title'); set(activeDraft('[name=buttonTargetValue]'), '合成赋值');`;
  for (const lane of [1, 2]) {
    await evaluate("click('[data-button-flow-enable]')");
    assert.equal(await evaluate(`return find(branchAction(${lane})).getAttribute('aria-pressed')`), 'true');
    assert.match(await evaluate("return find(activeDraft('[data-button-flow-error]')).textContent"), error);
    await evaluate(fill);
  }
  await evaluate("click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit();");
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  const saved = await evaluate("return persisted[0].tables.find(table=>table.id==='later').fields.find(field=>field.id==='run').buttonSettings.action.steps[1].branches;");
  const action = findAction
    ? { type:kind, tableId:'t', scope:{type:'all'}, fieldIds:['title'], onEmpty:'continue' }
    : { type:kind, tableId:'t', scope:{type:'all'}, updates:[{fieldId:'title',value:'合成赋值'}] };
  assert.deepEqual(saved.slice(0, 2).map(branch => branch.steps), [[action],[action]]);
});

test('branch copy preserves an empty comparison value and validates both conditions on save', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    const prompt = {type:'showGlobalPrompt',text:'分支任务'};
    sample.tables[0].fields.push({id:'run',title:'分支测试',type:'button',buttonSettings:{
      label:'运行',color:'blue',successMessage:'',action:{type:'branch',branches:[
        {title:'分支1',conditions:[{fieldId:'title',operator:'eq',value:'合成原值'}],steps:[prompt]},
        {title:'分支2',conditions:[{fieldId:'title',operator:'notEmpty'}],steps:[prompt]},
      ]},
    }});
    await reopen(); click('[data-action=field-edit][data-field-id=run]');
    window.condition = (index, selector) => '[data-button-branch-config-item]:nth-child('+index+') '+selector;
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`
    click('[data-button-flow-open]'); click('[data-step-type=branch]');
    set(condition(1, '[data-automation-condition-value]'), '');
    click(condition(1, '[data-button-branch-menu]')); click('[data-menu-choice=copy]');
  `);
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[data-button-branch-title]')].map(input=>input.value)`),
    ['分支1','分支1副本','分支2']);
  const value = '[data-automation-condition-value]';
  assert.deepEqual(await evaluate(`
    return [1,2].map(index => ['[data-automation-condition-field]','[data-automation-condition-operator]','${value}']
      .map(selector=>find(condition(index, selector)).value));
  `), [['title','eq',''],['title','eq','']]);
  for (const index of [1, 2]) {
    await evaluate("click('[data-button-flow-enable]')");
    assert.match(await evaluate(`return find('[data-button-flow-pane=branch]:not([hidden]) [data-button-flow-error]').textContent`),
      /请填写第 1 条条件的值/);
    await evaluate(`set(condition(${index}, '${value}'), '合成值${index}')`);
  }
  await evaluate("click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit();");
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  const saved = await evaluate("return persisted[0].tables[0].fields.find(field=>field.id==='run').buttonSettings.action.branches;");
  assert.deepEqual(saved.slice(0, 2).map(branch => branch.conditions), [
    [{fieldId:'title',operator:'eq',value:'合成值1'}],
    [{fieldId:'title',operator:'eq',value:'合成值2'}],
  ]);
});

test('branch copy keeps an assignment whose source step was replaced and requires repair on save', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push({ id:'otherText', title:'触发文本', type:'text' });
    table.fields.push({ id:'run', title:'分支测试', type:'button', buttonSettings:{
      label:'运行', color:'blue', successMessage:'', action:{ type:'branch', branches:[
        { title:'分支1', conditions:[{ fieldId:'amount', operator:'eq', value:2 }], steps:[
          { type:'findRecords', tableId:table.id, scope:{ type:'all' }, fieldIds:['title'], onEmpty:'continue' },
          { type:'addRecord', tableId:table.id, updates:[
            { fieldId:'title', sourceFieldId:'title', sourceStep:3 },
            { fieldId:'otherText', sourceFieldId:'title' },
          ] },
        ] },
        { title:'分支2', conditions:[{ fieldId:'amount', operator:'eq', value:5 }], steps:[] },
      ] },
    } });
    await reopen(true, { buttonDelays:{ start() { throw Error('Unexpected execution'); } } });
    click('[data-action=field-edit][data-field-id=run]');
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`
    click('[data-button-flow-open]');
    click('[data-button-branch-lane]:first-child [data-button-flow-replace-step]');
    click('[role=menu][aria-label=更换动作] [data-menu-choice=delay]');
    set('[name=buttonDelaySeconds]', '4');
    click('[data-step-type=branch]');
    click('[data-button-branch-config-item]:first-child [data-button-branch-menu]');
    click('[role=menu][aria-label=分支操作] [data-menu-choice=copy]');
  `);
  assert.deepEqual(await evaluate("return [...document.querySelectorAll('[data-button-branch-title]')].map(input => input.value)"),
    ['分支1','分支1副本','分支2']);
  assert.deepEqual(await evaluate("return [...document.querySelectorAll('[name=buttonDelaySeconds]')].map(input=>input.value)"), ['4','4']);
  for (const lane of [1, 2]) {
    await evaluate(`click('[data-button-branch-lane]:nth-child(${lane}) [data-step-type=addRecord]');`);
    assert.deepEqual(await evaluate(`
      const pane = find('[data-button-flow-pane=action]:not([hidden])');
      return [...pane.querySelectorAll('[data-button-assignment-token]')].map(token =>
        [token.hasAttribute('data-invalid-source'), token.querySelector('[data-button-assignment-label]').textContent,
          token.dataset.sourceStep ?? null]);
    `), [[true,'步骤已被删除',null], [false,'第1步 | 任务','1']]);
  }
  await evaluate("click('[data-button-flow-enable]')");
  assert.match(await evaluate("return find('[data-button-flow-pane]:not([hidden]) [data-button-flow-error]').textContent"),
    /步骤已删除.*重新选择赋值来源/u);
});

test('branch copy preserves unfinished delay and global prompt drafts and validates each on save', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    sample.tables[0].fields.push({ id:'draft_flow', title:'草稿测试', type:'button', buttonSettings:{
      label:'运行', color:'blue', successMessage:'', action:{ type:'branch', branches:[
        { title:'分支1', conditions:[{ fieldId:'amount', operator:'eq', value:2 }], steps:[] },
        { title:'分支2', conditions:[{ fieldId:'amount', operator:'eq', value:5 }], steps:[] },
      ] },
    } });
    await reopen(true, { buttonDelays:{ start() { throw Error('Unexpected execution'); } } });
    window.branchDrafts = name => [...document.querySelectorAll('[name='+name+']')].map(input => input.value);
    window.editBranchDraft = (name, index, value) => {
      const input = document.querySelectorAll('[name='+name+']')[index];
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles:true }));
    };
    window.addBranchAction = type => {
      click('[data-button-branch-lane]:first-child [data-button-branch-add-step]');
      click('[role=menu][aria-label=添加操作] [data-menu-choice='+type+']');
    };
    window.copyDraftBranch = index => {
      click('[data-step-type=branch]');
      document.querySelectorAll('[data-button-branch-menu]')[index].click();
      click('[role=menu][aria-label=分支操作] [data-menu-choice=copy]');
    };
    click('[data-action=field-edit][data-field-id=draft_flow]');
  `);
  await waitFor("find('[data-button-flow-open]:not([hidden])')");
  const branchNames = () => evaluate("return [...document.querySelectorAll('[data-button-branch-title]')].map(input => input.value)");
  const draftValues = () => evaluate("return [branchDrafts('buttonDelaySeconds'), branchDrafts('buttonPromptText')]");
  await evaluate(`
    click('[data-button-flow-open]');
    addBranchAction('delay');
    addBranchAction('showGlobalPrompt');
    copyDraftBranch(0);
  `);
  assert.deepEqual(await branchNames(), ['分支1','分支1副本','分支2']);
  assert.deepEqual(await draftValues(), [['',''],['','']]);

  await evaluate(`
    editBranchDraft('buttonDelaySeconds', 1, '61');
    editBranchDraft('buttonPromptText', 1, '合成提示草稿');
    copyDraftBranch(1);
  `);
  assert.deepEqual(await branchNames(), ['分支1','分支1副本','分支1副本副本','分支2']);
  assert.deepEqual(await draftValues(), [['','61','61'],['','合成提示草稿','合成提示草稿']]);
  assert.deepEqual(await evaluate(`
    return [...document.querySelectorAll('[data-button-branch-lane]')].map(lane =>
      [...lane.querySelectorAll('[data-step-type]')].map(step => step.dataset.stepType));
  `), [['delay','showGlobalPrompt'], ['delay','showGlobalPrompt'], ['delay','showGlobalPrompt'], []]);

  const checkSave = () => evaluate(`
    click('[data-button-flow-enable]');
    return find('[data-button-flow-pane]:not([hidden]) [data-button-flow-error]')?.textContent;
  `);
  assert.match(await checkSave(), /请设置延迟时长/u);
  await evaluate("editBranchDraft('buttonDelaySeconds', 0, '4')");
  assert.match(await checkSave(), /提示信息须为非空文本/u);
  await evaluate("editBranchDraft('buttonPromptText', 0, '原分支提示')");
  for (const [index, seconds] of [[1, 6], [2, 7]]) {
    assert.match(await checkSave(), /1 至 60 秒/u);
    await evaluate(`editBranchDraft('buttonDelaySeconds', ${index}, '${seconds}')`);
  }
  await evaluate("click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit()");
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  const savedSteps = await evaluate("return sample.tables[0].fields.find(field => field.id === 'draft_flow').buttonSettings.action.branches.map(branch => branch.steps)");
  assert.deepEqual(savedSteps, [
    [{ type:'delay', seconds:4 }, { type:'showGlobalPrompt', text:'原分支提示' }],
    [{ type:'delay', seconds:6 }, { type:'showGlobalPrompt', text:'合成提示草稿' }],
    [{ type:'delay', seconds:7 }, { type:'showGlobalPrompt', text:'合成提示草稿' }],
    [],
  ]);
});

test('copying an invalid local button step keeps the draft and adds no step', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    sample.tables[0].fields.push({ id:'email', title:'邮箱', type:'email' });
    await reopen(); click('[data-action=field-add]');
  `);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`
    click('[data-field-type-toggle]'); click('[data-choose-type=button]'); set('[data-panel-form] [name=title]', '修改邮箱');
    chooseButtonAction('updateRecord'); set('[name=buttonFieldId]', 'email'); set('[name=buttonTargetValue]', 'invalid-email');
    click('[data-button-flow-step=trigger]'); click('[data-button-flow-step-menu]'); click('[data-menu-choice=copy]');
  `);
  assert.equal(await evaluate(`return document.querySelectorAll('[data-button-flow-step-row]').length`), 1);
  assert.equal(await evaluate(`return find('[data-button-flow-pane=action]').hidden`), false);
  assert.equal(await evaluate(`return find('[name=buttonTargetValue]').value`), 'invalid-email');
  assert.ok(await evaluate(`return find('[data-button-flow-pane=action] [data-button-flow-error]').textContent`));
  await evaluate(`
    set('[name=buttonTargetValue]', 'local@example.com'); click('[data-button-flow-step-menu]'); click('[data-menu-choice=copy]');
  `);
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[name=buttonTargetValue]')].map(input=>input.value)`),
    ['local@example.com','local@example.com']);
  assert.equal(await evaluate(`return find('[data-button-flow-pane=action] [data-button-flow-error]').textContent`), '');
  await evaluate(`click('[data-button-flow-cancel]'); find('[data-panel-form]').requestSubmit();`);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate(`return editor.getDocument().tables[0].fields.find(field => field.title === '修改邮箱').buttonSettings.action`), null);
});

test('button step copying respects the flow-wide action limit including branch actions', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    const prompt = {type:'showGlobalPrompt',text:'提示内容'};
    sample.tables[0].fields.push({id:'run',title:'执行',type:'button',buttonSettings:{label:'执行',color:'blue',successMessage:'完成',action:{
      type:'sequence',steps:[prompt,{type:'branch',branches:[
        {title:'待办',conditions:[{fieldId:'status',operator:'eq',value:'待办'}],steps:Array.from({length:48},()=>({...prompt}))},
      ]}],
    }}});
    await reopen(); click('[data-action=field-edit][data-field-id=run]');
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`
    click('[data-button-flow-open]');
    window.firstMenu = '[data-button-flow-steps] > [data-button-flow-step-row]:first-child [data-button-flow-step-menu]';
    click(firstMenu);
  `);
  assert.equal(await evaluate(`return find('.sd-button-flow-canvas').dataset.stepCount`), '50');
  assert.equal(await evaluate(`return !!find('[data-menu-choice=copy]')`), false);
  await evaluate(`
    click(firstMenu);
    click('.sd-button-branch-steps > [data-button-flow-step-row]:last-child [data-button-flow-step-menu]');
    click('[data-menu-choice=delete]');
    click(firstMenu); click('[data-menu-choice=copy]');
  `);
  assert.equal(await evaluate(`return find('.sd-button-flow-canvas').dataset.stepCount`), '50');
  assert.equal(await evaluate(`return find('[data-button-flow-steps]').childElementCount`), 3);
});

test('replacing a button action preserves its position and requires explicit repair of referenced outputs', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width:375, height:850, deviceScaleFactor:1, mobile:false });
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push({ id:'workflow',title:'归档流程',type:'button',buttonSettings:{
      label:'归档',color:'teal',successMessage:'',action:{ type:'sequence',steps:[
        { type:'addRecord',tableId:'archive',updates:[{ fieldId:'name',value:'新建记录' }] },
        { type:'updateRecord',tableId:'archive',scope:{ type:'step',sourceStep:2 },updates:[{ fieldId:'note',sourceFieldId:'name',sourceStep:2 }] },
        { type:'updateRecord',fieldId:'amount',value:17 },
      ] },
    } });
    sample.tables.push({ id:'archive',title:'归档表',fields:[{ id:'name',title:'归档标题',type:'text' },{ id:'note',title:'备注',type:'text' }],
      records:[{ id:'existing',values:{ name:'已有记录',note:'原备注' } }],views:[{ id:'archive_grid',title:'表格',type:'grid' }] });
    await reopen();
    window.openReplacementField = () => click('[data-action=field-edit][data-field-id=workflow]');
    openReplacementField();
    window.action = selector => '[data-button-flow-pane=action]:not([hidden]) '+selector;
    window.stepTypes = () => [...document.querySelectorAll('[data-button-flow-step=action]')].map(step => step.dataset.stepType);
  `);
  await waitFor("find('[data-button-flow-open]:not([hidden])')");
  await evaluate("click('[data-button-flow-open]')");
  await waitFor("find('[data-button-flow-dialog][open]')");
  const replacement = '[data-button-flow-step-row]:has([data-step-type=addRecord]) [data-button-flow-replace-step]';
  const point = await evaluate(`
    const control = find(${JSON.stringify(replacement)});
    if (!control) return null;
    const bounds = control.getBoundingClientRect();
    return { x:bounds.x+bounds.width/2, y:bounds.y+bounds.height/2 };
  `);
  assert.ok(point, 'a saved local step exposes its replacement control');
  await send('Input.dispatchMouseEvent', { type:'mousePressed', ...point, button:'left', buttons:1, clickCount:1 });
  await send('Input.dispatchMouseEvent', { type:'mouseReleased', ...point, button:'left', buttons:0, clickCount:1 });
  await waitFor("find('[role=menu][aria-label=更换动作]')");
  assert.deepEqual(await evaluate("return [...document.querySelectorAll('[role=menu] [data-menu-choice]')].map(item => item.dataset.menuChoice)"),
    ['addRecord','updateRecord','findRecords','deleteRecord','printRecord','showGlobalPrompt','branch']);

  assert.equal(await evaluate(`
    const firstStep = find('[data-step-type=addRecord]');
    click('[role=menu][aria-label=更换动作] [data-menu-choice=addRecord]');
    return firstStep === find('[data-step-type=addRecord]') && Boolean(find('[role=menu][aria-label=更换动作]'));
  `), true, 'choosing the current action preserves the configured step and leaves the menu open');

  await evaluate(`
    click('[data-menu-choice=branch]');
  `);
  assert.deepEqual(await evaluate('return stepTypes()'), ['branch','updateRecord','updateRecord']);
  assert.deepEqual(await evaluate("return [...document.querySelectorAll('[data-button-branch-title]')].map(item => item.value)"), ['分支1','分支2']);
  await evaluate(`
    click('[data-button-branch-config-item]:first-child [data-button-branch-menu]');
    click('[data-menu-choice=copy]');
  `);
  assert.deepEqual(await evaluate("return [...document.querySelectorAll('[data-button-branch-title]')].map(item => item.value)"),
    ['分支1','分支1副本','分支2']);
  const repeatedCopies = await evaluate(`
    const titles = () => [...document.querySelectorAll('[data-button-branch-title]')];
    const copy = index => {
      const items = document.querySelectorAll('[data-button-branch-config-item]');
      items[index].querySelector('[data-button-branch-menu]').click();
      click('[data-menu-choice=copy]');
    };
    const firstCopy = titles()[1];
    copy(0);
    const secondCopy = titles()[1];
    const repeatOrder = titles().map(input => input.value);
    const insertedBeforeFirstCopy = titles()[2] === firstCopy;
    copy(1);
    return { repeatOrder, insertedBeforeFirstCopy, secondCopyStayedInPlace: titles()[1] === secondCopy,
      copyOfCopyOrder: titles().map(input => input.value) };
  `);
  assert.deepEqual(repeatedCopies, {
    repeatOrder: ['分支1','分支1副本','分支1副本','分支2'],
    insertedBeforeFirstCopy: true,
    secondCopyStayedInPlace: true,
    copyOfCopyOrder: ['分支1','分支1副本','分支1副本副本','分支1副本','分支2'],
  });
  await evaluate(`
    click('dialog[data-button-flow-dialog] footer [data-button-flow-cancel]');
    click('[data-button-flow-open]');
    click(${JSON.stringify(replacement)});
  `);

  await evaluate(`
    click('[data-menu-choice=findRecords]'); set(action('[name=buttonTargetTable]'),'archive');
    click(action('[data-button-find-fields-open]')); click(action('[data-button-find-field=name]'));
    document.querySelectorAll('[data-step-type=updateRecord]')[0].click();
  `);
  assert.deepEqual(await evaluate('return stepTypes()'), ['findRecords','updateRecord','updateRecord']);
  assert.equal(await evaluate("return find(action('[name=buttonRecordScope]')).hasAttribute('data-invalid-record-scope')"), true);
  assert.equal(await evaluate("return find(action('[data-button-assignment-token]')).hasAttribute('data-invalid-source')"), true);
  await evaluate("click('[data-button-flow-enable]')");
  assert.match(await evaluate("return find(action('[data-button-flow-error]')).textContent"), /引用.*更换动作/);
  assert.equal(await evaluate('return persisted.length'), 0);

  await evaluate(`
    const scope = find(action('[name=buttonRecordScope]'));
    set(action('[name=buttonRecordScope]'),scope.querySelector('[data-source-step="2"]').value);
    click('[data-button-flow-enable]');
  `);
  assert.match(await evaluate("return find(action('[data-button-flow-error]')).textContent"), /赋值来源/);
  await evaluate(`
    click(action('[data-button-remove-source]')); click(action('[data-button-assignment-source]'));
    click('[data-button-source-step="1"]'); click('[data-button-source-field=title]');
    click('[data-button-flow-enable]');
  `);
  await waitFor("!find('[data-button-flow-dialog]')");
  await evaluate("find('[data-panel-form]').requestSubmit()");
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate("return persisted[0].tables[0].fields.find(field => field.id === 'workflow').buttonSettings.action.steps"), [
    { type:'findRecords',tableId:'archive',scope:{ type:'all' },fieldIds:['name'],onEmpty:'continue' },
    { type:'updateRecord',tableId:'archive',scope:{ type:'step',sourceStep:2 },updates:[{ fieldId:'note',sourceFieldId:'title' }] },
    { type:'updateRecord',fieldId:'amount',value:17 },
  ]);

  await evaluate('await reopen(); openReplacementField()');
  await waitFor("find('[data-button-flow-open]:not([hidden])')");
  await evaluate("click('[data-button-flow-open]')");
  await waitFor("find('[data-button-flow-dialog][open]')");
  assert.deepEqual(await evaluate('return stepTypes()'), ['findRecords','updateRecord','updateRecord']);
  assert.equal(await evaluate("return Boolean(find(action('[data-button-find-chip=name]')))"), true);
  await evaluate(`
    click('[data-button-flow-cancel]'); click('[data-panel-form] [data-action=panel-cancel]');
    click('[data-smart-button][data-button-field-id=workflow][data-record-id=a]');
  `);
  await waitFor('persisted.length === 2');
  assert.deepEqual(await evaluate('return [sample.tables[0].records[0].values.amount,sample.tables[1].records.map(({ values }) => values.note)]'),
    [17,['第一条']]);
});

test('replacing a button action on a later table starts with the first table and clears previous parameters', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    sample.tables.push({id:'later',title:'第二张表',fields:[
      {id:'name',title:'文本',type:'text'},
      {id:'replace',title:'替换动作',type:'button',buttonSettings:{label:'验收',color:'blue',successMessage:'',
        action:{type:'updateRecord',fieldId:'name',value:'已有设置'}}},
    ],records:[{id:'test_row',values:{name:'原记录'}}],views:[{id:'later_grid',title:'表格',type:'grid'}]});
    sample.activeTableId = 'later';
    await reopen();
    click('[data-action=field-edit][data-field-id=replace]');
    window.settings = () => find('[data-button-flow-pane=action]:not([hidden])');
    window.targetAndScope = () => ['[name=buttonTargetTable]','[name=buttonRecordScope]'].map(selector=>settings().querySelector(selector).value);
    window.replaceWith = type => { click('[data-button-flow-replace-step]'); click('[role=menu][aria-label=更换动作] [data-menu-choice='+type+']'); };
  `);
  await waitFor("find('[data-button-flow-open]:not([hidden])')");
  await evaluate("click('[data-button-flow-open]')");
  await waitFor("find('[data-button-flow-dialog][open]')");
  assert.deepEqual(await evaluate('return targetAndScope()'), ['later', 'trigger']);
  assert.equal(await evaluate("return settings().querySelector('[name=buttonTargetValue]').value"), '已有设置');

  await evaluate("replaceWith('findRecords')");
  assert.deepEqual(await evaluate('return targetAndScope()'), ['t', 'all']);
  assert.equal(await evaluate("return settings().querySelector('[data-button-find-on-empty]:checked').value"), 'continue');
  assert.equal(await evaluate("return !!settings().querySelector('[data-button-find-chip]')"), false);
  await evaluate("click('[data-button-flow-enable]')");
  assert.match(await evaluate("return settings().querySelector('[data-button-flow-error]').textContent"), /请选择要返回的字段/);

  await evaluate("replaceWith('updateRecord')");
  assert.deepEqual(await evaluate('return targetAndScope()'), ['t', 'all']);
  assert.equal(await evaluate("return settings().querySelector('[name=buttonFieldId]').value"), '');
  await evaluate("click('[data-button-flow-enable]')");
  assert.match(await evaluate("return settings().querySelector('[data-button-flow-error]').textContent"), /请选择要设置的字段/);

  await evaluate("replaceWith('addRecord')");
  assert.equal(await evaluate("return settings().querySelector('[name=buttonTargetTable]').value"), 't');
  assert.equal(await evaluate("return settings().querySelectorAll('[data-button-update]').length"), 0);
  await evaluate("click('[data-button-flow-enable]')");
  assert.match(await evaluate("return settings().querySelector('[data-button-flow-error]').textContent"), /至少设置一个字段/);

  await evaluate("replaceWith('deleteRecord')");
  assert.deepEqual(await evaluate('return targetAndScope()'), ['t', 'all']);
  await evaluate("click('[data-button-flow-cancel]'); click('[data-button-flow-open]')");
  assert.deepEqual(await evaluate('return targetAndScope()'), ['later', 'trigger']);
  assert.equal(await evaluate("return settings().querySelector('[name=buttonTargetValue]').value"), '已有设置');
  assert.equal(await evaluate('return persisted.length'), 0);
});

test('button delete-record configuration keeps cross-table scope explicit and exposes no record output', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    sample.tables.push({ id:'archive', title:'归档表', fields:[{ id:'name', title:'归档名称', type:'text' }],
      records:[{ id:'archived', values:{ name:'归档记录' } }], views:[{ id:'archive_grid', title:'表格', type:'grid' }] });
    await reopen();
    window.action = selector => '[data-button-flow-pane=action]:not([hidden]) '+selector;
    window.scope = () => find(action('[name=buttonRecordScope]'));
    window.scopeOptions = () => [...scope().options].map(item=>item.value);
    window.readDelete = () => sample.tables[0].fields.find(field=>field.type==='button').buttonSettings.action;
    click('[data-action=field-add]');
  `);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`click('[data-field-type-toggle]'); click('[data-choose-type=button]'); set('[name=title]','删除流程');`);
  await evaluate(`chooseButtonAction('deleteRecord')`);
  assert.match(await evaluate(`return find(action('h3')).parentElement.textContent;`), /删除记录[\s\S]*在指定数据表中删除记录[\s\S]*选择将要删除记录所在的数据表[\s\S]*删除的记录范围/u);
  assert.equal(await evaluate(`return scope().value;`), 'trigger');
  assert.deepEqual(await evaluate(`return scopeOptions();`), ['', 'trigger', 'all', 'matching']);
  assert.equal(await evaluate(`return !!find(action('[data-button-add-update]'));`), false);
  await evaluate(`set(action('[name=buttonTargetTable]'),'archive'); click('[data-button-flow-enable]');`);
  assert.equal(await evaluate(`return scope().value;`), '');
  assert.deepEqual(await evaluate(`return scopeOptions();`), ['', 'all', 'matching']);
  assert.equal(await evaluate(`return scope().validity.valueMissing;`), true);
  assert.ok(await evaluate(`return find(action('[data-button-flow-error]')).textContent;`));
  await evaluate(`set(action('[name=buttonRecordScope]'),'all'); click('[data-button-flow-enable]');`);
  await waitFor("!find('[data-button-flow-dialog]')");
  await evaluate(`find('[data-panel-form]').requestSubmit();`);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate(`return await editor.save();`), true);
  assert.deepEqual(await evaluate(`return readDelete();`), { type:'deleteRecord', tableId:'archive', scope:{ type:'all' } });
  await evaluate(`
    await reopen();
    const field = sample.tables[0].fields.find(item=>item.type==='button');
    click('thead [data-action=field-edit][data-field-id='+field.id+']');
  `);
  await waitFor("find('[data-button-flow-open]:not([hidden])')");
  await evaluate(`click('[data-button-flow-open]');`);
  assert.equal(await evaluate(`return scope().value;`), 'all');
  await evaluate(`
    click('[data-button-flow-insert-after=trigger]'); click('[data-menu-choice=findRecords]');
    set(action('[name=buttonTargetTable]'),'archive');
    click(action('[data-button-find-fields-open]')); click(action('[data-button-find-field=name]'));
    click('[data-step-type=deleteRecord]');
    set(action('[name=buttonRecordScope]'),scope().querySelector('[data-source-step="2"]').value);
    click('[data-button-flow-add-step]'); click('[data-menu-choice=updateRecord]');
    set(action('[name=buttonTargetTable]'),'archive');
  `);
  assert.deepEqual(await evaluate(`return [...scope().querySelectorAll('[data-source-step]')].map(item=>item.dataset.sourceStep);`), ['2']);
  await evaluate(`
    click('[data-button-flow-step-row]:has([data-step-type=updateRecord]) [data-button-flow-step-menu]'); click('[data-menu-choice=delete]');
    click('[data-button-flow-enable]');
  `);
  await waitFor("!find('[data-button-flow-dialog]')");
  await evaluate(`find('[data-panel-form]').requestSubmit();`);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate(`return await editor.save();`), true);
  assert.deepEqual(await evaluate(`return readDelete().steps;`), [
    { type:'findRecords', tableId:'archive', scope:{ type:'all' }, fieldIds:['name'], onEmpty:'continue' },
    { type:'deleteRecord', tableId:'archive', scope:{ type:'step', sourceStep:2 } },
  ]);
  assert.deepEqual(await evaluate(`return sample.tables[1].records.map(record=>record.id);`), ['archived']);
});

test('button delete by condition saves a previous field binding, deletes only matches and restores them with undo', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width:390, height:850, deviceScaleFactor:1, mobile:false });
  await evaluate(`
    sample.tables[0].records[0].values.title = '工单甲';
    sample.tables.push({ id:'orders', title:'工单明细', fields:[
      { id:'name', title:'明细', type:'text' }, { id:'order', title:'工单', type:'text' },
    ], records:[
      { id:'old_1', values:{ name:'甲一', order:'工单甲' } },
      { id:'retained', values:{ name:'乙一', order:'工单乙' } },
      { id:'old_2', values:{ name:'甲二', order:'工单甲' } },
    ], views:[{ id:'orders_grid', title:'表格', type:'grid' }] });
    await reopen();
    click('[data-action=field-add]');
  `);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`
    window.action = selector => '[data-button-flow-pane=action]:not([hidden]) ' + selector;
    click('[data-field-type-toggle]'); click('[data-choose-type=button]'); set('[name=title]', '清理工单明细');
    chooseButtonAction('findRecords');
    set(action('[name=buttonRecordScope]'), 'trigger');
    click(action('[data-button-find-fields-open]')); click(action('[data-button-find-field=title]'));
    click(action('[data-button-find-fields-open]'));
    click('[data-button-flow-add-step]'); click('[data-menu-choice=deleteRecord]');
    set(action('[name=buttonTargetTable]'), 'orders'); set(action('[name=buttonRecordScope]'), 'matching');
    click('[data-button-flow-enable]');
  `);
  assert.match(await evaluate(`return find(action('[data-button-flow-error]')).textContent`), /至少设置一条筛选条件/u);
  await evaluate(`
    click(action('[data-automation-conditions-open]')); set(action('[data-automation-condition-field]'), 'order');
    set(action('[data-automation-condition-operator]'), 'eq');
    click(action('[data-button-scope-source]')); click('[data-button-source-step="2"]'); click('[data-button-source-field=title]');
    click('[data-button-flow-enable]');
  `);
  await waitFor("!find('[data-button-flow-dialog]')");
  await evaluate(`find('[data-panel-form]').requestSubmit();`);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate(`return await editor.save()`), true);
  assert.deepEqual(await evaluate(`return sample.tables[0].fields.find(field=>field.type==='button').buttonSettings.action.steps[1]`), {
    type:'deleteRecord', tableId:'orders', scope:{ type:'matching', conditions:[
      { fieldId:'order', operator:'eq', sourceFieldId:'title', sourceStep:2 },
    ] },
  });
  await evaluate(`
    await reopen();
    const field = sample.tables[0].fields.find(item=>item.type==='button');
    click('thead [data-action=field-edit][data-field-id='+field.id+']');
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`click('[data-button-flow-open]'); click('[data-step-type=deleteRecord]');`);
  assert.equal(await evaluate(`return find(action('[name=buttonRecordScope]')).value`), 'matching');
  assert.match(await evaluate(`return find(action('[data-button-condition-source-token]')).textContent`), /第\s*2\s*步/u);
  await evaluate(`click('[data-button-flow-cancel]'); click('[data-action=panel-cancel]'); click('[data-record-row=a] [data-smart-button]');`);
  await waitFor(`sample.tables[1].records.length === 1`);
  assert.deepEqual(await evaluate(`return sample.tables[1].records.map(record=>record.id)`), ['retained']);
  await evaluate(`click('.sd-top-actions [data-action=undo]');`);
  assert.deepEqual(await evaluate(`return editor.getDocument().tables[1].records.map(record=>record.id)`), ['old_1','retained','old_2']);
});

test('a button deleting its trigger row clears selection and detail and preserves undo', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    sample.tables[0].fields.push({ id:'delete_button', title:'清理记录', type:'button', buttonSettings:{
      label:'删除', color:'red', successMessage:'', action:{ type:'deleteRecord', tableId:'t', scope:{ type:'trigger' } },
    } });
    await reopen();
    set('[data-record-row=b] [data-cell-field=title]', '待保存的另一行');
    click('[data-select-record=a]');
  `);
  await waitFor("find('.sd-selectionbar:not([hidden])')");
  await evaluate(`click('[data-record-row=a] [data-action=record-menu]'); click('[data-panel-form] [data-action=record-detail]');`);
  await waitFor("find('.sd-record-detail [data-smart-button]')");
  await evaluate(`click('.sd-record-detail [data-smart-button]');`);
  await waitFor("!find('[data-record-row=a]') && find('[data-smart-status]')?.textContent.includes('已删除「项目任务」中的记录')");
  assert.equal(await evaluate(`return !!find('.sd-record-detail');`), false);
  assert.equal(await evaluate(`return find('.sd-selectionbar').hidden;`), true);
  assert.equal(await evaluate(`return persisted.length;`), 0);
  await evaluate(`click('.sd-top-actions [data-action=undo]');`);
  await waitFor("find('[data-record-row=a]')");
  assert.equal(await evaluate(`return editor.getDocument().tables[0].records.find(row=>row.id==='b').values.title;`), '待保存的另一行');
});

test('print record configuration explains when the current table has no print template', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`click('[data-action=field-add]')`);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`click('[data-field-type-toggle]'); click('[data-choose-type=button]')`);
  await evaluate(`chooseButtonAction('printRecord')`);
  await waitFor("find('[data-button-flow-dialog]')");
  assert.match(await evaluate(`return find('[data-button-flow-pane=action]').textContent`), /自定义打印.*请先在自定义打印中创建当前数据表的模板/s);
  assert.equal(await evaluate(`return find('[name=buttonPrintTemplate]').disabled`), true);
  await evaluate(`click('[data-button-flow-enable]')`);
  assert.match(await evaluate(`return find('[data-button-flow-pane=action] [data-button-flow-error]').textContent`), /请先.*创建.*模板/);
  await evaluate(`click('[data-button-flow-cancel]')`);
  assert.equal(await evaluate(`return JSON.parse(find('[name=buttonFlowDraft]').value).action`), null);
  assert.equal(await evaluate(`return find('[name=buttonSuccessMessage]').disabled`), false);
});

test('replacing a record action with print immediately marks its template as required', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    table.printTemplates = [{ id:'print_a', title:'合成打印模板', fields:[{ fieldId:'title' }],
      orientation:'portrait', margins:{ top:15, right:15, bottom:15, left:15 } }];
    table.fields.push({ id:'record_button', title:'合成按钮', type:'button', buttonSettings:{
      label:'处理', color:'blue', successMessage:'', action:{ type:'updateRecord', fieldId:'amount', value:17 },
    } });
    await reopen();
    click('[data-action=field-edit][data-field-id=record_button]');
  `);
  await waitFor("find('[data-button-flow-open]:not([hidden])')");
  await evaluate(`
    click('[data-button-flow-open]');
    click('[data-button-flow-replace-step]');
    click('[role=menu][aria-label=更换动作] [data-menu-choice=printRecord]');
    window.printDraft = () => {
      const select = find('[name=buttonPrintTemplate]');
      return [select.value, select.getAttribute('aria-invalid'),
        select.closest('fieldset').querySelector('[data-button-flow-error]').innerText];
    };
  `);
  assert.deepEqual(await evaluate('return printDraft()'), ['', 'true', '请选择打印模板']);
  await evaluate("click('[data-button-flow-enable]')");
  assert.equal(await evaluate("return find('[data-button-flow-dialog]').open"), true);
  assert.deepEqual(await evaluate("set('[name=buttonPrintTemplate]', 'print_a'); return printDraft()"), ['print_a', null, '']);
  assert.deepEqual(await evaluate("set('[name=buttonPrintTemplate]', ''); return printDraft()"), ['', 'true', '请选择打印模板']);
  await evaluate("click('[data-button-flow-cancel]')");
  assert.equal(await evaluate("return JSON.parse(find('[name=buttonFlowDraft]').value).action.type"), 'updateRecord');
});

test('button delay can replace an action, keeps its seconds across reopen, and starts the background run', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push({ id:'record_button', title:'合成按钮', type:'button', buttonSettings:{
      label:'处理', color:'blue', successMessage:'', action:{ type:'updateRecord', fieldId:'amount', value:17 },
    } });
    window.delayRuns = [];
    window.mountDelay = () => reopen(true, { buttonDelays:{ start:async request=>{
      delayRuns.push(request);
      return { status:'waiting', stepNumber:2 };
    } } });
    await mountDelay();
    click('[data-action=field-edit][data-field-id=record_button]');
  `);
  await waitFor("find('[data-button-flow-open]:not([hidden])')");
  await evaluate(`
    click('[data-button-flow-open]');
    click('[data-button-flow-replace-step]');
  `);
  const option = '[role=menu][aria-label=更换动作] [data-menu-choice=delay]';
  assert.equal(await evaluate(`return find('${option}')?.textContent`), '延迟');
  await evaluate(`click('${option}')`);
  const seconds = '[name=buttonDelaySeconds]';
  assert.match(await evaluate("return find('[data-button-flow-pane=action] [data-button-flow-error]').textContent"), /设置延迟时长/);
  await evaluate(`set('${seconds}', '61'); click('[data-button-flow-enable]');`);
  assert.equal(await evaluate("return find('[data-button-flow-dialog]').open"), true);
  await evaluate(`set('${seconds}', '00018'); click('[data-button-flow-enable]')`);
  await waitFor("!find('[data-button-flow-dialog]')");
  await evaluate("find('[data-panel-form]').requestSubmit()");
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate("return sample.tables[0].fields.find(field=>field.id==='record_button').buttonSettings.action"),
    { type:'delay', seconds:18 });
  await evaluate("await mountDelay(); click('[data-record-row=a] [data-button-field-id=record_button]')");
  await waitFor("delayRuns.length === 1");
  assert.deepEqual(await evaluate('return delayRuns'), [{ tableId:'t', fieldId:'record_button', recordId:'a' }]);
  assert.deepEqual(await evaluate('return editor.getDocument().tables[0].records.map(record=>record.values.amount)'), [2, 5]);
});

test('a replacement global prompt validates its message before saving', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate("click('[data-action=field-add]')");
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`
    click('[data-field-type-toggle]'); click('[data-choose-type=button]');
    chooseButtonAction('updateRecord');
    click('[data-button-flow-replace-step]');
    click('[role=menu][aria-label=更换动作] [data-menu-choice=showGlobalPrompt]');
    window.promptError = () => {
      const input = find('[name=buttonPromptText]');
      return [input.getAttribute('aria-invalid'), input.closest('fieldset').querySelector('[data-button-flow-error]').innerText];
    };
  `);
  const error = '提示信息须为非空文本，最多 100 个字符';
  assert.deepEqual(await evaluate('return promptError()'), ['true', error]);
  assert.deepEqual(await evaluate("set('[name=buttonPromptText]', '  '); return promptError()"), ['true', error]);
  assert.deepEqual(await evaluate("set('[name=buttonPromptText]', '合成提示'); return promptError()"), [null, '']);
  await evaluate("click('[data-button-flow-enable]')");
  assert.deepEqual(await evaluate("return JSON.parse(find('[name=buttonFlowDraft]').value).action"),
    { type:'showGlobalPrompt', text:'合成提示' });
});

test('a print button saves only this table’s template and disables extra flow operations', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    const margins = { top:15, right:15, bottom:15, left:15 };
    sample.tables[0].printTemplates = [
      { id:'record_a', title:'记录样式一', fields:[{ fieldId:'title' }], orientation:'portrait', margins },
      { id:'record_b', title:'记录样式二', fields:[{ fieldId:'amount' }], orientation:'landscape', margins },
    ];
    sample.tables.push({ id:'archive', title:'归档表', fields:[{ id:'name', title:'名称', type:'text' }], records:[],
      views:[{ id:'archive_grid', title:'表格', type:'grid' }], printTemplates:[
        { id:'foreign', title:'其他表模板', fields:[{ fieldId:'name' }], orientation:'portrait', margins },
      ] });
    await reopen();
    click('[data-action=field-add]');
  `);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`
    click('[data-field-type-toggle]'); click('[data-choose-type=button]'); set('[name=title]','打印领料单');
    set('[name=buttonSuccessMessage]','普通动作的提示'); chooseButtonAction('printRecord');
  `);
  await waitFor("find('[name=buttonPrintTemplate]')");
  assert.deepEqual(await evaluate(`return [...find('[name=buttonPrintTemplate]').options].map(item => [item.value, item.textContent])`),
    [['', '请选择打印模板'], ['record_a', '记录样式一'], ['record_b', '记录样式二']]);
  assert.equal(await evaluate(`return [...document.querySelectorAll('[data-button-flow-dialog] .sd-button-flow-plus')].every(item => item.disabled)`), true);
  await evaluate(`click('[data-button-flow-step=trigger]')`);
  assert.equal(await evaluate(`return find('[data-button-flow-pane=trigger] [data-automation-condition-root]').hidden`), true);
  await evaluate(`click('[data-step-type=printRecord]'); set('[name=buttonPrintTemplate]','record_b'); click('[data-button-flow-enable]')`);
  await waitFor("!find('[data-button-flow-dialog]')");
  assert.equal(await evaluate(`return find('[name=buttonSuccessMessage]').disabled`), true);
  assert.match(await evaluate(`return find('[data-button-flow-open]').textContent`), /触发自定义打印/);
  await evaluate(`find('[data-panel-form]').requestSubmit()`);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate(`return sample.tables[0].fields.find(item=>item.type==='button').buttonSettings`),
    { label:'点击按钮', color:'teal', successMessage:'', action:{ type:'printRecord', templateId:'record_b' } });
  await evaluate(`
    await reopen();
    const field = sample.tables[0].fields.find(item=>item.type==='button');
    click('thead [data-action=field-edit][data-field-id='+field.id+']');
  `);
  await waitFor("find('[data-button-flow-open]:not([hidden])')");
  await evaluate(`click('[data-button-flow-open]')`);
  assert.equal(await evaluate(`return find('[name=buttonPrintTemplate]').value`), 'record_b');
  await evaluate(`click('[data-button-flow-step-menu]'); click('[data-menu-choice=delete]'); click('[data-button-flow-add-step]'); click('[data-menu-choice=updateRecord]');`);
  await evaluate(`click('[data-button-flow-add-step]')`);
  const printChoice = '[role=menu] [data-menu-choice=printRecord]';
  assert.equal(await evaluate(`return find('${printChoice}')?.getAttribute('aria-disabled')`), 'true');
  await evaluate(`click('${printChoice}')`);
  assert.equal(await evaluate(`return find('[role=menu] [role=status]')?.textContent`), '如需使用自定义打印，请删除其他操作');
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[data-step-type]')].map(step => step.dataset.stepType)`), ['updateRecord']);

  await evaluate(`
    click('[role=menu] [data-menu-choice=showGlobalPrompt]');
    click('[data-button-flow-step-row]:has([data-step-type=updateRecord]) [data-button-flow-replace-step]');
  `);
  assert.equal(await evaluate(`return find('${printChoice}')?.getAttribute('aria-disabled')`), 'true');
  await evaluate(`click('${printChoice}')`);
  assert.equal(await evaluate(`return find('[role=menu] [role=status]')?.textContent`), '如需使用自定义打印，请删除其他操作');
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[data-step-type]')].map(step => step.dataset.stepType)`),
    ['updateRecord', 'showGlobalPrompt']);
});

test('button modify scopes target a stable prior row, matching rows or all rows in another table', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width:375, height:850, deviceScaleFactor:1, mobile:false });
  await evaluate(`
    sample.tables.push({ id:'archive', title:'归档表', fields:[
      { id:'name', title:'归档内容', type:'text' }, { id:'quantity', title:'数量', type:'number' }, { id:'reviewed', title:'已复核', type:'checkbox' }
    ], records:[{id:'matched',values:{name:'待处理',quantity:3}},{id:'untouched',values:{name:'保留',quantity:0}}],
      views:[{id:'archive_grid',title:'表格',type:'grid',options:{}}] });
    await reopen(); click('[data-action=field-add]');
  `);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`
    window.action = selector => '[data-button-flow-pane=action]:not([hidden]) '+selector;
    window.addStep = type => { click('[data-button-flow-add-step]'); click('[data-menu-choice='+type+']'); };
    window.assign = (id,value) => { set(action('[name=buttonFieldId]'),id); set(action('[name=buttonTargetValue]'),value); };
    click('[data-field-type-toggle]'); click('[data-choose-type=button]'); set('[name=title]', '批量归档');
    chooseButtonAction('addRecord'); set(action('[name=buttonTargetTable]'), 'archive');
    click(action('[data-button-add-update]')); assign('name','新建记录'); addStep('updateRecord');
  `);
  assert.equal(await evaluate("return find(action('[name=buttonRecordScope]'))?.value"), 'trigger');
  await evaluate(`set(action('[name=buttonTargetTable]'), 'archive')`);
  assert.equal(await evaluate("return find(action('[name=buttonRecordScope]')).value"), '', 'a different target table requires an explicit scope');
  assert.equal(await evaluate("return Boolean(find(action('[name=buttonRecordScope] option[value=trigger]')))"), false);
  await evaluate(`
    const option = find(action('[name=buttonRecordScope] [data-source-step="2"]'));
    set(action('[name=buttonRecordScope]'), option.value); assign('name','归档新行');
    click('[data-button-flow-step-row]:has([data-step-type=addRecord]) [data-button-flow-step-menu]'); click('[data-menu-choice=down]');
    click('[data-button-flow-enable]');
  `);
  assert.equal(await evaluate("return find(action('[name=buttonRecordScope]')).hasAttribute('data-invalid-record-scope')"), true);
  assert.match(await evaluate("return find(action('[data-button-flow-error]')).textContent"), /前序|之前/);
  await evaluate(`
    click('[data-button-flow-step-row]:has([data-step-type=addRecord]) [data-button-flow-step-menu]'); click('[data-menu-choice=up]');
    addStep('updateRecord'); set(action('[name=buttonTargetTable]'), 'archive'); set(action('[name=buttonRecordScope]'), 'matching');
    click(action('[data-button-record-scope-conditions] [data-automation-conditions-open]'));
    set(action('[data-automation-condition-field]'), 'quantity'); set(action('[data-automation-condition-operator]'), 'gt');
    set(action('[data-automation-condition-value]'), '2'); assign('name','已筛选');
  `);
  if (process.env.WENSHU_BUTTON_SCOPE_SCREENSHOT) {
    const shot = await send('Page.captureScreenshot', { format:'png' });
    await writeFile(process.env.WENSHU_BUTTON_SCOPE_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  if (process.env.WENSHU_BUTTON_SCOPE_DESKTOP_SCREENSHOT) {
    await send('Emulation.setDeviceMetricsOverride', { width:1440, height:920, deviceScaleFactor:1, mobile:false });
    const shot = await send('Page.captureScreenshot', { format:'png' });
    await writeFile(process.env.WENSHU_BUTTON_SCOPE_DESKTOP_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await evaluate(`
    addStep('updateRecord'); set(action('[name=buttonTargetTable]'), 'archive'); set(action('[name=buttonRecordScope]'), 'all');
    set(action('[name=buttonFieldId]'), 'reviewed'); click(action('[name=buttonTargetValue]'));
    addStep('updateRecord'); set(action('[name=buttonFieldId]'), 'title'); click(action('[data-button-assignment-source]'));
  `);
  assert.deepEqual(await evaluate("return [...document.querySelectorAll('[data-button-source-step]')].map(item => item.dataset.buttonSourceStep)"), ['1','2','3']);
  await evaluate(`click('[data-button-source-step="3"]'); click('[data-button-source-field=name]'); click('[data-button-flow-enable]');`);
  await waitFor("!find('dialog[data-button-flow-dialog]')");
  await evaluate(`click('[data-button-flow-open]'); [...document.querySelectorAll('[data-step-type=updateRecord]')][1].click()`);
  assert.equal(await evaluate("return find(action('[name=buttonRecordScope]')).value"), 'matching');
  assert.equal(await evaluate("return find(action('[data-automation-condition-value]')).value"), '2');
  await evaluate(`click('[data-button-flow-cancel]'); find('[data-panel-form]').requestSubmit()`);
  await waitFor("!find('[data-panel-form]') || find('[data-panel-error]')?.textContent");
  assert.equal(await evaluate("return find('[data-panel-error]')?.textContent ?? ''"), '');
  assert.deepEqual(await evaluate(`return editor.getDocument().tables[0].fields.find(field=>field.type==='button').buttonSettings.action.steps.slice(1,4).map(step=>step.scope);`),
    [{type:'step',sourceStep:2}, {type:'matching',conditions:[{fieldId:'quantity',operator:'gt',value:2}]}, {type:'all'}]);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`click('[data-record-row=a] [data-smart-button]')`);
  await waitFor("persisted.length === 2 || find('[data-smart-status].has-error')");
  assert.equal(await evaluate('return persisted.length'), 2, await evaluate("return find('[data-smart-status]').textContent"));
  assert.equal(await evaluate('return persisted[1].tables[0].records[0].values.title'), '归档新行');
  assert.deepEqual(await evaluate('return persisted[1].tables[1].records.map(row=>[row.values.name,row.values.reviewed])'),
    [['已筛选',true],['保留',true],['归档新行',true]]);
  const buttonId = await evaluate("return editor.getDocument().tables[0].fields.find(field=>field.type==='button').id");
  await evaluate(`click('thead [data-action=field-edit][data-field-id="${buttonId}"]');`);
  await waitFor("find('[data-button-flow-open]')");
  const buttonAvailableAsOwnFilter = await evaluate(`
    click('[data-button-flow-open]');
    addStep('updateRecord'); set(action('[name=buttonRecordScope]'), 'matching');
    click(action('[data-button-record-scope-conditions] [data-automation-conditions-open]'));
    return [...find(action('[data-automation-condition-field]')).options].some(option => option.value === ${JSON.stringify(buttonId)});
  `);
  assert.equal(buttonAvailableAsOwnFilter, false, 'the chooser excludes the button itself when its own table is the target');
});

test('button Find configures projected fields and provides a stable record set to later Modify', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width:375, height:850, deviceScaleFactor:1, mobile:false });
  await evaluate(`
    sample.tables.push({ id:'archive', title:'归档表', fields:[
      { id:'name', title:'归档名称', type:'text' }, { id:'secret', title:'内部备注', type:'text' }, { id:'quantity', title:'数量', type:'number' }
    ], records:[{id:'matched',values:{name:'归档源',secret:'不会返回',quantity:3}},{id:'untouched',values:{name:'保留',quantity:0}}],
      views:[{id:'archive_grid',title:'表格',type:'grid',options:{}}] });
    await reopen(); click('[data-action=field-add]');
  `);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`click('[data-field-type-toggle]'); click('[data-choose-type=button]'); set('[name=title]', '查找归档');`);
  await evaluate(`
    window.action = selector => '[data-button-flow-pane=action]:not([hidden]) '+selector;
    window.addStep = type => { click('[data-button-flow-add-step]'); click('[data-menu-choice='+type+']'); };
    window.assign = (id,value) => { set(action('[name=buttonFieldId]'),id); set(action('[name=buttonTargetValue]'),value); };
    chooseButtonAction('findRecords'); set(action('[name=buttonTargetTable]'), 'archive');
    set(action('[name=buttonRecordScope]'), 'matching'); click(action('[data-automation-conditions-open]'));
    set(action('[data-automation-condition-field]'), 'quantity'); set(action('[data-automation-condition-operator]'), 'gt'); set(action('[data-automation-condition-value]'), '2');
    click(action('[data-button-find-fields-open]')); set(action('[data-button-find-search]'), '归档');
  `);
  assert.deepEqual(await evaluate("return [...document.querySelectorAll(action('[data-button-find-field]'))].map(field=>field.dataset.buttonFindField)"), ['name']);
  await evaluate(`
    click(action('[data-button-find-field=name]')); set(action('[data-button-find-search]'), '');
    click(action('[data-button-find-field=secret]')); click(action('[data-button-find-fields-open]'));
    click(action('[data-button-find-chip=secret] [data-button-find-remove]')); click(action('[data-button-find-on-empty][value=stop]'));
  `);
  if (process.env.WENSHU_BUTTON_FIND_SCREENSHOT) {
    const shot = await send('Page.captureScreenshot', { format:'png' });
    await writeFile(process.env.WENSHU_BUTTON_FIND_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  if (process.env.WENSHU_BUTTON_FIND_DESKTOP_SCREENSHOT) {
    await send('Emulation.setDeviceMetricsOverride', { width:1440, height:920, deviceScaleFactor:1, mobile:false });
    const shot = await send('Page.captureScreenshot', { format:'png' });
    await writeFile(process.env.WENSHU_BUTTON_FIND_DESKTOP_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await evaluate(`
    addStep('updateRecord'); set(action('[name=buttonTargetTable]'), 'archive');
    window.setFindScope = number => set(action('[name=buttonRecordScope]'),find(action('[name=buttonRecordScope] [data-source-step="'+number+'"]')).value);
    setFindScope(2); assign('name','已查找');
    click('[data-button-flow-step-row]:has([data-step-type=findRecords]) [data-button-flow-step-menu]'); click('[data-menu-choice=down]');
    click('[data-button-flow-enable]');
  `);
  assert.equal(await evaluate("return find(action('[name=buttonRecordScope]')).hasAttribute('data-invalid-record-scope')"), true);
  await evaluate(`
    click('[data-button-flow-step-row]:has([data-step-type=findRecords]) [data-button-flow-step-menu]'); click('[data-menu-choice=up]');
    click('[data-button-flow-insert-after=trigger]'); click('[data-menu-choice=updateRecord]'); assign('amount', '12');
    addStep('updateRecord'); set(action('[name=buttonFieldId]'), 'title'); click(action('[data-button-assignment-source]'));
  `);
  assert.deepEqual(await evaluate("return [...document.querySelectorAll('[data-button-source-step]')].map(item=>item.dataset.buttonSourceStep)"), ['1','2','3']);
  await evaluate(`click('[data-button-source-step="3"]')`);
  assert.deepEqual(await evaluate("return [...document.querySelectorAll('[data-button-source-field]')].map(item=>item.dataset.buttonSourceField)"), ['name']);
  await evaluate(`click('[data-button-source-field=name]'); click('[data-button-flow-enable]')`);
  await waitFor("!find('dialog[data-button-flow-dialog]')");
  await evaluate(`click('[data-button-flow-open]'); click('[data-step-type=findRecords]');`);
  assert.equal(await evaluate("return find(action('[data-button-find-on-empty]:checked')).value"), 'stop');
  assert.ok(await evaluate("return !!find(action('[data-button-find-chip=name]'))"));
  await evaluate(`
    addStep('findRecords');
  `);
  assert.equal(await evaluate("return find(action('[data-button-find-on-empty]:checked')).value"), 'continue');
  await evaluate(`
    click('[data-step-type=findRecords]');
  `);
  assert.equal(await evaluate("return find(action('[data-button-find-on-empty]:checked')).value"), 'stop', 'separate Find steps preserve their own empty mode');
  await evaluate(`
    click(action('[data-button-find-fields-open]')); click(action('[data-button-find-field=secret]'));
    click(action('[data-button-find-fields-open]')); click(action('[data-button-find-chip=name] [data-button-find-remove]'));
    click('[data-button-flow-step-row]:last-child [data-button-flow-step-menu]'); click('[data-menu-choice=delete]');
    click('[data-button-flow-enable]');
  `);
  assert.match(await evaluate("return find(action('[data-button-flow-error]')).textContent"), /引用字段/);
  assert.equal(await evaluate("return find(action('[data-button-assignment-token]')).hasAttribute('data-invalid-source')"), true);
  await evaluate(`click('[data-button-flow-cancel]'); find('[data-panel-form]').requestSubmit()`);
  await waitFor("!find('[data-panel-form]') || find('[data-panel-error]')?.textContent");
  assert.equal(await evaluate("return find('[data-panel-error]')?.textContent ?? ''"), '');
  assert.deepEqual(await evaluate(`return editor.getDocument().tables[0].fields.find(field=>field.type==='button').buttonSettings.action.steps.slice(1,3);`),
    [{type:'findRecords',tableId:'archive',scope:{type:'matching',conditions:[{fieldId:'quantity',operator:'gt',value:2}]},fieldIds:['name'],onEmpty:'stop'},
      {type:'updateRecord',tableId:'archive',scope:{type:'step',sourceStep:3},updates:[{fieldId:'name',value:'已查找'}]}]);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`click('[data-record-row=a] [data-smart-button]')`);
  await waitFor("persisted.length === 2 || find('[data-smart-status].has-error')");
  assert.equal(await evaluate('return persisted.length'), 2, await evaluate("return find('[data-smart-status]').textContent"));
  assert.equal(await evaluate('return persisted[1].tables[0].records[0].values.title'), '归档源');
  assert.deepEqual(await evaluate('return persisted[1].tables[1].records.map(row=>row.values.name)'), ['已查找','保留']);
});

test('button branch conditions select a previous Find result and track its identity through workflow edits', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    sample.tables.push({ id:'archive', title:'归档', fields:[
      { id:'name', title:'标题', type:'text' }, { id:'memo', title:'备注', type:'text' },
    ], records:[{ id:'existing', values:{ name:'第一条', memo:'' } }], views:[{ id:'archive_grid', title:'表格', type:'grid', options:{} }] });
    const condition = { fieldId:'title', operator:'notEmpty' };
    sample.tables[0].fields.push({ id:'flow_button', title:'登记', type:'button', buttonSettings:{
      label:'登记', color:'teal', successMessage:'已登记', action:{ type:'sequence', steps:[
        { type:'findRecords', tableId:'archive', scope:{ type:'matching', conditions:[{ fieldId:'name', operator:'eq', sourceFieldId:'title' }] },
          fieldIds:['memo'], onEmpty:'continue' },
        { type:'updateRecord', fieldId:'amount', value:12 },
        { type:'branch', branches:[
          { title:'有结果', conditions:[condition], steps:[{ type:'updateRecord', fieldId:'status', value:'完成' }] },
          { title:'无结果', conditions:[condition], steps:[{ type:'updateRecord', fieldId:'title', value:'待登记' }] },
        ] },
      ] },
    } });
    window.openButtonSettings = () => click('thead [data-action=field-edit][data-field-id=flow_button]');
    window.branchField = n => '[data-button-branch-config-item]:nth-child('+n+') [data-automation-condition-field]';
    window.branchOperator = n => '[data-button-branch-config-item]:nth-child('+n+') [data-automation-condition-operator]';
    window.findOption = n => [...find(branchField(n)).options].find(option=>option.textContent.includes('查找结果'));
    window.openBranch = () => { click('[data-button-flow-open]'); click('[data-step-type=branch]'); };
    window.savedBranches = () => editor.getDocument().tables[0].fields.find(field=>field.id==='flow_button').buttonSettings.action.steps.at(-1).branches;
    await reopen(); openButtonSettings();
  `);
  await waitFor(`find('[data-button-flow-open]:not([hidden])')`);
  await evaluate(`openBranch()`);
  assert.equal(await evaluate(`return findOption(1)?.textContent`), '第2步的查找结果');
  await evaluate(`
    for (const [index, op] of [[1,'notEmpty'],[2,'empty']]) {
      set(branchField(index),findOption(index).value); set(branchOperator(index),op);
    }
  `);
  assert.deepEqual(await evaluate(`return [...find(branchOperator(1)).options].map(({value,textContent})=>[value,textContent])`),
    [['empty','为空'],['notEmpty','不为空']]);
  await evaluate(`
    click('[data-button-flow-step-row]:has(> .sd-button-flow-step [data-step-type=findRecords]) [data-button-flow-step-menu]');
    click('[data-menu-choice=down]'); click('[data-step-type=branch]');
  `);
  assert.deepEqual(await evaluate(`return [1,2].map(index=>find(branchField(index)).selectedOptions[0].textContent)`),
    ['第3步的查找结果','第3步的查找结果']);
  await evaluate(`click('[data-button-flow-enable]');`);
  await waitFor(`!find('dialog[data-button-flow-dialog]')`);
  await evaluate(`find('[data-panel-form]').requestSubmit()`);
  await waitFor(`!find('[data-panel-form]')`);
  assert.deepEqual(await evaluate(`return savedBranches().map(branch=>branch.conditions)`),
    [[{ findStep:3, operator:'notEmpty' }],[{ findStep:3, operator:'empty' }]]);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`await reopen();
    window.runFlow = row => click('[data-record-row='+row+'] [data-smart-button][data-button-field-id=flow_button]');
    runFlow('a');
  `);
  await waitFor(`editor.getDocument().tables[0].records[0].values.status === '完成'`);
  await evaluate(`runFlow('b')`);
  await waitFor(`editor.getDocument().tables[0].records[1].values.title === '待登记'`);
  assert.deepEqual(await evaluate(`return editor.getDocument().tables[0].records.map(({values})=>[values.title,values.status,values.amount])`),
    [['第一条','完成',12],['待登记','完成',12]]);

  await evaluate(`openButtonSettings()`);
  await waitFor(`find('[data-button-flow-open]:not([hidden])')`);
  await evaluate(`openBranch()`);
  assert.deepEqual(await evaluate(`return [1,2].map(index=>[find(branchField(index)).selectedOptions[0].textContent,find(branchOperator(index)).value])`),
    [['第3步的查找结果','notEmpty'],['第3步的查找结果','empty']]);
  await evaluate(`
    click('[data-button-flow-step-row]:has(> .sd-button-flow-step [data-step-type=findRecords]) [data-button-flow-step-menu]');
    click('[data-menu-choice=delete]'); click('[data-step-type=branch]'); click('[data-button-flow-enable]');
  `);
  assert.equal(await evaluate(`return find(branchField(1)).getAttribute('aria-invalid')`), 'true');
  assert.match(await evaluate(`return find('[data-button-flow-pane=branch] [data-button-flow-error]').textContent`), /查找结果须来自/);
  await evaluate(`click('[data-button-flow-cancel]'); click('[data-panel-form] [data-action=panel-cancel]')`);
  assert.deepEqual(await evaluate(`return savedBranches().map(branch=>branch.conditions[0].findStep)`), [3,3]);
});

test('button reports an empty Find stopped one branch and saves the other steps', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    const conditions = [{ fieldId:'title', operator:'eq', value:'第一条' }];
    sample.tables[0].fields.push({ id:'flow_button', title:'处理', type:'button', buttonSettings:{
      label:'处理', color:'teal', successMessage:'已处理', action:{ type:'sequence', steps:[
        { type:'branch', branches:[
          { title:'需要查找', conditions, steps:[
            { type:'findRecords', tableId:'t', scope:{ type:'matching', conditions:[{ fieldId:'title', operator:'eq', value:'无对应记录' }] },
              fieldIds:['title'], onEmpty:'stop' },
            { type:'updateRecord', fieldId:'title', value:'不应执行' },
          ] },
          { title:'调整数量', conditions, steps:[{ type:'updateRecord', fieldId:'amount', value:12 }] },
        ] },
        { type:'updateRecord', fieldId:'status', value:'完成' },
      ] },
    } });
    await reopen();
    click('[data-record-row=a] [data-smart-button][data-button-field-id=flow_button]');
  `);
  await waitFor("find('[data-smart-status]').textContent.includes('未找到记录')");
  const result = await evaluate(`return { status:find('[data-smart-status]').textContent, saves:persisted.length,
    values:editor.getDocument().tables[0].records[0].values };`);
  assert.match(result.status, /未找到记录，已终止 1 条分支/);
  assert.match(result.status, /已保存.*已处理/);
  assert.equal(result.saves, 1);
  assert.deepEqual([result.values.title, result.values.amount, result.values.status], ['第一条', 12, '完成']);
});

test('button Add expands Find results into records that later Find and Modify can use', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    sample.tables.push({ id:'items', title:'采购来源', fields:[
      { id:'name', title:'内容', type:'text' }, { id:'kind', title:'类别', type:'text' }
    ], records:[{id:'header',values:{name:'订单甲',kind:'订单'}},{id:'item1',values:{name:'纸张',kind:'商品'}},
      {id:'item2',values:{name:'墨盒',kind:'商品'}}], views:[{id:'items_grid',title:'表格',type:'grid',options:{}}] });
    sample.tables.push({ id:'orders', title:'采购明细', fields:[
      { id:'order', title:'订单', type:'text' }, { id:'item', title:'商品', type:'text' },
      { id:'reviewed', title:'已复核', type:'checkbox' }, { id:'status', title:'状态', type:'text' },
      { id:'reviewer', title:'经办人', type:'contact', multipleContacts:false }
    ], records:[{id:'existing',values:{order:'原有订单',item:'原有商品'}}], views:[{id:'orders_grid',title:'表格',type:'grid',options:{}}] });
    await reopen(true, {actorContact:{id:'wps:'+'f'.repeat(64),name:'采购经办人'}}); click('[data-action=field-add]');
  `);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`
    window.action = selector => '[data-button-flow-pane=action]:not([hidden]) '+selector;
    window.addStep = type => { click('[data-button-flow-add-step]'); click('[data-menu-choice='+type+']'); };
    window.pickStep = number => click('[data-button-flow-step-row]:nth-child('+(number-1)+') [data-button-flow-step=action]');
    window.chooseScope = number => set(action('[name=buttonRecordScope]'),find(action('[name=buttonRecordScope] [data-source-step="'+number+'"]')).value);
    window.chooseSource = (row, number) => {
      click(action('[data-button-update]:nth-child('+row+') [data-button-assignment-source]'));
      click('[data-button-source-step="'+number+'"]'); click('[data-button-source-field=name]');
    };
    const project = id => {
      click(action('[data-button-find-fields-open]')); click(action('[data-button-find-field='+id+']'));
      click(action('[data-button-find-fields-open]'));
    };
    const findItems = kind => {
      set(action('[name=buttonTargetTable]'), 'items'); set(action('[name=buttonRecordScope]'), 'matching');
      click(action('[data-automation-conditions-open]')); set(action('[data-automation-condition-field]'), 'kind');
      set(action('[data-automation-condition-operator]'), 'eq'); set(action('[data-automation-condition-value]'), kind);
      project('name');
    };
    click('[data-field-type-toggle]'); click('[data-choose-type=button]'); set('[name=title]', '生成采购明细');
    chooseButtonAction('findRecords'); findItems('订单');
    addStep('findRecords'); findItems('商品');
    addStep('addRecord'); set(action('[name=buttonTargetTable]'), 'orders');
    click(action('[data-button-add-update]')); set(action('[data-button-update]:nth-child(1) [name=buttonFieldId]'), 'order');
    click(action('[data-button-add-update]')); set(action('[data-button-update]:nth-child(2) [name=buttonFieldId]'), 'item');
    click(action('[data-button-add-update]')); set(action('[data-button-update]:nth-child(3) [name=buttonFieldId]'), 'reviewer');
    if (!find(action('[data-button-update]:nth-child(3) [data-button-assignment-source]'))) throw Error('新增记录无法选择联系人为目标字段');
    click(action('[data-button-update]:nth-child(3) [data-button-assignment-source]')); click('[data-button-source-actor]');
    addStep('updateRecord'); set(action('[name=buttonTargetTable]'), 'orders'); chooseScope(4);
    set(action('[name=buttonFieldId]'), 'reviewed'); click(action('[name=buttonTargetValue]'));
    addStep('findRecords'); set(action('[name=buttonTargetTable]'), 'orders'); project('item');
  `);
  const availableScopes = () => evaluate("return [...document.querySelectorAll(action('[name=buttonRecordScope] [data-source-step]'))].map(option=>[option.dataset.sourceStep,option.textContent]);");
  assert.deepEqual(await availableScopes(), [['4','第4步新增的记录'],['5','第5步修改的记录']]);
  await evaluate(`pickStep(4); chooseSource(1,2); chooseSource(2,3); pickStep(6);`);
  assert.deepEqual(await availableScopes(), [['4','第4步新增的记录']], 'a bulk Modify does not offer a single record output');
  await evaluate(`
    chooseScope(4); pickStep(4);
    click(action('[data-button-update]:nth-child(1) [data-button-remove-source]'));
    click(action('[data-button-update]:nth-child(2) [data-button-remove-source]'));
    pickStep(6);
  `);
  assert.deepEqual(await availableScopes(), [['4','第4步新增的记录'],['5','第5步修改的记录']]);
  await evaluate(`
    pickStep(4); chooseSource(1,2); chooseSource(2,3); pickStep(6);
    addStep('updateRecord'); set(action('[name=buttonTargetTable]'), 'orders'); chooseScope(6);
    set(action('[name=buttonFieldId]'), 'order'); chooseSource(1,2);
    click(action('[data-button-add-update]'));
    set(action('[data-button-update]:nth-child(2) [name=buttonFieldId]'), 'status');
    set(action('[data-button-update]:nth-child(2) [name=buttonTargetValue]'), '已归档');
    click('[data-button-flow-enable]');
  `);
  await waitFor("!find('dialog[data-button-flow-dialog]')");
  await evaluate(`
    click('[data-button-flow-open]'); pickStep(4);
  `);
  assert.deepEqual(await evaluate("return [...document.querySelectorAll(action('[data-button-assignment-token]:not([hidden])'))].map(token=>token.dataset.sourceStep || token.querySelector('[data-button-assignment-label]').textContent);"), ['2','3','触发人']);
  await evaluate(`pickStep(6);`);
  assert.deepEqual(await availableScopes(), [['4','第4步新增的记录']]);
  await evaluate(`click('[data-button-flow-cancel]'); find('[data-panel-form]').requestSubmit();`);
  await waitFor("!find('[data-panel-form]') || find('[data-panel-error]')?.textContent");
  assert.equal(await evaluate("return find('[data-panel-error]')?.textContent ?? ''"), '');
  assert.deepEqual(await evaluate(`return editor.getDocument().tables[0].fields.find(field=>field.type==='button').buttonSettings.action.steps.slice(2);`), [
    {type:'addRecord',tableId:'orders',updates:[{fieldId:'order',sourceFieldId:'name',sourceStep:2},{fieldId:'item',sourceFieldId:'name',sourceStep:3},{fieldId:'reviewer',triggerActor:true}]},
    {type:'updateRecord',tableId:'orders',scope:{type:'step',sourceStep:4},updates:[{fieldId:'reviewed',value:true}]},
    {type:'findRecords',tableId:'orders',scope:{type:'step',sourceStep:4},fieldIds:['item'],onEmpty:'continue'},
    {type:'updateRecord',tableId:'orders',scope:{type:'step',sourceStep:6},updates:[{fieldId:'order',sourceFieldId:'name',sourceStep:2},{fieldId:'status',value:'已归档'}]},
  ]);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`click('[data-record-row=a] [data-smart-button]');`);
  await waitFor("persisted.length === 2 || find('[data-smart-status].has-error')");
  assert.equal(await evaluate('return persisted.length'), 2, await evaluate("return find('[data-smart-status]').textContent"));
  assert.deepEqual(await evaluate(`return persisted[1].tables[2].records.map(({values})=>[values.order,values.item,values.reviewed??null,values.status??null]);`),
    [['原有订单','原有商品',null,null],['订单甲','纸张',true,'已归档'],['订单甲','墨盒',true,'已归档']]);
  const actor = {id:`wps:${'f'.repeat(64)}`,name:'采购经办人'};
  assert.deepEqual(await evaluate('return persisted[1].tables[2].records.map(({values})=>values.reviewer)'), [null,[actor],[actor]]);
});

test('button Add composition derives its row count and evaluates each variable at that row', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    sample.tables[0].fields.push({ id:'compose_add', title:'组合新增', type:'button',
      buttonSettings:{ label:'组合新增', color:'teal', successMessage:'', action:{ type:'sequence', steps:[
        { type:'findRecords', tableId:'t', scope:{ type:'all' }, fieldIds:['title'], onEmpty:'continue' },
        { type:'addRecord', tableId:'t', count:3, updates:[{ fieldId:'title', value:'来源：' }] },
      ] } } });
    window.openComposedAdd = () => click('thead [data-action=field-edit][data-field-id=compose_add]');
    await reopen(); openComposedAdd();
  `);
  await waitFor("find('[data-button-flow-open]:not([hidden])')");
  await evaluate("click('[data-button-flow-open]'); click('[data-step-type=addRecord]'); click('[data-button-text-compose]')");
  assert.equal(await evaluate("return find('[name=buttonAddCount]').disabled"), false);
  await evaluate(`
    const appendVariable = step => {
      const slot = [...document.querySelectorAll('[data-button-text-input]')].at(-1);
      slot.focus(); slot.setSelectionRange(slot.value.length, slot.value.length);
      [...document.querySelectorAll('[data-button-text-variable]')].at(-1).click();
      click('[data-button-source-step="'+step+'"]'); click('[data-button-source-field=title]');
    };
    appendVariable(2);
    const last = [...document.querySelectorAll('[data-button-text-input]')].at(-1);
    last.value = ' / '; last.dispatchEvent(new Event('input', {bubbles:true}));
    appendVariable(1);
  `);
  assert.equal(await evaluate("return find('[name=buttonAddCount]').disabled && !find('[data-button-add-count-derived]').hidden"), true);
  await evaluate("click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit()");
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate("return await editor.save()"), true);
  await evaluate('await reopen(); openComposedAdd()');
  await waitFor("find('[data-button-flow-open]:not([hidden])')");
  await evaluate("click('[data-button-flow-open]'); click('[data-step-type=addRecord]')");
  assert.equal(await evaluate("return find('[name=buttonAddCount]').disabled"), true);
  assert.deepEqual(await evaluate("return sample.tables[0].fields.find(f=>f.id==='compose_add').buttonSettings.action.steps[1]"), {
    type:'addRecord', tableId:'t', updates:[{ fieldId:'title', textParts:[
      { value:'来源：' }, { sourceFieldId:'title', sourceStep:2 }, { value:' / ' }, { sourceFieldId:'title' },
    ] }],
  });
  await evaluate(`
    click('[data-button-flow-cancel]'); click('[data-action=panel-cancel]');
    click('[data-record-row=a] [data-smart-button][data-button-field-id=compose_add]');
  `);
  await waitFor("sample.tables[0].records.length === 4");
  assert.deepEqual(await evaluate("return sample.tables[0].records.slice(2).map(row=>row.values.title)"), [
    '来源：第一条 / 第一条', '来源：第二条 / ',
  ]);
});

test('button hyperlink settings keep separate text and address sources and write a usable link', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    sample.tables[0].fields.push({ id:'original', title:'原链接', type:'url' }, { id:'destination', title:'目标链接', type:'url' });
    sample.tables[0].records[0].values.original = { address:'https://example.com/linked', label:'原链接文字' };
    await reopen(); click('[data-action=field-add]');
  `);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`
    click('[data-field-type-toggle]'); click('[data-choose-type=button]'); set('[name=title]', '写入链接');
    chooseButtonAction('updateRecord');
  `);
  await waitFor("find('[name=buttonFieldId] option[value=destination]')");
  await evaluate(`
    set('[name=buttonFieldId]', 'destination');
    set('[data-button-hyperlink-part=label] input', '查看项目');
    click('[data-button-hyperlink-part=address] [data-button-assignment-source]');
    click('[data-button-source-step="1"]');
    click('[data-button-source-field=original][data-button-source-part=address]');
    click('[data-button-flow-enable]');
    find('[data-panel-form]').requestSubmit();
  `);
  await waitFor("find('[data-record-row=a] [data-smart-button]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`click('[data-record-row=a] [data-smart-button]')`);
  await waitFor('persisted.length === 2');
  assert.deepEqual(await evaluate('return persisted[1].tables[0].records[0].values.destination'), { address:'https://example.com/linked', label:'查看项目' });
  assert.equal(await evaluate(`return [...document.querySelectorAll('[data-record-row=a] a')]
    .some(link=>link.href==='https://example.com/linked' && link.textContent==='查看项目')`), true);
  await evaluate(`
    const id = sample.tables[0].fields.find(field => field.type === 'button').id;
    click('[data-action=field-edit][data-field-id='+id+']');
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate("click('[data-button-flow-open]')");
  await waitFor("find('[data-button-hyperlink-part=label] input')");
  assert.equal(await evaluate("return find('[data-button-hyperlink-part=label] input').value"), '查看项目');
  assert.match(await evaluate("return find('[data-button-hyperlink-part=address] [data-button-assignment-label]').textContent"), /第1步.*原链接.*超链接地址/);
  await evaluate(`
    set('[data-button-hyperlink-part=label] input', '');
    click('[data-button-flow-enable]');
    find('[data-panel-form]').requestSubmit();
  `);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`click('[data-record-row=a] [data-smart-button]')`);
  await waitFor('persisted.length === 4');
  assert.equal(await evaluate('return persisted[3].tables[0].records[0].values.destination'), 'https://example.com/linked');
});

test('button text composition inserts two variables at the caret and keeps them after reopening', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width:390, height:850, deviceScaleFactor:1, mobile:false });
  await evaluate(`
    sample.tables[0].records[0].values.title = '合成甲';
    sample.tables[0].fields.push({ id:'result', title:'结果', type:'longText' }, { id:'compose', title:'组合', type:'button',
      buttonSettings:{ label:'组合', color:'teal', successMessage:'', action:{ type:'sequence', steps:[
        { type:'findRecords', tableId:sample.tables[0].id, scope:{ type:'trigger' }, fieldIds:['title'], onEmpty:'continue' },
        { type:'updateRecord', fieldId:'result', value:'原值： / 后续：' },
      ] } } });
    window.openComposition = () => click('thead [data-action=field-edit][data-field-id=compose]');
    await reopen(); openComposition();
  `);
  await waitFor("find('[data-button-flow-open]:not([hidden])')");
  await evaluate("click('[data-button-flow-open]'); click('[data-step-type=updateRecord]'); click('[data-button-text-compose]')");
  await evaluate(`
    const first = find('[data-button-text-input]');
    first.focus(); first.setSelectionRange(3, 3);
    click('[data-button-text-variable]');
    click('[data-button-source-step="1"]'); click('[data-button-source-field=title]');
    const last = [...document.querySelectorAll('[data-button-text-input]')].at(-1);
    last.focus(); last.setSelectionRange(last.value.length, last.value.length);
    [...document.querySelectorAll('[data-button-text-variable]')].at(-1).click();
    click('[data-button-source-step="2"]'); click('[data-button-source-field=title]');
    click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit();
  `);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate(`return sample.tables[0].fields.find(field => field.id === 'compose')
    .buttonSettings.action.steps[1].updates[0].textParts`), [
    { value:'原值：' }, { sourceFieldId:'title' }, { value:' / 后续：' }, { sourceFieldId:'title', sourceStep:2 },
  ]);
  await evaluate('await reopen(); openComposition()');
  await waitFor("find('[data-button-flow-open]:not([hidden])')");
  await evaluate("click('[data-button-flow-open]'); click('[data-step-type=updateRecord]')");
  assert.equal(await evaluate("return document.querySelectorAll('[data-button-text-parts] [data-button-assignment-token]').length"), 2);
  await evaluate("document.querySelectorAll('[data-button-text-parts] [data-button-remove-source]')[0].click()");
  assert.equal(await evaluate("return find('[data-button-text-input]').value"), '原值： / 后续：');
  await evaluate(`
    click('[data-button-flow-cancel]'); click('[data-action=panel-cancel]');
    click('[data-record-row=a] [data-smart-button][data-button-field-id=compose]');
  `);
  await waitFor("sample.tables[0].records[0].values.result === '原值：合成甲 / 后续：合成甲'");
  assert.equal(await evaluate("return sample.tables[0].records[1].values.result ?? null"), null);
});

test('a button can save and reopen a clear hyperlink action before removing just the clicked row link', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push({id:'destination',title:'下载地址',type:'url'}, {id:'required_link',title:'必填链接',type:'url',required:true}, {
      id:'export_button', title:'准备导出', type:'button', buttonSettings:{
        label:'准备导出', color:'teal', successMessage:'',
        action:{ type:'updateRecord', updates:[{fieldId:'destination',hyperlink:{
          label:{value:'新文件'},address:{value:'https://example.com/new'},
        }}] },
      },
    });
    table.records[0].values.destination={address:'https://example.com/old',label:'旧文件'};
    table.records[1].values.destination='https://example.com/other';
    for (const record of table.records) record.values.required_link='https://example.com/required';
    await reopen();
    window.openExportButton=()=>{ click('thead [data-action=field-edit][data-field-id=export_button]'); };
    openExportButton();
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate("click('[data-button-flow-open]')");
  await waitFor("find('[data-button-hyperlink-part=address] input')");
  assert.equal(await evaluate("return find('[data-button-clear-hyperlink]')?.checked"), false);
  await evaluate("set('[name=buttonFieldId]', 'required_link')");
  assert.deepEqual(await evaluate("const clear=find('[data-button-clear-hyperlink]'); return [clear.disabled, clear.checked]"), [true, false]);
  await evaluate("set('[name=buttonFieldId]', 'destination')");
  await evaluate(`
    set('[data-button-hyperlink-part=address] input','incomplete draft');
    click('[data-button-clear-hyperlink]');
  `);
  assert.equal(await evaluate("return find('[data-button-hyperlink-part=address] input').matches(':disabled')"), true);
  await evaluate("click('[data-button-clear-hyperlink]')");
  assert.equal(await evaluate("return find('[data-button-hyperlink-part=address] input').value"), 'incomplete draft');
  await evaluate("click('[data-button-clear-hyperlink]'); click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit()");
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate("return sample.tables[0].fields.find(field=>field.id==='export_button').buttonSettings.action"),
    { type:'updateRecord', fieldId:'destination', value:null });
  assert.equal(await evaluate("return sample.tables[0].records[0].values.destination.address"), 'https://example.com/old');

  await evaluate("await reopen(); openExportButton()");
  await waitFor("find('[data-button-flow-open]')");
  await evaluate("click('[data-button-flow-open]')");
  await waitFor("find('[data-button-clear-hyperlink]:checked')");
  await evaluate("click('[data-button-flow-cancel]'); click('[data-panel-form] [data-action=panel-cancel]')");
  await evaluate("click('[data-smart-button][data-button-field-id=export_button][data-record-id=a]')");
  await waitFor('persisted.length === 2');
  await evaluate('await reopen()');
  assert.deepEqual(await evaluate('return sample.tables[0].records.map(record=>record.values.destination)'),
    [null, 'https://example.com/other']);
  assert.equal(await evaluate("return [...document.querySelectorAll('[data-record-row=a] a')].some(link=>link.href==='https://example.com/old')"), false);
});

test('button matching conditions pick compatible trigger and earlier projected fields and keep stable references', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor, send } = await loadEditor(t);
  await send('Emulation.setDeviceMetricsOverride', { width:375, height:850, deviceScaleFactor:1, mobile:false });
  await evaluate(`
    sample.tables.push({ id:'archive', title:'归档表', fields:[
      {id:'name',title:'名称',type:'text'}, {id:'qty',title:'数量',type:'number'}, {id:'secret',title:'内部数量',type:'number'}, {id:'marked',title:'已处理',type:'checkbox'}
    ], records:[{id:'first',values:{name:'第一条',qty:7}},{id:'similar',values:{name:'旁行',qty:7}},{id:'other',values:{name:'第二条',qty:8}}],
      views:[{id:'archive_grid',title:'表格',type:'grid',options:{}}] });
    await reopen(); click('[data-action=field-add]');
  `);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`
    window.action = selector => '[data-button-flow-pane=action]:not([hidden]) '+selector;
    window.addStep = type => { click('[data-button-flow-add-step]'); click('[data-menu-choice='+type+']'); };
    window.match = field => {
      set(action('[name=buttonTargetTable]'), 'archive'); set(action('[name=buttonRecordScope]'), 'matching');
      click(action('[data-automation-conditions-open]')); set(action('[data-automation-condition-field]'), field);
    };
    click('[data-field-type-toggle]'); click('[data-choose-type=button]'); set('[name=title]', '按动态条件处理');
    chooseButtonAction('findRecords'); match('name');
  `);
  assert.ok(await evaluate("return !!find(action('[data-button-scope-source]'))"), 'matching conditions offer a right operand source picker');
  await evaluate(`click(action('[data-button-scope-source]')); click('[data-button-source-step="1"]')`);
  assert.equal(await evaluate("return Boolean(find('[data-button-source-field=amount]'))"), false, 'number fields cannot serve as the text condition source');
  await evaluate(`click('[data-button-source-field=title]');
    click(action('[data-button-find-fields-open]')); click(action('[data-button-find-field=qty]')); click(action('[data-button-find-fields-open]'));
    addStep('updateRecord'); match('qty'); click(action('[data-button-scope-source]')); click('[data-button-source-step="2"]');`);
  assert.deepEqual(await evaluate("return [...document.querySelectorAll('[data-button-source-field]')].map(item=>item.dataset.buttonSourceField)"), ['qty']);
  await evaluate(`click('[data-button-source-field=qty]');
    set(action('[name=buttonFieldId]'), 'marked'); click(action('[name=buttonTargetValue]'));`);
  if (process.env.WENSHU_BUTTON_DYNAMIC_SCOPE_SCREENSHOT) {
    const shot = await send('Page.captureScreenshot', { format:'png' });
    await writeFile(process.env.WENSHU_BUTTON_DYNAMIC_SCOPE_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await send('Emulation.setDeviceMetricsOverride', { width:1440, height:920, deviceScaleFactor:1, mobile:false });
  assert.ok(await evaluate(`const label = find(action('[data-button-condition-source-token] [data-button-assignment-label]')); return label.scrollWidth <= label.clientWidth + 1;`), 'the condition displays both the step and field name');
  if (process.env.WENSHU_BUTTON_DYNAMIC_SCOPE_DESKTOP_SCREENSHOT) {
    const shot = await send('Page.captureScreenshot', { format:'png' });
    await writeFile(process.env.WENSHU_BUTTON_DYNAMIC_SCOPE_DESKTOP_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await evaluate(`
    window.moveFind = direction => { click('[data-button-flow-step-row]:has([data-step-type=findRecords]) [data-button-flow-step-menu]'); click('[data-menu-choice='+direction+']'); };
    moveFind('down'); click('[data-button-flow-enable]');
  `);
  assert.equal(await evaluate("return find(action('[data-button-condition-source-token]')).hasAttribute('data-invalid-source')"), true);
  assert.match(await evaluate("return find(action('[data-button-flow-error]')).textContent"), /之前/);
  await evaluate(`
    moveFind('up'); click('[data-button-flow-insert-after=trigger]'); click('[data-menu-choice=updateRecord]');
    set(action('[name=buttonFieldId]'), 'amount'); set(action('[name=buttonTargetValue]'), '12'); click('[data-button-flow-enable]');
  `);
  await waitFor("!find('dialog[data-button-flow-dialog]')");
  await evaluate(`click('[data-button-flow-open]'); [...document.querySelectorAll('[data-button-flow-step=action]')].at(-1).click()`);
  assert.equal(await evaluate("return find(action('[data-button-condition-source-token]')).dataset.sourceStep"), '3');
  await evaluate(`click(action('[data-button-condition-source-token] [data-button-remove-source]')); set(action('[data-automation-condition-value]'), '3');
    click(action('[data-button-scope-source]')); click('[data-button-source-step="3"]'); click('[data-button-source-field=qty]');
    click(action('[data-button-condition-source-token] [data-button-remove-source]'));`);
  assert.equal(await evaluate("return find(action('[data-automation-condition-value]')).value"), '3');
  await evaluate(`click(action('[data-button-scope-source]')); click('[data-button-source-step="3"]'); click('[data-button-source-field=qty]');
    set(action('[data-automation-condition-field]'), 'marked')`);
  assert.equal(await evaluate("return find(action('[data-button-condition-source-token]')).hidden"), true, 'changing the left field removes the old source');
  await evaluate(`set(action('[data-automation-condition-field]'), 'qty');
    click(action('[data-button-scope-source]')); click('[data-button-source-step="3"]'); click('[data-button-source-field=qty]');`);
  await evaluate(`set(action('[data-automation-condition-operator]'), 'empty')`);
  assert.equal(await evaluate("return Boolean(find(action(':is([data-button-scope-source],[data-button-condition-source-token])')))"), false);
  await evaluate(`set(action('[data-automation-condition-operator]'), 'eq')`);
  assert.equal(await evaluate("return find(action('[data-button-condition-source-token]')).hidden"), true);
  await evaluate(`click('[data-button-flow-cancel]'); find('[data-panel-form]').requestSubmit();`);
  await waitFor("!find('[data-panel-form]') || find('[data-panel-error]')?.textContent");
  assert.equal(await evaluate("return find('[data-panel-error]')?.textContent ?? ''"), '');
  assert.deepEqual(await evaluate(`return editor.getDocument().tables[0].fields.find(field=>field.type==='button').buttonSettings.action.steps.slice(1).map(step=>step.scope.conditions);`),
    [[{fieldId:'name',operator:'eq',sourceFieldId:'title'}], [{fieldId:'qty',operator:'eq',sourceFieldId:'qty',sourceStep:3}]]);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`click('[data-record-row=a] [data-smart-button]')`);
  await waitFor("persisted.length === 2 || find('[data-smart-status].has-error')");
  assert.equal(await evaluate('return persisted.length'), 2, await evaluate("return find('[data-smart-status]').textContent"));
  assert.deepEqual(await evaluate("return persisted[1].tables[1].records.map(row=>row.values.marked ?? false)"), [true,true,false]);
});

test('button global prompt saves plain text, respects both condition levels and runs without a write', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  const promptText = '<strong>请检查</strong> & 确认';
  await evaluate(`
    sample.tables[0].fields.push({ id:'prompt', title:'提示', type:'button' });
    sample.tables[0].records.push({ id:'c', values:{ title:'触发不符', amount:0 } },
      { id:'d', values:{ title:'部分步骤条件符合', amount:2 } });
    await reopen();
    window.editPrompt = () => click('thead [data-action=field-edit][data-field-id=prompt]');
    window.promptPane = '[data-button-flow-pane=action]:not([hidden])';
    window.promptText = promptPane + ' [name=buttonPromptText]';
    window.promptTrigger = '[data-button-flow-pane=trigger]';
    window.promptMessages = () => [...document.querySelectorAll('[data-button-prompt-message]')];
    window.runPrompt = id => click('[data-record-row='+id+'] [data-smart-button][data-button-field-id=prompt]');
    window.addPromptCondition = (pane, fieldId, operator, value) => {
      const suffix = selector => pane+' '+selector;
      const launcher = find(suffix('[data-automation-conditions-open]'));
      const rows = () => [...document.querySelectorAll(suffix('[data-automation-condition]'))];
      const count = rows().length;
      if (!launcher.hidden) launcher.click();
      if (rows().length === count) click(suffix('[data-automation-condition-add]'));
      const row = suffix('[data-automation-condition]:nth-child('+(count+1)+') ');
      set(row+'[data-automation-condition-field]', fieldId);
      set(row+'[data-automation-condition-operator]', operator);
      set(row+'[data-automation-condition-value]', value);
    };
    editPrompt();
  `);
  await waitFor("find('[data-button-flow-choice]')");
  await evaluate(`chooseButtonAction('showGlobalPrompt');`);
  await waitFor('find(promptText)');
  assert.equal(await evaluate('return find(promptText).maxLength'), 100);
  await evaluate(`click('[data-button-flow-enable]');`);
  assert.match(await evaluate(`return find(promptPane+' [data-button-flow-error]').textContent`), /提示信息|填写/);
  assert.equal(await evaluate(`return persisted.length`), 0);
  for (const invalid of [' \t\n ', '字'.repeat(101)]) {
    await evaluate(`
      set(promptText, ${JSON.stringify(invalid)});
      click('[data-button-flow-step=trigger]');
      click('[data-button-flow-enable]');
    `);
    assert.deepEqual(await evaluate(`return [find('[data-button-flow-dialog]').open, document.activeElement === find(promptText), persisted.length]`),
      [true, true, 0], `invalid prompt remains visible and focused (${invalid.length} characters)`);
    assert.match(await evaluate(`return find(promptPane+' [data-button-flow-error]').textContent`), /提示信息|提示内容|填写/);
  }
  await evaluate(`
    set(promptText, ${JSON.stringify(promptText)});
    addPromptCondition(promptPane, 'amount', 'lt', '4');
    addPromptCondition(promptPane, 'title', 'eq', '第一条');
    click('[data-button-flow-step=trigger]');
    addPromptCondition(promptTrigger, 'amount', 'gt', '1');
    click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit();
  `);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  const expectedAction = { type:'showGlobalPrompt', text:promptText,
    conditions:[{ fieldId:'amount', operator:'lt', value:4 }, { fieldId:'title', operator:'eq', value:'第一条' }] };
  assert.deepEqual(await evaluate(`
    const { action, conditions } = persisted[0].tables[0].fields.find(field => field.id === 'prompt').buttonSettings;
    return { action, conditions };
  `), { action:expectedAction, conditions:[{ fieldId:'amount', operator:'gt', value:1 }] });

  await evaluate(`await reopen(); editPrompt();`);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`click('[data-button-flow-open]');`);
  assert.deepEqual(await evaluate(`return [find(promptText).value, document.querySelectorAll(promptPane+' [data-automation-condition]').length]`),
    [promptText, 2]);
  await evaluate(`set(promptText, '权限撤回时的草稿'); editor.setEditable(false); showReader();`);
  await waitFor("!find('[data-button-flow-dialog]')");
  await evaluate(`click('#app [data-record-row=a] [data-smart-button]');`);
  assert.deepEqual(await evaluate(`return [find('#app [data-smart-button]').disabled, find('#reader [data-smart-button]').disabled,
    promptMessages().length, persisted.length]`), [true, true, 0, 1]);
  await evaluate(`await reopen(true, { actorContact:{ id:'wps:'+'a'.repeat(64), name:'第一个登录者' } }); runPrompt('c');`);
  assert.match(await evaluate(`return find('[data-smart-status]').textContent`), /未符合/);
  for (const id of ['b', 'd']) {
    await evaluate(`runPrompt('${id}');`);
    assert.equal(await evaluate('return promptMessages().length'), 0);
  }
  await evaluate(`runPrompt('a');`);
  await waitFor('promptMessages().length === 1');
  assert.deepEqual(await evaluate(`
    const [message] = promptMessages();
    return [message.textContent, Boolean(message.querySelector('strong')), Boolean(message.closest('[data-button-prompt-notice]')), persisted.length];
  `), [promptText, false, true, 1]);
  assert.deepEqual(await evaluate(`return editor.getDocument().tables[0].records`),
    await evaluate('return persisted[0].tables[0].records'));
  await evaluate(`editor.setActorContact({ id:'wps:'+'d'.repeat(64), name:'第二个登录者' });`);
  assert.equal(await evaluate('return promptMessages().length'), 0, 'account changes clear visible prompts');
  await evaluate(`await reopen(); runPrompt('a');`);
  await waitFor('promptMessages().length === 1');
  await evaluate(`editor.setActor('另一个本地编辑者');`);
  assert.equal(await evaluate('return promptMessages().length'), 0, 'local actor changes clear visible prompts');
});

test('button global prompt in a mixed flow appears in order after a confirmed write', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    sample.tables[0].fields.push({ id:'mixed', title:'更新并提示', type:'button' });
    window.mixedSaves = [];
    window.openMixed = () => reopen(true, { async onSave(value) {
      mixedSaves.push(value);
      if (window.delayMixed) await new Promise(resolve => { window.confirmMixed = resolve; });
      if (window.rejectMixed) throw Error('服务器版本冲突');
      persisted.push(value);
      window.sample = value;
    } });
    window.editMixed = () => click('thead [data-action=field-edit][data-field-id=mixed]');
    window.mixedPane = selector => '[data-button-flow-pane=action]:not([hidden]) '+selector;
    window.addMixedStep = type => { click('[data-button-flow-add-step]'); click('[data-menu-choice='+type+']'); };
    window.runMixed = id => click('[data-record-row='+id+'] [data-smart-button][data-button-field-id=mixed]');
    window.mixedMessages = () => [...document.querySelectorAll('[data-button-prompt-message]')].map(node => node.textContent);
    await openMixed(); editMixed();
  `);
  await waitFor("find('[data-button-flow-choice]')");
  await evaluate(`chooseButtonAction('showGlobalPrompt');`);
  await waitFor(`find(mixedPane('[name=buttonPromptText]'))`);
  await evaluate(`
    set(mixedPane('[name=buttonPromptText]'), '开始处理');
    addMixedStep('updateRecord');
    set(mixedPane('[name=buttonFieldId]'), 'amount');
    set(mixedPane('[name=buttonTargetValue]'), '19');
    addMixedStep('showGlobalPrompt');
    set(mixedPane('[name=buttonPromptText]'), '处理完成');
    click('[data-button-flow-enable]'); find('[data-panel-form]').requestSubmit();
  `);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate(`
    const action = persisted[0].tables[0].fields.find(field => field.id === 'mixed').buttonSettings.action;
    return [action.type, action.steps.map(step => [step.type, step.text ?? null])];
  `), ['sequence', [['showGlobalPrompt', '开始处理'], ['updateRecord', null], ['showGlobalPrompt', '处理完成']]]);

  await evaluate(`await openMixed(); window.rejectMixed = true; runMixed('b');`);
  await waitFor("find('[data-smart-status]').textContent.includes('服务器版本冲突')");
  assert.deepEqual(await evaluate(`return [mixedMessages(), mixedSaves.length, persisted.length, sample.tables[0].records[1].values.amount]`),
    [[], 2, 1, 5]);
  await evaluate(`window.rejectMixed = false; await openMixed(); editMixed();`);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`click('[data-button-flow-open]');`);
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[name=buttonPromptText]')].map(input => input.value)`),
    ['开始处理', '处理完成']);
  await evaluate(`
    click('[data-button-flow-cancel]'); click('[data-action=panel-cancel]');
    window.delayMixed = true; runMixed('a'); runMixed('a');
  `);
  await waitFor(`typeof window.confirmMixed === 'function'`);
  assert.deepEqual(await evaluate(`return [mixedMessages(), mixedSaves.length, persisted.length, sample.tables[0].records[0].values.amount]`),
    [[], 3, 1, 2]);
  await evaluate(`window.delayMixed = false; confirmMixed();`);
  await waitFor('persisted.length === 2 && mixedMessages().length === 2');
  assert.deepEqual(await evaluate(`return [mixedMessages(), mixedSaves.length, sample.tables[0].records.map(row => row.values.amount)]`),
    [['开始处理', '处理完成'], 3, [19, 5]]);
});

test('button settings update multiple fields, confirm saves once and support local drafts', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    window.notice = () => find('[data-smart-status]').textContent;
    window.run = id => click('[data-record-row='+id+'] [data-smart-button]');
    sample.tables[0].records[1].values.status = '待办';
    sample.tables[0].records.push({ id: 'c', values: { title: '第三条', status: '待办' } });
    window.saves = [];
    await reopen(true, { async onSave(value) {
      saves.push(value);
      if (window.delay) await new Promise(resolve => { window.confirmSave = resolve; });
      if (window.reject) throw Error('服务器版本冲突');
      window.sample = value;
    } });
    click('[data-action=field-add]');
  `);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`click('[data-field-type-toggle]'); click('[data-choose-type=button]');
    set('[data-panel-form] [name=title]', '操作');
    chooseButtonAction('updateRecord'); set('[name=buttonFieldId]', 'status'); set('[name=buttonTargetValue]', '完成');
  `);
  await waitFor("find('[data-button-add-update]')");
  await evaluate(`click('[data-button-add-update]'); click('[data-button-update]:nth-child(2) [data-button-remove-update]');`);
  assert.equal(await evaluate("return document.querySelectorAll('[data-button-update]').length"), 1);
  await evaluate(`click('[data-button-add-update]')`);
  assert.equal(await evaluate(`return find('[data-button-update]:nth-child(2) [name=buttonFieldId] option[value=status]').disabled;`), true);
  await evaluate(`
    set('[data-button-update]:nth-child(2) [name=buttonFieldId]', 'amount');
    set('[data-button-update]:nth-child(2) [name=buttonTargetValue]', '8');
    click('[data-button-flow-enable]');
    set('[name=buttonLabel]', '标记完成'); click('[data-button-color-choice=green]'); set('[name=buttonSuccessMessage]', '已处理');
    find('[data-panel-form]').requestSubmit();`);
  await waitFor("find('[data-record-row=a] [data-smart-button]')");
  assert.equal(await evaluate("return find('[data-record-row=a] [data-smart-button]').dataset.buttonColor"), 'green');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate("return saves[0].tables[0].fields.find(field => field.type === 'button').buttonSettings.action"), {
    type: 'updateRecord', updates: [{ fieldId: 'status', value: '完成' }, { fieldId: 'amount', value: 8 }],
  });
  await evaluate("window.delay = true; run('a'); run('a')");
  await waitFor('window.confirmSave');
  assert.equal(await evaluate('return saves.length'), 2);
  assert.match(await evaluate('return notice()'), /正在保存/);
  assert.doesNotMatch(await evaluate('return notice()'), /已处理/);
  await evaluate("click('[data-select-view=gallery]')");
  await waitFor("find('[data-card-record=a] [data-smart-button]')?.disabled");
  await evaluate('window.delay = false; confirmSave()');
  await waitFor("notice().includes('已处理')");
  assert.match(await evaluate('return notice()'), /第一条.*已保存.*已处理/);
  assert.deepEqual(await evaluate("return sample.tables[0].records.map(record => record.values.status)"), ['完成', '待办', '待办']);
  assert.deepEqual(await evaluate("return sample.tables[0].records.map(record => record.values.amount)"), [8, 5, null]);
  await evaluate("click('[data-select-view=grid]')");
  await waitFor("find('[data-record-row=a] [data-smart-button]')");
  await evaluate(`
    const id = sample.tables[0].fields.find(field => field.type === 'button').id;
    click('thead [data-action=field-edit][data-field-id='+id+']');
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`click('[data-button-flow-open]')`);
  await waitFor("find('[data-button-update]:nth-child(2) [name=buttonTargetValue]')");
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[data-button-update]')].map(row => [row.querySelector('[name=buttonFieldId]').value, row.querySelector('[name=buttonTargetValue]').value])`), [['status', '完成'], ['amount', '8']]);
  await evaluate(`click('[data-button-flow-cancel]'); click('[data-panel-form] [data-action=panel-cancel]');`);
  await evaluate("run('a')");
  assert.match(await evaluate('return notice()'), /第一条.*当前值已符合/);
  assert.equal(await evaluate('return saves.length'), 2);

  await evaluate("set('[data-cell-record=b][data-cell-field=title]', '第二条草稿'); run('b')");
  assert.match(await evaluate('return notice()'), /第二条.*本地草稿/);
  assert.equal(await evaluate('return saves.length'), 2);
  assert.equal(await evaluate("return editor.getDocument().tables[0].records[1].values.status"), '完成');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate('return saves.at(-1).tables[0].records[1].values.title'), '第二条草稿');

  await evaluate("click('[data-select-view=form]')");
  await waitFor("find('[data-record-form]')");
  assert.equal(await evaluate("return !!find('[data-record-form] [data-smart-button]')"), false);
  await evaluate("click('[data-select-view=grid]')");
  await waitFor("find('[data-record-row=c]')");
  await evaluate("click('[data-record-row=c] [data-action=record-menu]'); click('[data-panel-form] [data-action=record-detail]')");
  await waitFor("find('.sd-record-detail [data-smart-button]')");
  await evaluate("window.reject = true; click('.sd-record-detail [data-smart-button]')");
  await waitFor("notice().includes('服务器版本冲突')");
  assert.doesNotMatch(await evaluate('return notice()'), /已处理/);
  assert.equal(await evaluate('return sample.tables[0].records[2].values.status'), '待办');
  assert.equal(await evaluate('return editor.getDocument().tables[0].records[2].values.status'), '完成');
  await evaluate("run('c')");
  assert.match(await evaluate('return notice()'), /第三条.*草稿值.*保存后生效/);
  await evaluate("editor.setEditable(false); showReader()");
  assert.equal(await evaluate("return find('#app [data-record-row=a] [data-smart-button]').disabled"), true);
  assert.equal(await evaluate("return find('#reader [data-record-row=a] [data-smart-button]').disabled"), true);
});

test('button settings preserve untouched values and keep edited drafts across target switches', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    sample.tables[0].fields.push(
      { id: 'checked', title: '确认', type: 'checkbox' },
      { id: 'tags', title: '标签', type: 'multiSelect', options: ['甲', '乙', '丙'] },
      { id: 'note', title: '备注', type: 'longText' },
      { id: 'button', title: '操作', type: 'button', buttonSettings: {
        label: '应用', color: 'blue', successMessage: '', action: { type: 'updateRecord', updates: [
          { fieldId: 'checked', value: null }, { fieldId: 'tags', value: ['乙', '甲'] }, { fieldId: 'note', value: '\\n第一行' },
        ] },
      } },
    );
    await reopen();
    window.openButton = () => click('thead [data-action=field-edit][data-field-id=button]');
    window.rowControl = (index, name) => '[data-button-update]:nth-child('+ index +') [name='+ name +']';
    window.switchAwayAndBack = (index, alternate, original) => {
      set(rowControl(index, 'buttonFieldId'), alternate);
      set(rowControl(index, 'buttonFieldId'), original);
    };
    openButton();
  `);
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`click('[data-button-flow-open]')`);
  await waitFor("find('[data-button-update]:nth-child(3) [name=buttonTargetValue]')");
  await evaluate(`
    switchAwayAndBack(1, 'amount', 'checked');
    switchAwayAndBack(2, 'status', 'tags');
    switchAwayAndBack(3, 'title', 'note');
    click('[data-button-flow-enable]');
    set('[name=buttonLabel]', '应用设置');
    find('[data-panel-form]').requestSubmit();
  `);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  const persistedUpdates = "return persisted.at(-1).tables[0].fields.find(field => field.id === 'button').buttonSettings.action.updates";
  assert.deepEqual(await evaluate(persistedUpdates), [
    { fieldId: 'checked', value: null }, { fieldId: 'tags', value: ['乙', '甲'] }, { fieldId: 'note', value: '\n第一行' },
  ]);

  await evaluate('openButton()');
  await waitFor("find('[data-button-flow-open]')");
  await evaluate(`click('[data-button-flow-open]')`);
  await waitFor("find('[data-button-update]:nth-child(3) [name=buttonTargetValue]')");
  assert.equal(await evaluate("return find(rowControl(3, 'buttonTargetValue')).value"), '\n第一行');
  await evaluate(`
    click(rowControl(1, 'buttonTargetValue'));
    switchAwayAndBack(1, 'amount', 'checked');
    set(rowControl(3, 'buttonTargetValue'), '\\n第二行');
    switchAwayAndBack(3, 'title', 'note');
    click('[data-button-flow-enable]');
    find('[data-panel-form]').requestSubmit();
  `);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate(persistedUpdates), [
    { fieldId: 'checked', value: true }, { fieldId: 'tags', value: ['乙', '甲'] }, { fieldId: 'note', value: '\n第二行' },
  ]);
});

test('an invalid literal stays in the flow editor and does not block confirmation after cancel', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, waitFor } = await loadEditor(t);
  await evaluate(`
    sample.tables[0].fields.push({ id: 'email', title: '邮箱', type: 'email' });
    await reopen();
    window.configureInvalidEmail = (title) => {
      click('[data-field-type-toggle]'); click('[data-choose-type=button]');
      set('[data-panel-form] [name=title]', title);
      chooseButtonAction('updateRecord'); set('[name=buttonFieldId]', 'email');
      set('[name=buttonTargetValue]', 'invalid-email');
    };
    click('[data-action=field-add]');
  `);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate("configureInvalidEmail('未配置按钮')");
  assert.equal(await evaluate("return find('[name=buttonTargetValue]').validity.typeMismatch"), true);
  await evaluate(`
    click('[data-button-flow-step=trigger]'); click('[data-button-flow-enable]');
  `);
  assert.equal(await evaluate(`return find('[data-button-flow-pane=action]').hidden`), false);
  assert.equal(await evaluate("return find('[name=buttonTargetValue]').value"), 'invalid-email');
  await evaluate(`
    click('[data-button-flow-cancel]');
    find('[data-panel-form]').requestSubmit();
  `);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate("return editor.getDocument().tables[0].fields.find(field => field.title === '未配置按钮').buttonSettings.action"), null);

  await evaluate("click('[data-action=field-add]')");
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate(`
    configureInvalidEmail('普通字段');
    click('[data-button-flow-cancel]');
    click('[data-field-type-toggle]'); click('[data-choose-type=text]');
    find('[data-panel-form]').requestSubmit();
  `);
  await waitFor("!find('[data-panel-form]')");
  assert.equal(await evaluate("return editor.getDocument().tables[0].fields.find(field => field.title === '普通字段').type"), 'text');
});
