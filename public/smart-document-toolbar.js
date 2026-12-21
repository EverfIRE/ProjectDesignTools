import { pageRefreshAction } from './context-menu.js';
import { icon } from './icons.js';
import { button, esc } from './smart-document-render.js';
import { showFieldPickerPopup } from './smart-document-field-popup.js';

const heights = { compact: '低', standard: '中', comfortable: '高', extra: '超高' };
const tool = (action, name, label, attrs = '') => button(action, icon(name, 15) + '<span>' + esc(label) + '</span>', `title="${esc(label)}" aria-label="${esc(label)}" ${attrs}`);

export function smartToolbar({ view, options, editable, inlineChildRecords = false, batchAttachmentAvailable = false, projectImportAvailable = false }) {
  const hidden = options.hiddenFieldIds?.length;
  const fields = ['kanban', 'gallery'].includes(view.type) ? '卡片管理' : '字段管理';
  const count = (label, rules) => rules?.length ? label + ' · ' + rules.length : label;
  const more = [
    editable && projectImportAvailable && tool('import-smart-table', 'upload', '导入智能表格', 'aria-haspopup="dialog" data-write'),
    view.type === 'grid' && tool('conditionalFormats', 'palette', '条件格式'),
    tool('custom-print', 'printer', '自定义打印'),
    editable && tool('batch', 'code', '批处理脚本', 'data-write'),
  ].filter(Boolean).join('');
  const primary = [
    editable && tool('add-record', 'plus', '添加记录', 'class="sd-record-tool" data-write'),
    view.type !== 'flow' && tool('fields', 'grid', hidden ? fields + ' (' + hidden + ' 隐藏)' : fields, view.type === 'grid' ? 'aria-haspopup="dialog" aria-expanded="false"' : ''),
    tool('filters', 'filter', count('筛选', options.filters)),
    tool('sorts', 'sort', count('排序', options.sorts)),
    view.type !== 'flow' && tool('groups', 'folder', count('分组', options.groups)),
    view.type === 'grid' && editable && tool('child-records', 'layout', '子记录', `aria-haspopup="menu" aria-expanded="false"${inlineChildRecords ? ' data-child-add-enabled' : ''}`),
    view.type === 'grid' && tool('rowHeight', 'rowHeight', '行高', 'aria-haspopup="menu"'),
    tool('find', 'search', '查找'),
    view.type === 'grid' && editable && batchAttachmentAvailable
      && tool('plugins', 'down', '插件', 'aria-haspopup="menu" aria-expanded="false" data-write'),
    tool('settings', 'settings', '视图设置')
  ].filter(Boolean).join('');
  return `<div class="sd-tools-main">${primary}</div><details class="sd-more-tools">
    <summary aria-label="更多操作">更多 ${icon('down',13)}</summary><div>${more}</div></details>`;
}

export function tableTabs(tables, tableId, editable, expanded) {
  return button('toggle-navigation', icon('sidebar', 16), `aria-label="${expanded ? '收起' : '展开'}数据表与视图" title="${expanded ? '收起' : '展开'}侧栏" aria-expanded="${expanded}"`) +
    '<div class="sd-tab-list">' + tables.map(table =>
      button('switch-table', icon('grid', 14) + '<span>' + esc(table.title) + '</span>', `data-table-id="${esc(table.id)}" aria-current="${table.id === tableId}"`)
    ).join('') + '</div>' + (editable ? button('table-add', icon('plus', 15), 'aria-label="添加数据表" title="添加数据表" data-write') : '');
}

export function heightChoices(current) {
  return Object.entries(heights).map(([value, label]) => ({ value, label, checked: value === (current || 'standard') }));
}

