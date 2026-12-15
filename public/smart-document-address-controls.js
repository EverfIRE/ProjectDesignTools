import {
  assertSmartAddressSettings, normalizeSmartAddress, smartAddressText, SMART_ADDRESS_DETAIL_MAX_LENGTH,
} from './core/smart-document-address.js';
import { loadSmartAddressChildren } from './core/smart-document-address-directory.js';
import { esc } from './smart-document-render.js';

export const smartAddressLevels = ['省', '市', '区', '街道', '社区'];

export function bindSmartAddressControls(host, { canEdit, onDismiss }) {
  const owner = host.ownerDocument, win = owner.defaultView;
  const listeners = new win.AbortController();
  let active;

  function close(userDismissed = false) {
    if (!active) return;
    const { dialog, trigger, request } = active;
    active = null;
    request?.abort();
    dialog.close();
    dialog.remove();
    trigger.setAttribute('aria-expanded', 'false');
    if (!userDismissed) return;
    if (trigger.isConnected) trigger.focus({ preventScroll: true });
    onDismiss?.();
  }

  function updateLevel(context, level, loading = false) {
    const select = context.selects[level];
    const choices = context.choices[level] ?? [];
    const name = context.draft.districts[level];
    const matching = name ? choices.filter(item => item.name === name) : [];
    const selected = matching.find(item => item.id === context.ids[level]) ?? (matching.length === 1 ? matching[0] : null);
    context.ids[level] = selected?.id;
    const placeholder = name && !selected ? name : loading ? '正在加载…' : `请选择${smartAddressLevels[level]}`;
    select.replaceChildren(new win.Option(placeholder, ''), ...choices.map(item => new win.Option(item.name, item.id)));
    select.value = selected?.id ?? '';
    select.disabled = level < context.locked.length || loading || !choices.length || context.presetConflict;
    return selected;
  }

  async function loadLevels(context, start) {
    context.request?.abort();
    const request = new win.AbortController();
    const { signal } = request;
    context.request = request;
    context.choices.length = start;
    context.ids.length = start;
    context.retry.hidden = true;
    for (let level = start; level < context.selects.length; level++) updateLevel(context, level);
    context.status.textContent = context.presetConflict ? '历史地区与当前预设不同，可重新选择。' : '';
    if (context.presetConflict || context.locked.length === context.selects.length) return;
    for (let level = start; level < context.selects.length; level++) {
      const parentId = level ? context.ids[level - 1] : '';
      if (level && !parentId) return;
      updateLevel(context, level, true);
      let choices;
      try {
        choices = await loadSmartAddressChildren(parentId, { signal });
      } catch {
        if (signal.aborted || active !== context) return;
        updateLevel(context, level);
        context.status.textContent = '地区目录加载失败';
        context.retry.hidden = false;
        context.retryLevel = level;
        return;
      }
      if (signal.aborted || active !== context) return;
      context.choices[level] = choices;
      const matching = updateLevel(context, level);
      const { districts } = context.draft;
      context.status.textContent = districts[level] && !matching
        ? `历史地区「${districts[level]}」无法在当前目录中唯一匹配。`
        : !choices.length ? `当前地区暂无${smartAddressLevels[level]}级选项，可在字段设置中调整地址格式。` : '';
      if (!matching) return;
    }
  }

  function apply(context) {
    if (active !== context || !canEdit() || !context.input.isConnected) return;
    const { draft, original, preset, settings, input, trigger, error, required } = context;
    try {
      const candidate = draft.districts.length || draft.detail?.trim() ? normalizeSmartAddress(draft) : null;
      const changed = JSON.stringify(candidate) !== JSON.stringify(original);
      if (required && !candidate) throw Error('请选择地址');
      if (changed && candidate) {
        if (!preset) assertSmartAddressSettings(candidate, settings);
        else if (candidate.districts.length > settings.level) throw Error('预设地区超出了所选地址层级');
      }
      if (changed) {
        input.value = candidate ? JSON.stringify(candidate) : '';
        const text = smartAddressText(candidate);
        const summary = trigger.querySelector('[data-address-display]');
        summary.textContent = text || (preset ? '选择预设地区' : '选择地址');
        summary.title = text;
        trigger.setAttribute('aria-description', text);
        input.dispatchEvent(new win.Event('input', { bubbles: true }));
      }
      close(true);
    } catch (reason) {
      error.textContent = reason.message;
    }
  }

  function open(trigger) {
    const cell = trigger.closest('[data-address-control]');
    const input = cell.querySelector('[data-address-value]');
    const { settings, required, preset } = JSON.parse(cell.dataset.addressConfig);
    const original = input.value ? JSON.parse(input.value) : null;
    const locked = !preset && settings.usePreset ? settings.preset?.districts ?? [] : [];
    const seed = preset || !settings.usePreset ? null : settings.preset;
    const draft = structuredClone(original ?? (settings.detailed && seed ? seed : { districts: locked }));
    const dialog = owner.createElement('dialog');
    dialog.className = 'sd-address-picker';
    dialog.dataset.addressPicker = '';
    dialog.setAttribute('aria-label', preset ? '选择预设地区' : '填写地址');
    dialog.innerHTML = `
      <header><h3>${preset ? '选择预设地区' : '填写地址'}</h3></header>
      <div class="sd-address-picker-body">
        <div class="sd-address-levels">${smartAddressLevels.slice(0, settings.level).map((name, level) =>
          `<label><span>${level === 0 ? '省 / 自治区 / 直辖市' : name}</span><select data-address-level="${level}" disabled></select></label>`).join('')}</div>
        <div class="sd-address-notice"><span data-address-status role="status"></span><button type="button" data-address-retry hidden>重试</button></div>
        ${settings.detailed ? `<label class="sd-address-detail-input">详细地址${preset ? '（可选）' : ''}<textarea data-address-detail rows="2" maxlength="${SMART_ADDRESS_DETAIL_MAX_LENGTH}" autocomplete="off"></textarea></label>` : ''}
        <p class="sd-error" data-address-error role="alert"></p>
      </div>
      <footer>${original || seed ? '<button type="button" data-address-reselect>重新选择</button>' : ''}
        ${!preset && !required && original ? '<button type="button" data-address-clear>清空</button>' : ''}
        <button type="button" data-address-cancel>取消</button>
        <button type="button" class="sd-primary" data-address-confirm>确定</button></footer>`;
    const context = {
      trigger, input, dialog, preset, original, settings, required, locked, draft, choices: [], ids: [],
      presetConflict: original && locked.some((name, level) => original.districts[level] !== name),
      selects: [...dialog.querySelectorAll('[data-address-level]')],
      detail: dialog.querySelector('[data-address-detail]'),
      status: dialog.querySelector('[data-address-status]'),
      error: dialog.querySelector('[data-address-error]'),
      retry: dialog.querySelector('[data-address-retry]'),
    };
    if (context.detail) context.detail.value = draft.detail ?? '';
    active = context;
    trigger.setAttribute('aria-expanded', 'true');
    const enclosing = trigger.closest('dialog[open]');
    (host.contains(enclosing) ? enclosing : host).append(dialog);
    dialog.showModal();
    void loadLevels(context, 0);

    dialog.addEventListener('cancel', event => { event.preventDefault(); close(true); });
    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.addEventListener('input', event => {
      event.stopPropagation();
      if (event.target !== context.detail) return;
      if (context.detail.value) draft.detail = context.detail.value;
      else delete draft.detail;
      context.error.textContent = '';
    });
    dialog.addEventListener('change', event => {
      const level = context.selects.indexOf(event.target);
      if (level < 0 || event.target.disabled || !canEdit()) return;
      const option = context.choices[level].find(item => item.id === event.target.value);
      if (context.ids[level] !== option?.id || draft.districts[level] !== option?.name) {
        if (draft.districts[level]) {
          delete draft.detail;
          if (context.detail) context.detail.value = '';
        }
        draft.districts = draft.districts.slice(0, level);
        if (option) draft.districts.push(option.name);
      }
      context.ids[level] = option?.id;
      context.error.textContent = '';
      void loadLevels(context, level + 1);
    });
    dialog.addEventListener('click', event => {
      if (event.target.closest('[data-address-cancel]')) close(true);
      if (event.target.closest('[data-address-confirm]')) apply(context);
      if (event.target.closest('[data-address-retry]')) void loadLevels(context, context.retryLevel);
      if (event.target.closest('[data-address-clear], [data-address-reselect]') && canEdit()) {
        const reselect = event.target.matches('[data-address-reselect]');
        draft.districts = reselect ? [...locked] : [];
        delete draft.detail;
        if (context.detail) context.detail.value = '';
        context.error.textContent = '';
        context.presetConflict = false;
        void loadLevels(context, 0);
      }
    });
  }

  host.addEventListener('click', event => {
    const trigger = event.target.closest('[data-address-open]');
    if (!trigger || trigger.disabled || !canEdit()) return;
    close();
    open(trigger);
  }, { signal: listeners.signal });

  return { close, isOpen: () => !!active, destroy() { close(); listeners.abort(); } };
}
