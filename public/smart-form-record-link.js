import { formatSmartValue } from './core/smart-document-query.js';
import { bindSmartRecordLinkPicker, readSmartRecordLinkPicker, recordLinkPicker } from './smart-document-record-link-picker.js';

const sourceActions = {
  FORM_WPS_SOURCE_LOGIN:'登录 WPS',
  FORM_WPS_SOURCE_AUTHORIZE:'授权 WPS 关联来源',
};

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  if (tag === 'button') element.type = 'button';
  return element;
}

export function publishedRecordLinkControl(question, descriptionId, { load, authorize, handleError }) {
  const element = node('div', '', 'sf-record-link');
  const trigger = node('button', '请选择记录', 'sf-control sf-record-link-trigger');
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-label', `选择${question.title}的关联记录`);
  if (descriptionId) trigger.setAttribute('aria-describedby', descriptionId);
  const chips = node('div', '', 'sf-record-link-chips');
  element.append(chips, trigger);

  const dialog = node('dialog', '', 'sf-record-link-dialog');
  dialog.setAttribute('aria-label', '选择记录进行关联');
  const header = node('header');
  const dismiss = node('button', '×');
  dismiss.setAttribute('aria-label', '关闭');
  header.append(node('h2', '选择记录进行关联'), dismiss);
  const state = node('p', '', 'sf-record-link-status');
  state.setAttribute('role', 'status');
  const body = node('div', '', 'sf-record-link-body');
  const footer = node('footer');
  const cancel = node('button', '取消');
  const confirm = node('button', '确定', 'sf-primary');
  confirm.setAttribute('data-form-link-confirm', '');
  const access = node('button');
  access.dataset.formLinkWpsAccess = '';
  access.hidden = true;
  footer.append(cancel, confirm);
  dialog.append(header, state, access, body, footer);

  let selected = [], labels = new Map(), candidateLabels, request, accessCode;
  const notify = () => element.dispatchEvent(new Event('input', { bubbles:true }));
  function paint() {
    chips.replaceChildren(...selected.map(id => {
      const label = labels.get(id) || '已选择的记录';
      const chip = node('span', '', 'sf-record-link-chip');
      const remove = node('button', '×');
      remove.setAttribute('aria-label', `移除关联 ${label}`);
      remove.addEventListener('click', () => {
        selected = selected.filter(value => value !== id);
        paint();
        notify();
        trigger.focus();
      });
      chip.append(node('span', label), remove);
      return chip;
    }));
  }

  function close() {
    request?.abort();
    request = undefined;
    if (dialog.open) dialog.close();
    body.replaceChildren();
    candidateLabels = undefined;
  }
  cancel.addEventListener('click', close);
  dismiss.addEventListener('click', close);
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('close', () => {
    if (!dialog.open && trigger.isConnected && !trigger.matches(':disabled')) trigger.focus();
  });
  confirm.addEventListener('click', () => {
    if (!candidateLabels) return;
    selected = readSmartRecordLinkPicker(dialog);
    labels = candidateLabels;
    paint();
    close();
    notify();
  });

  async function readCandidates(active, action) {
    confirm.disabled = true;
    access.disabled = true;
    state.textContent = action ? '正在等待 WPS 授权…' : '正在读取可关联记录…';
    try {
      const { fields, records } = await (action ? authorize(question, active.signal, action) : load(question, active.signal));
      if (active.signal.aborted) return;
      if (!Array.isArray(fields) || !fields.length || !Array.isArray(records)) throw Error('关联候选格式无效');
      const titleField = fields[0];
      candidateLabels = new Map(records.map(record => [record.id,
        formatSmartValue(titleField, record.values[titleField.id]).trim() || '未命名记录']));
      const definition = recordLinkPicker({ fields, records }, {
        id:question.id, recordLinkSettings:{ multiple:question.multiple },
      }, selected, {}, '', { formQuestion:true, tables:[] });
      body.innerHTML = definition.body;
      bindSmartRecordLinkPicker(dialog, definition);
      state.textContent = selected.some(id => !candidateLabels.has(id)) ? '部分已选记录当前不可选' : '';
      confirm.disabled = false;
      access.hidden = true;
      body.querySelector('[data-record-link-search]').focus();
    } catch (error) {
      if (active.signal.aborted || handleError(error)) return;
      state.textContent = error.message || '无法读取关联记录';
      if (Object.hasOwn(sourceActions, error.code) && authorize) accessCode = error.code;
      else if (error.code?.startsWith('FORM_WPS_SOURCE_')) accessCode = undefined;
      if (error.code?.startsWith('FORM_WPS_SOURCE_')) { labels.clear(); paint(); }
      access.hidden = !accessCode;
      if (accessCode) {
        access.textContent = sourceActions[accessCode];
        access.disabled = false;
        access.focus();
      }
    }
  }
  access.addEventListener('click', () => {
    if (request && accessCode && !access.disabled) void readCandidates(request, accessCode);
  });
  trigger.addEventListener('click', () => {
    if (dialog.open || trigger.matches(':disabled')) return;
    const active = new AbortController();
    request = active;
    accessCode = undefined;
    access.hidden = true;
    if (!dialog.isConnected) element.closest('.sf-sheet').append(dialog);
    dialog.showModal();
    void readCandidates(active);
  });

  return {
    element,
    focus:() => trigger.focus(),
    read:() => selected.length ? [...selected] : undefined,
    labels:() => selected.map(id => labels.get(id) || '已选择的记录'),
    write(ids, names = []) {
      selected = [...ids];
      labels = new Map(ids.map((id, index) => [id, names[index]]));
      paint();
    },
    cancel:close,
    dispose() { close(); dialog.remove(); },
  };
}
