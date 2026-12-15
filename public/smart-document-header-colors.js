import { icon } from './icons.js';
import { button, esc } from './smart-document-render.js';

const colors = [
  '#e3e6ec', '#e2ebf8', '#e4f1fb', '#dceeea', '#e6f4e4', '#f4e8bc', '#fcf1e1', '#f9e4dd', '#f5e4ee', '#ece7fa',
  '#cdd0d5', '#cdd9ea', '#c7e2f4', '#c1e4e0', '#c4e9d3', '#f2db81', '#f5dfb7', '#f1cdc1', '#edc9de', '#ddd1fb',
  '#777c84', '#87b1f4', '#7fbde9', '#8abdb7', '#84cb7b', '#efc646', '#f3b552', '#e57a59', '#d579ac', '#a187e9',
  '#3f4756', '#5b80bd', '#55a2de', '#419282', '#59b872', '#dcb63f', '#e39635', '#d85f3b', '#cc5193', '#8e6af6',
];
const colorValue = value => /^#[\da-f]{6}$/i.test(value || '') ? value.toLowerCase() : '';

export function headerColorControl(label, identity, value, editable) {
  const color = colorValue(value);
  const ink = color && [1, 3, 5].map(index => Number.parseInt(color.slice(index, index + 2), 16));
  const bright = ink && ink[0] * .299 + ink[1] * .587 + ink[2] * .114 > 140;
  const marker = color ? ` data-has-header-color style="--sd-header-option:${color};--sd-header-option-ink:${bright ? '#27313b' : '#fff'}"` : '';
  if (!editable) return color ? `<span class="sd-header-color-control"${marker} title="标题颜色 ${color}" role="img" aria-label="标题颜色 ${color}">${icon('down', 12)}</span>` : '';
  return button('field-header-color', icon('down', 12), `class="sd-header-color-control" ${identity}${marker} aria-haspopup="dialog" aria-expanded="false" aria-label="设置${esc(label)}标题颜色" title="设置标题颜色"`);
}

export function openSmartHeaderColors(frame, anchor, { label, value, onSelect, onClose }) {
  const owner = frame.ownerDocument, win = owner.defaultView;
  const popup = owner.createElement('div');
  const selected = colorValue(value);
  const legacy = selected && !colors.includes(selected);
  const swatch = (color, content, label) => `<button type="button" data-header-color="${color}" aria-label="${label}" aria-pressed="${color === selected}" tabindex="-1">${content}</button>`;
  const chip = color => `<span class="sd-header-color-chip" style="--sd-header-option:${color}" aria-hidden="true"></span>`;
  popup.className = 'sd-header-color-popover';
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-label', label);
  popup.innerHTML = `<div class="sd-header-color-line">${swatch('', '<span class="sd-header-color-none" aria-hidden="true"></span>无填充颜色', '无填充颜色')}</div>
    <div class="sd-header-color-options">${colors.map(color => swatch(color, chip(color), `颜色 ${color}`)).join('')}</div>
    ${legacy ? `<div class="sd-header-color-line">${swatch(selected, chip(selected) + '当前颜色', `当前颜色 ${selected}`)}</div>` : ''}`;
  frame.append(popup);
  const controls = [...popup.querySelectorAll('[data-header-color]')];
  const listeners = new win.AbortController(), { signal } = listeners;
  let closed = false;

  function position() {
    const root = frame.getBoundingClientRect(), bounds = anchor.getBoundingClientRect();
    const left = Math.max(0, root.left + frame.clientLeft) + 4;
    const right = Math.min(owner.documentElement.clientWidth, root.right - frame.clientLeft) - 4;
    const top = Math.max(0, root.top + frame.clientTop) + 4;
    const bottom = Math.min(owner.documentElement.clientHeight, root.bottom - frame.clientTop) - 4;
    popup.style.maxWidth = `${Math.max(0, right - left)}px`;
    popup.style.maxHeight = `${Math.max(0, bottom - top)}px`;
    const below = bounds.bottom + 4, above = bounds.top - popup.offsetHeight - 4;
    const vertical = below + popup.offsetHeight <= bottom || above < top ? below : above;
    popup.style.left = `${Math.max(left, Math.min(bounds.left, right - popup.offsetWidth)) - root.left - frame.clientLeft}px`;
    popup.style.top = `${Math.max(top, Math.min(vertical, bottom - popup.offsetHeight)) - root.top - frame.clientTop}px`;
  }

  function focus(item, preventScroll = true) {
    for (const control of controls) control.tabIndex = control === item ? 0 : -1;
    item.focus({ preventScroll });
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
  owner.addEventListener('pointerdown', outside, { capture: true, signal });
  owner.addEventListener('focusin', outside, { signal });
  owner.addEventListener('scroll', event => {
    if (event.target === owner || event.target.contains(anchor)) close();
  }, { capture: true, signal });
  win.addEventListener('resize', position, { signal });
  popup.addEventListener('click', event => {
    const choice = event.target.closest('[data-header-color]');
    if (!choice) return;
    const color = choice.dataset.headerColor;
    close(true);
    if (color !== selected) onSelect(color);
  }, { signal });
  popup.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    const index = controls.indexOf(event.target);
    const next = {
      ArrowLeft: index - 1, ArrowRight: index + 1,
      ArrowDown: index === 0 ? 1 : index + 10,
      ArrowUp: index === 41 ? 31 : Math.max(0, index - 10),
      Home: 0, End: controls.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    focus(controls[Math.max(0, Math.min(controls.length - 1, next))], false);
  }, { signal });
  position();
  anchor.setAttribute('aria-expanded', 'true');
  focus(controls.find(control => control.getAttribute('aria-pressed') === 'true') || controls[0]);
  return close;
}