// Keep the menu within the editor even when the anchor is the last visible field.
export function openSmartMenu(editor, anchor, label, choices, choose, { viewport = false, point } = {}) {
  const owner = editor.ownerDocument, win = owner.defaultView, menu = owner.createElement('div');
  const refresh = point && pageRefreshAction(owner);
  if (refresh) choices = [...choices, {value:refresh.id, label:refresh.label}];
  menu.className = 'sd-floating-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', label);
  let group, groupName;
  for (const choice of choices) {
    if (choice.group !== groupName) {
      groupName = choice.group;
      group = undefined;
      if (groupName) {
        group = owner.createElement('div');
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', groupName);
        const heading = owner.createElement('span');
        heading.setAttribute('aria-hidden', 'true');
        heading.textContent = groupName;
        group.append(heading);
        menu.append(group);
      }
    }
    const item = owner.createElement('button');
    item.type = 'button';
    item.dataset.menuChoice = choice.value;
    if (choice.danger) item.className = 'sd-danger';
    item.setAttribute('role', choice.toggle ? 'menuitemcheckbox' : choice.checked === undefined ? 'menuitem' : 'menuitemradio');
    if (choice.checked !== undefined) item.setAttribute('aria-checked', String(choice.checked));
    if (choice.unavailableReason) {
      item.setAttribute('aria-disabled', 'true');
      item.setAttribute('aria-description', choice.unavailableReason);
      item.title = choice.unavailableReason;
    }
    item.textContent = choice.label;
    (group ?? menu).append(item);
  }
  let feedback;
  if (choices.some(choice => choice.unavailableReason)) {
    feedback = owner.createElement('div');
    feedback.className = 'sd-menu-feedback';
    feedback.setAttribute('role', 'status');
    menu.append(feedback);
  }
  editor.append(menu);
  const grid = anchor.closest('.sd-grid-scroll');
  const scrollLeft = grid?.scrollLeft, scrollTop = grid?.scrollTop;
  const viewportWidth = win.innerWidth, viewportHeight = win.innerHeight;
  if (point) {
    const visual = win.visualViewport, gap = 4;
    const left = (visual?.offsetLeft ?? 0) + gap, top = (visual?.offsetTop ?? 0) + gap;
    const width = (visual?.width ?? viewportWidth) - gap * 2;
    const height = (visual?.height ?? viewportHeight) - gap * 2;
    Object.assign(menu.style, { position:'fixed', inset:'auto', margin:0, maxWidth:`${width}px`, maxHeight:`${height}px` });
    if (menu.showPopover) { menu.setAttribute('popover', 'manual'); menu.showPopover(); }
    const { width:menuWidth, height:menuHeight } = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(left, Math.min(point.x, left + width - menuWidth))}px`;
    menu.style.top = `${Math.max(top, Math.min(point.y, top + height - menuHeight))}px`;
  } else if (viewport && menu.showPopover) showFieldPickerPopup(menu, anchor, 300);
  else {
    const anchorRect = anchor.getBoundingClientRect(), rect = menu.getBoundingClientRect(), bounds = editor.getBoundingClientRect();
    menu.style.left = Math.max(4, Math.min(anchorRect.left - bounds.left, bounds.width - rect.width - 4)) + 'px';
    menu.style.top = Math.max(4, (anchorRect.bottom + rect.height + 4 < bounds.bottom ? anchorRect.bottom + 3 : anchorRect.top - rect.height - 3) - bounds.top) + 'px';
  }
  anchor.setAttribute('aria-expanded', 'true');
  (menu.querySelector('[aria-checked=true]') || menu.querySelector('[data-menu-choice]'))?.focus({preventScroll:true});
  function close(restore = false) {
    menu.remove();
    anchor.setAttribute('aria-expanded', 'false');
    owner.removeEventListener('pointerdown', outside, true);
    owner.removeEventListener('contextmenu', outside, true);
    owner.removeEventListener('focusin', blur);
    owner.removeEventListener('scroll', scroll, true);
    win.removeEventListener('resize', resize);
    if (restore && anchor.isConnected) anchor.focus({preventScroll:true});
  }
  function outside(event) { if (!menu.contains(event.target) && (point || !anchor.contains(event.target))) close(); }
  function blur(event) { if (!menu.contains(event.target) && !anchor.contains(event.target)) close(); }
  function scroll(event) {
    if (menu.contains(event.target)) return;
    // A newly focused field can leave a grid scroll event queued before the menu opens.
    if (grid && event.target === grid && grid.scrollLeft === scrollLeft && grid.scrollTop === scrollTop) return;
    close();
  }
  function resize() {
    // Chrome can deliver an already-applied resize after the menu opens.
    if (win.innerWidth !== viewportWidth || win.innerHeight !== viewportHeight) close();
  }
  owner.addEventListener('pointerdown', outside, true);
  owner.addEventListener('contextmenu', outside, true);
  owner.addEventListener('focusin', blur);
  owner.addEventListener('scroll', scroll, true);
  win.addEventListener('resize', resize);
  menu.addEventListener('contextmenu', event => event.preventDefault());
  menu.addEventListener('click', event => {
    const item = event.target.closest('[data-menu-choice]');
    if (!item) return;
    const choice = choices.find(choice => choice.value === item.dataset.menuChoice);
    if (choice?.unavailableReason) {
      feedback.textContent = choice.unavailableReason;
      menu.scrollTop = menu.scrollHeight;
      return;
    }
    if (choice?.keepOpen) return;
    close(true);
    if (refresh && item.dataset.menuChoice === refresh.id) return refresh.run();
    choose(item.dataset.menuChoice);
  });
  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    const items = [...menu.querySelectorAll('[data-menu-choice]')], index = items.indexOf(owner.activeElement);
    const next = {ArrowDown:(index + 1) % items.length, ArrowUp:(index + items.length - 1) % items.length, Home:0, End:items.length-1}[event.key];
    if (next !== undefined) { event.preventDefault(); items[next].focus(); }
  });
  return close;
}
