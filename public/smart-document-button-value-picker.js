import { icon } from './icons.js';
import { esc, smartFieldIcon } from './smart-document-render.js';

const clock = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2" stroke-linecap="round"/></svg>';

export function smartButtonSourceTitle(title, part) {
  if (!part) return title;
  return `${title} | ${part === 'label' ? '超链接文本' : '超链接地址'}`;
}

export function openSmartButtonValuePicker(dialog, anchor, { sources, currentTime, triggerActor, onPick, onClose }) {
  const owner = dialog.ownerDocument, win = owner.defaultView;
  const popup = owner.createElement('div');
  popup.className = 'sd-button-assignment-popup';
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-label', '选择赋值来源');
  dialog.append(popup);
  const listeners = new win.AbortController(), { signal } = listeners;
  let activeSource, closed = false;

  function position() {
    const frame = dialog.getBoundingClientRect(), button = anchor.closest('.sd-button-assignment-value').getBoundingClientRect();
    const leftBound = frame.left + dialog.clientLeft + 6, rightBound = frame.right - dialog.clientLeft - 6;
    const topBound = frame.top + dialog.clientTop + 6, bottomBound = frame.bottom - dialog.clientTop - 6;
    const right = Math.min(button.right, rightBound);
    popup.style.maxWidth = `${right - leftBound}px`;
    popup.style.maxHeight = `${Math.min(360, bottomBound - topBound)}px`;
    popup.style.left = `${right - popup.offsetWidth - frame.left - dialog.clientLeft}px`;
    const below = button.bottom + 4, above = button.top - popup.offsetHeight - 4;
    const preferred = below + popup.offsetHeight > bottomBound && above >= topBound ? above : below;
    popup.style.top = `${Math.max(topBound, Math.min(preferred, bottomBound - popup.offsetHeight)) - frame.top - dialog.clientTop}px`;
  }

  function select(value) { close(true); onPick(value); }

  function showSources() {
    activeSource = undefined;
    popup.innerHTML = `<div class="sd-button-assignment-heading">请选择以下选项或步骤</div><div class="sd-button-assignment-list">
      ${currentTime ? `<button type="button" data-button-source-now>${clock}<span>当前时间</span></button>` : ''}
      ${triggerActor ? `<button type="button" data-button-source-actor>${icon('users', 15)}<span>触发人</span></button>` : ''}
      ${sources.map(source => `<button type="button" data-button-source-step="${source.number}">${icon(source.icon, 15)}<span>${esc(source.title)}</span>${icon('chevron', 13)}</button>`).join('')}</div>`;
    position();
    popup.querySelector('button')?.focus({ preventScroll: true });
  }

  function paintFields(input) {
    const phrase = input.value.trim().toLocaleLowerCase('zh-CN');
    const matching = activeSource.fields.map(field => ({ field, title:smartButtonSourceTitle(field.title, field.sourcePart) }))
      .filter(option => option.title.toLocaleLowerCase('zh-CN').includes(phrase));
    const list = popup.querySelector('[data-button-source-results]');
    list.innerHTML = matching.length ? matching.map(({field, title}) => `<button type="button" data-button-source-field="${esc(field.id)}"${field.sourcePart ? ` data-button-source-part="${field.sourcePart}"` : ''} aria-label="选择 ${esc(title)}">
      <span class="sd-button-source-icon" data-field-icon="${esc(smartFieldIcon(field))}" aria-hidden="true"></span><span>${esc(title)}</span><small aria-hidden="true">选择</small></button>`).join('')
      : '<p class="sd-note">没有匹配的字段</p>';
  }

  function showFields(source) {
    activeSource = source;
    popup.innerHTML = `<div class="sd-button-assignment-search"><button type="button" data-button-source-back aria-label="返回来源">${icon('chevron', 15)}</button>
      <input type="search" data-button-source-search placeholder="请输入" aria-label="搜索来源字段" autocomplete="off"></div>
      <div class="sd-button-assignment-heading">记录内容</div><div class="sd-button-assignment-list" data-button-source-results></div>`;
    const input = popup.querySelector('[data-button-source-search]');
    paintFields(input);
    position();
    input.focus({ preventScroll: true });
  }

  function close(restore = false) {
    if (closed) return;
    closed = true;
    listeners.abort();
    popup.remove();
    anchor.setAttribute('aria-expanded', 'false');
    onClose();
    if (restore && anchor.isConnected) anchor.focus({ preventScroll: true });
  }
  function outside(event) {
    if (!popup.contains(event.target) && !anchor.contains(event.target)) close();
  }
  owner.addEventListener('pointerdown', outside, { capture:true, signal });
  owner.addEventListener('focusin', outside, { signal });
  owner.addEventListener('scroll', event => {
    if (event.target === owner || event.target.contains(anchor)) close();
  }, { capture:true, signal });
  win.addEventListener('resize', position, { signal });
  popup.addEventListener('input', event => { if (event.target.matches('[data-button-source-search]')) paintFields(event.target); }, { signal });
  popup.addEventListener('click', event => {
    if (event.target.closest('[data-button-source-back]')) { showSources(); return; }
    if (event.target.closest('[data-button-source-now]')) { select({ currentTime:true }); return; }
    if (event.target.closest('[data-button-source-actor]')) { select({ triggerActor:true }); return; }
    const source = event.target.closest('[data-button-source-step]');
    if (source) { showFields(sources.find(item => item.number === Number(source.dataset.buttonSourceStep))); return; }
    const choice = event.target.closest('[data-button-source-field]');
    if (choice && activeSource) {
      const field = activeSource.fields.find(item => item.id === choice.dataset.buttonSourceField && item.sourcePart === choice.dataset.buttonSourcePart);
      select({ sourceId:activeSource.id, sourceTableId:activeSource.tableId, sourceFieldId:field.id,
        sourcePart:field.sourcePart, title:field.title, icon:smartFieldIcon(field) });
    }
  }, { signal });
  popup.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    const search = event.target.matches('[data-button-source-search]');
    if (search && event.key === 'Enter') { event.preventDefault(); popup.querySelector('[data-button-source-field]')?.click(); return; }
    const direction = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!direction) return;
    const options = [...popup.querySelectorAll('.sd-button-assignment-list > button')];
    if (!options.length) return;
    event.preventDefault();
    const index = options.indexOf(event.target) + direction;
    options[Math.max(0, Math.min(index, options.length - 1))].focus();
  }, { signal });
  anchor.setAttribute('aria-expanded', 'true');
  showSources();
  return close;
}
