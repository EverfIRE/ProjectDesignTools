import { normalizeSmartDepartments, SMART_DEPARTMENT_LIMIT, smartDepartmentLabel } from './core/smart-document-department.js';
import { departmentLabelsMarkup } from './smart-document-render.js';

const directoryLimit = 1000;
const directoryRefreshDelay = 30000;
const wpsContact = /^wps:[a-f0-9]{64}$/;

export function bindSmartDepartmentControls(editor, { canEdit, listDepartments, getContactId }) {
  const owner = editor.ownerDocument, win = owner.defaultView;
  const lifetime = new win.AbortController();
  let requests = new win.AbortController(), active;
  const cache = new Map();
  const automatic = '[data-department-auto-source]';
  const observer = new win.IntersectionObserver(items => {
    for (const item of items) if (item.isIntersecting) {
      observer.unobserve(item.target);
      void synchronize(item.target);
    }
  });

  function editable(wrapper) {
    return canEdit() && wrapper?.isConnected && !wrapper.querySelector('[data-department-value]')?.matches(':disabled');
  }

  function update(wrapper, departments) {
    if (!editable(wrapper)) return;
    const input = wrapper.querySelector('[data-department-value]');
    const value = departments?.length ? JSON.stringify(departments) : '';
    if (input.value === value) return;
    input.value = value;
    wrapper.querySelector('[data-department-labels]').innerHTML = departmentLabelsMarkup(departments, wrapper.dataset.departmentFullPath === 'true');
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
  }

  function status(wrapper, text) {
    const output = wrapper.querySelector('[data-department-status]');
    output.hidden = !text;
    output.textContent = text;
  }

  function getDepartments(contactId, signal) {
    if (!listDepartments) return Promise.reject(Error('部门目录未连接'));
    const load = () => Promise.resolve().then(() => listDepartments({ ...(contactId ? { contactId } : {}), signal }))
      .then(result => {
        if (!result || result.available === false || !Array.isArray(result.departments)) throw Error('部门目录未连接');
        return normalizeSmartDepartments(result.departments, { multiple: true, limit: directoryLimit }) ?? [];
      });
    if (!contactId) return load();
    const cached = cache.get(contactId);
    if (cached?.expiresAt > Date.now()) return cached.promise;
    const entry = { expiresAt: Infinity };
    entry.promise = load().then(result => {
      entry.expiresAt = Date.now() + directoryRefreshDelay;
      return result;
    }).catch(error => {
      if (cache.get(contactId) === entry) cache.delete(contactId);
      throw error;
    });
    cache.set(contactId, entry);
    return entry.promise;
  }

  async function synchronize(wrapper, clearMissing = false) {
    if (!editable(wrapper)) return;
    const input = wrapper.querySelector('[data-department-value]');
    const source = wrapper.dataset.departmentAutoSource;
    const contactId = getContactId(input, source);
    if (!listDepartments) { status(wrapper, '部门目录未连接'); return; }
    if (!wpsContact.test(contactId ?? '')) {
      if (clearMissing) update(wrapper, null);
      status(wrapper, contactId ? '该联系人尚未关联 WPS 协作' : '');
      return;
    }
    const signal = requests.signal;
    const same = () => !signal.aborted && editable(wrapper) && source === wrapper.dataset.departmentAutoSource && contactId === getContactId(input, source);
    status(wrapper, '正在获取部门…');
    try {
      const departments = await getDepartments(contactId, signal);
      if (!same()) return;
      update(wrapper, departments.slice(0, wrapper.dataset.departmentMultiple === 'true' ? SMART_DEPARTMENT_LIMIT : 1));
      status(wrapper, departments.length ? '' : '该联系人暂无部门信息');
    } catch {
      if (same()) status(wrapper, '部门目录未连接');
    }
  }

  function dismiss(focus = false) {
    if (!active) return;
    const { popup, trigger, controller } = active;
    active = undefined;
    controller.abort();
    popup.remove();
    trigger.setAttribute('aria-expanded', 'false');
    if (focus && trigger.isConnected) trigger.focus({ preventScroll: true });
  }

  async function open(trigger) {
    if (active?.trigger === trigger) { dismiss(true); return; }
    dismiss();
    const wrapper = trigger.closest('[data-department-control]');
    if (!editable(wrapper) || trigger.disabled) return;
    const input = wrapper.querySelector('[data-department-value]');
    const fullPath = wrapper.dataset.departmentFullPath === 'true';
    const multiple = wrapper.dataset.departmentMultiple === 'true';
    const selected = new Map((input.value ? JSON.parse(input.value) : []).map(item => [item.id, item]));
    const controller = new win.AbortController(), { signal } = controller;
    const popup = owner.createElement('div');
    popup.className = 'sd-department-picker';
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-label', '选择部门');
    popup.setAttribute('popover', 'manual');
    popup.innerHTML = '<input type="search" placeholder="搜索部门" aria-label="搜索部门"><div data-department-options></div><small data-department-directory-status role="status"></small><button type="button" data-department-clear>清空选择</button>';
    const search = popup.querySelector('input'), choices = popup.querySelector('[data-department-options]');
    const output = popup.querySelector('[data-department-directory-status]'), clear = popup.querySelector('[data-department-clear]');
    let directory = [], stateText = '正在读取部门目录…';
    function paint() {
      const query = search.value.trim().toLocaleLowerCase('zh-CN');
      const options = directory.filter(item => `${item.name} ${item.path ?? ''}`.toLocaleLowerCase('zh-CN').includes(query));
      choices.replaceChildren();
      for (const item of options) {
        const button = owner.createElement('button');
        button.type = 'button';
        button.dataset.departmentOption = item.id;
        button.title = item.path ?? item.name;
        button.textContent = smartDepartmentLabel(item, fullPath);
        button.setAttribute('aria-pressed', String(selected.has(item.id)));
        button.addEventListener('click', () => {
          if (!editable(wrapper)) return;
          if (selected.has(item.id)) selected.delete(item.id);
          else {
            if (!multiple) selected.clear();
            if (selected.size >= SMART_DEPARTMENT_LIMIT) return;
            selected.set(item.id, item);
          }
          update(wrapper, [...selected.values()]);
          if (multiple) { paint(); search.focus({ preventScroll: true }); }
          else dismiss(true);
        }, { signal });
        choices.append(button);
      }
      output.textContent = stateText || (options.length ? '' : '没有可选择的部门');
      clear.hidden = !selected.size;
    }
    active = { popup, trigger, controller };
    editor.append(popup);
    popup.showPopover?.();
    trigger.setAttribute('aria-expanded', 'true');
    const rect = trigger.getBoundingClientRect(), width = Math.min(300, win.innerWidth - 16);
    popup.style.width = `${width}px`;
    popup.style.left = `${Math.max(8, Math.min(rect.left, win.innerWidth - width - 8))}px`;
    popup.style.top = `${Math.max(8, Math.min(rect.bottom + 4, win.innerHeight - Math.min(330, win.innerHeight - 16) - 8))}px`;
    search.addEventListener('input', paint, { signal });
    clear.addEventListener('click', () => { update(wrapper, null); dismiss(true); }, { signal });
    popup.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismiss(true); }
    }, { signal });
    paint(); search.focus({ preventScroll: true });
    try { directory = await getDepartments(null, signal); stateText = ''; }
    catch { stateText = '部门目录未连接'; }
    if (!signal.aborted && editable(wrapper)) paint();
  }

  const { signal } = lifetime;
  editor.addEventListener('click', event => {
    const trigger = event.target.closest('[data-department-open]');
    if (trigger) void open(trigger);
  }, { signal });
  owner.addEventListener('pointerdown', event => {
    if (active && !active.popup.contains(event.target) && !active.trigger.contains(event.target)) dismiss();
  }, { signal });
  editor.addEventListener('input', event => {
    const control = event.target;
    if (!control.matches('[data-contact-value]')) return;
    const scope = control.closest('tr, .sd-record-detail, form');
    if (!scope) return;
    const fieldId = control.dataset.cellField || control.dataset.formField || control.dataset.recordCreateField;
    if (!fieldId) return;
    queueMicrotask(() => {
      for (const target of editor.querySelectorAll(automatic)) {
        const input = target.querySelector('[data-department-value]');
        if (target.dataset.departmentAutoSource !== fieldId) continue;
        if (control.dataset.cellRecord ? control.dataset.cellRecord !== input.dataset.cellRecord : !scope.contains(target)) continue;
        void synchronize(target, true);
      }
    });
  }, { signal });

  function refresh() {
    observer.disconnect();
    for (const wrapper of editor.querySelectorAll(automatic)) {
      if (!listDepartments) status(wrapper, '部门目录未连接');
      else if (!wrapper.closest('form')) observer.observe(wrapper);
    }
  }
  function reset() {
    observer.disconnect();
    dismiss();
    requests.abort();
    requests = new win.AbortController();
    cache.clear();
  }
  return { dismiss, refresh, reset, syncForm: form => Promise.all([...form.querySelectorAll(automatic)].map(wrapper => synchronize(wrapper))),
    destroy() { reset(); lifetime.abort(); } };
}
