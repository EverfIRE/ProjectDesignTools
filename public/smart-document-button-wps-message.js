import { canCopySmartButtonField, canUseSmartWpsMessageField, normalizeSmartWpsMessageAction, SMART_WPS_MESSAGE_LIMITS } from './core/smart-document-button.js';
import { esc, smartFieldIcon } from './smart-document-render.js';
import { openSmartButtonValuePicker } from './smart-document-button-value-picker.js';
import { wpsContactId } from './smart-document-contact-actor.js';

const validChoice = (choice, pattern) => typeof choice?.id === 'string' && pattern.test(choice.id);

export function wpsMessageButtonActionPane(owner, { table, action, wpsButtonMessages, mountCardInteraction }) {
  const pane = owner.createElement('fieldset');
  const contacts = table.fields.filter(field => field.type === 'contact');
  pane.className = 'sd-button-flow-config sd-button-flow-action';
  pane.dataset.buttonFlowPane = 'action';
  pane.setAttribute('aria-label', '发送 WPS 协作消息');
  pane.innerHTML = `<h3>发送 WPS 协作消息</h3><h4>配置参数</h4>
    <label>发送给<select data-wps-message-target><option value="user">个人</option><option value="chat">群聊</option></select></label>
    <label data-wps-message-person>选择接收人方式<select data-wps-message-person-kind>
      <option value="field">联系人字段</option><option value="member">指定项目成员</option></select></label>
    <label data-wps-message-recipient="field">联系人字段<select data-wps-message-contact></select></label>
    <label data-wps-message-recipient="member" hidden>指定项目成员<select data-wps-message-member></select></label>
    <label data-wps-message-recipient="chat" hidden>群聊<select data-wps-message-group></select></label>
    <p class="sd-note" role="status" data-wps-message-service></p>
    <div class="sd-wps-message-template"><label>标题<input data-wps-message-title maxlength="${SMART_WPS_MESSAGE_LIMITS.title}" value="${esc(action?.title)}"></label>
      <div class="sd-button-assignment-value"><button type="button" data-wps-message-insert="title" aria-haspopup="dialog" aria-expanded="false">插入字段</button></div></div>
    <div class="sd-wps-message-template"><label>消息内容<textarea data-wps-message-content maxlength="${SMART_WPS_MESSAGE_LIMITS.content}" rows="4">${esc(action?.content)}</textarea></label>
      <div class="sd-button-assignment-value"><button type="button" data-wps-message-insert="content" aria-haspopup="dialog" aria-expanded="false">插入字段</button></div></div>
    <label>消息按钮<select data-wps-message-navigation><option value="none">无</option><option value="links">跳转链接</option>
      <option value="interactions">互动按钮</option></select></label>
    <div class="sd-wps-message-navigation" data-wps-message-navigation-settings hidden>
      <div class="sd-wps-message-links" data-wps-message-links></div>
      <button type="button" data-wps-message-link-add>＋ 添加链接按钮</button>
    </div>
    <fieldset class="sd-wps-message-navigation sd-wps-message-interactions" data-wps-message-interaction-settings hidden disabled>
      <p class="sd-note" data-wps-interaction-status></p>
      <div class="sd-wps-message-links" data-wps-message-interactions></div>
      <button type="button" data-wps-message-interaction-add>＋ 添加互动按钮</button>
    </fieldset>
    <p class="sd-error" data-button-flow-error role="alert"></p>`;
  const get = selector => pane.querySelector(selector);
  const target = get('[data-wps-message-target]'), personKind = get('[data-wps-message-person-kind]');
  const choices = { field: get('[data-wps-message-contact]'), member: get('[data-wps-message-member]'), chat: get('[data-wps-message-group]') };
  const navigation = get('[data-wps-message-navigation]'), links = get('[data-wps-message-links]');
  const add = get('[data-wps-message-link-add]'), service = get('[data-wps-message-service]');
  const templates = { title: get('[data-wps-message-title]'), content: get('[data-wps-message-content]') };
  const interactionSettings = get('[data-wps-message-interaction-settings]'), interactionStatus = get('[data-wps-interaction-status]');
  const interactionList = get('[data-wps-message-interactions]'), addInteraction = get('[data-wps-message-interaction-add]');
  const interactiveMode = () => navigation.value === 'interactions';
  const savedAction = action && !action.draft ? action : undefined;
  const requests = new owner.defaultView.AbortController();
  let activePicker, initialLoad = false, available = false, interactive = false;
  let members = [], interactiveMembers = [];
  const placeholders = { field: '选择本表联系人字段', member: '选择项目成员', chat: '选择已配置的群聊' };
  const recipientKey = () => target.value === 'chat' ? 'chat' : personKind.value;
  const existing = { field: action?.recipient.fieldId, member: action?.recipient.memberId, chat: action?.recipient.groupId };
  const initialized = new Set();

  function fillChoice(key, items) {
    const select = choices[key], previous = initialized.has(key) ? select.value : existing[key] ?? '';
    initialized.add(key);
    select.innerHTML = `<option value="">${placeholders[key]}</option>` + items.map(({ id, label }) => `<option value="${esc(id)}">${esc(label)}</option>`).join('');
    if (previous && !items.some(item => item.id === previous)) {
      select.add(new owner.defaultView.Option('已保存的接收者当前不可用', previous));
    }
    select.value = previous;
  }
  fillChoice('field', contacts.map(field => ({ id: field.id, label: field.title })));
  fillChoice('member', []);
  fillChoice('chat', []);
  target.value = action?.recipient.type ?? 'user';
  personKind.value = action?.recipient.memberId !== undefined ? 'member' : 'field';
  navigation.value = action?.interactions ? 'interactions' : action?.links ? 'links' : 'none';

  function refresh() {
    const key = recipientKey();
    get('[data-wps-message-person]').hidden = key === 'chat';
    for (const [name, select] of Object.entries(choices)) {
      select.closest('label').hidden = name !== key;
      select.disabled = name !== key;
    }
    const showLinks = navigation.value === 'links';
    get('[data-wps-message-navigation-settings]').hidden = !showLinks;
    add.disabled = links.children.length >= SMART_WPS_MESSAGE_LIMITS.links;
    for (const input of links.querySelectorAll('input')) input.disabled = !showLinks;
    const showInteractions = interactiveMode();
    const interactiveOption = [...navigation.options].find(option => option.value === 'interactions');
    interactiveOption.disabled = !showInteractions && (!interactive || key === 'chat');
    interactionSettings.hidden = interactionSettings.disabled = !showInteractions;
    addInteraction.disabled = interactionList.children.length >= SMART_WPS_MESSAGE_LIMITS.interactions;
    interactionStatus.textContent = key === 'chat' ? '互动按钮仅支持发送给个人'
      : !interactive ? '此工程尚未连接 WPS 卡片互动服务'
      : '接收人须有本项目的编辑权限';
    fillChoice('member', showInteractions ? interactiveMembers : members);
  }

  function addLink({ label = '', url = '' } = {}, focus = false) {
    const row = owner.createElement('div');
    row.className = 'sd-wps-message-link';
    row.innerHTML = `<label>按钮名称<input data-wps-message-link-label maxlength="${SMART_WPS_MESSAGE_LIMITS.label}" value="${esc(label)}"></label>
      <label>链接地址<input data-wps-message-link-url type="url" maxlength="${SMART_WPS_MESSAGE_LIMITS.url}" value="${esc(url)}"></label>
      <button type="button" data-wps-message-link-remove>移除</button>`;
    row.querySelector('[data-wps-message-link-remove]').addEventListener('click', () => { row.remove(); refresh(); add.focus(); });
    links.append(row);
    if (focus) row.querySelector('input').focus();
    refresh();
  }
  for (const link of action?.links ?? []) addLink(link);

  const permittedSource = targetField => table.fields.filter(field => canCopySmartButtonField(field, targetField));
  function openFieldPicker(button, fields, onPick) {
    const opening = button.getAttribute('aria-expanded') !== 'true';
    activePicker?.();
    if (!opening || !fields.length) return;
    activePicker = openSmartButtonValuePicker(pane.closest('dialog'), button, {
      sources: [{ id: 'trigger', number: 1, title: '第1步按钮触发的记录', icon: 'cursor', tableId: table.id, fields }],
      onPick,
      onClose() { activePicker = undefined; },
    });
  }
  const assignmentSources = {
    hasSource: targetField => permittedSource(targetField).length > 0,
    resolve: (binding, targetField) => permittedSource(targetField).some(field => field.id === binding.sourceFieldId)
      ? { number: 1 } : { error: '引用字段已不存在或类型不兼容' },
    restore: ({ sourceFieldId }) => {
      const field = table.fields.find(item => item.id === sourceFieldId);
      return { sourceFieldId, title: field?.title ?? sourceFieldId, icon: field ? smartFieldIcon(field) : '' };
    },
    outputsChanged() {},
    open(button, targetField, onPick) { openFieldPicker(button, permittedSource(targetField), onPick); },
  };
  const readInteraction = new WeakMap();
  function appendInteraction(value, focus = false) {
    const row = owner.createElement('fieldset');
    row.className = 'sd-wps-message-interaction';
    row.innerHTML = `<label>按钮名称<input data-wps-interaction-label maxlength="${SMART_WPS_MESSAGE_LIMITS.label}" value="${esc(value?.label)}"></label>
      <label>点击后文案<input data-wps-interaction-after-label maxlength="${SMART_WPS_MESSAGE_LIMITS.label}" value="${esc(value?.afterLabel)}"></label>
      <label>点击时执行<select data-wps-interaction-action><option value="addRecord">新增记录</option><option value="updateRecord">修改记录</option></select></label>
      <div data-wps-interaction-action-settings></div>
      <button type="button" data-wps-message-interaction-remove>移除</button>`;
    const type = row.querySelector('[data-wps-interaction-action]'), slot = row.querySelector('[data-wps-interaction-action-settings]');
    type.value = value?.action.type ?? 'addRecord';
    const drafts = new Map();
    const show = () => {
      activePicker?.();
      if (!drafts.has(type.value)) drafts.set(type.value, mountCardInteraction({
        type: type.value, action: value?.action.type === type.value ? value.action : undefined, sourcePicker: assignmentSources,
      }));
      slot.replaceChildren(drafts.get(type.value).pane);
    };
    type.addEventListener('change', show);
    row.querySelector('[data-wps-message-interaction-remove]').addEventListener('click', () => {
      activePicker?.(); row.remove(); refresh(); addInteraction.focus();
    });
    readInteraction.set(row, options => ({
      label: row.querySelector('[data-wps-interaction-label]').value,
      afterLabel: row.querySelector('[data-wps-interaction-after-label]').value,
      action: drafts.get(type.value).readAction(options),
    }));
    interactionList.append(row);
    show();
    if (focus) row.querySelector('[data-wps-interaction-label]').focus();
    refresh();
  }
  for (const interaction of action?.interactions ?? []) appendInteraction(interaction);

  add.addEventListener('click', () => addLink(undefined, true));
  addInteraction.addEventListener('click', () => appendInteraction(undefined, true));
  navigation.addEventListener('change', () => {
    if (navigation.value === 'links' && !links.children.length) addLink();
    if (interactiveMode() && !interactionList.children.length) appendInteraction();
    refresh();
  });
  target.addEventListener('change', refresh);
  personKind.addEventListener('change', refresh);
  refresh();

  for (const button of pane.querySelectorAll('[data-wps-message-insert]')) {
    button.addEventListener('click', () => {
      const input = templates[button.dataset.wpsMessageInsert];
      const start = input.selectionStart, end = input.selectionEnd;
      openFieldPicker(button, table.fields.filter(canUseSmartWpsMessageField), ({ sourceFieldId }) => {
          const token = `{{${sourceFieldId}}}`;
          if (input.value.length - (end - start) + token.length > input.maxLength) {
            get('[data-button-flow-error]').textContent = '字段引用超过此输入框的长度限制';
            return;
          }
          input.setRangeText(token, start, end, 'end');
          input.focus({ preventScroll: true });
      });
    });
  }

  async function load() {
    if (initialLoad) return;
    initialLoad = true;
    if (!wpsButtonMessages) { service.textContent = '当前工程未连接 WPS 协作消息服务'; return; }
    service.textContent = '正在读取 WPS 协作消息配置…';
    const { signal } = requests;
    try {
      const capability = await wpsButtonMessages.load({ signal });
      if (signal.aborted) return;
      if (!capability?.available) { service.textContent = '当前工程未启用 WPS 协作消息'; return; }
      fillChoice('chat', (capability.groups ?? []).filter(item => validChoice(item, /^[A-Za-z0-9_-]{1,64}$/u) && typeof item.label === 'string'));
      const readMembers = list => (list ?? []).filter(person => validChoice(person, wpsContactId) && typeof person.name === 'string')
        .map(person => ({ id: person.id, label: person.name }));
      members = readMembers(capability.members);
      interactive = capability.interactive === true;
      interactiveMembers = readMembers(capability.interactiveMembers);
      refresh();
      available = true;
      service.textContent = '';
    } catch {
      if (!signal.aborted) service.textContent = '无法读取可用的 WPS 接收者，重新打开可重试';
    }
  }

  function readParameters(options) {
    const key = recipientKey(), id = choices[key].value;
    const recipient = key === 'chat' ? { type:'chat', groupId:id }
      : key === 'member' ? { type:'user', memberId:id } : { type:'user', fieldId:id };
    const result = { type:'sendWpsMessage', recipient, title:templates.title.value, content:templates.content.value };
    if (navigation.value === 'links') {
      result.links = [...links.children].map(row => ({
        label: row.querySelector('[data-wps-message-link-label]').value,
        url: row.querySelector('[data-wps-message-link-url]').value,
      }));
    }
    if (interactiveMode()) result.interactions = [...interactionList.children].map(row => readInteraction.get(row)(options));
    return result;
  }

  if (action?.draft) void load();
  return {
    pane, outputTable: () => undefined,
    activate: load,
    focus() { target.focus({ preventScroll: true }); },
    hidePicker() { activePicker?.(); },
    dispose() { activePicker?.(); requests.abort(); },
    readDraft() {
      const parameters = readParameters({ allowMissingFields:true });
      return savedAction ? parameters : { ...parameters, draft:true };
    },
    readAction() {
      if (!savedAction && !available) throw Error('请等待 WPS 协作消息服务连接后再配置');
      if (navigation.value === 'links' && !links.children.length) throw Error('请添加链接按钮，或选择「无」');
      if (interactiveMode() && !interactive && !savedAction?.interactions) throw Error('此工程尚未连接 WPS 卡片互动服务');
      if (interactiveMode() && recipientKey() === 'member' && interactive
        && !interactiveMembers.some(member => member.id === choices.member.value)) throw Error('请选择有项目编辑权限的接收人');
      return normalizeSmartWpsMessageAction(readParameters());
    },
  };
}
