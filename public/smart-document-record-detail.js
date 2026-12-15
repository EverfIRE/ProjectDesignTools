import { smartParentTitleField } from './core/smart-document-parent-record.js';
import { formatSmartValue } from './core/smart-document-query.js';
import { button, esc } from './smart-document-render.js';

const fullscreenSelector = '[data-action=detail-fullscreen]';

export function linkedRecordDetailTitle(table, record) {
  const field = table.fields[0];
  const name = field && formatSmartValue(field, record.values[field.id]).trim();
  return name || '未命名记录';
}

export function linkedRecordSourceViewId(field) {
  const settings = field.recordLinkSettings;
  return settings?.reciprocalFieldId ? settings.viewId : undefined;
}

export function detailSourceMarkup(table, url) {
  const title = esc(table.title);
  const name = url
    ? `<a data-detail-source-open href="${esc(url)}" target="_blank" rel="noopener noreferrer">${title}<span aria-hidden="true">↗</span></a>`
    : `<span>${title}</span>`;
  return `<div class="sd-record-link-source sd-detail-source">来自 ${name}</div>`;
}

export function detailChildrenMarkup(projection, recordId, canAdd = false) {
  const children = projection.records.filter(record => record.parentId === recordId);
  if (!children.length && !canAdd) return '';
  const titleField = smartParentTitleField(projection.table);
  const rows = children.map(record => {
    const title = titleField && formatSmartValue(titleField, record.values[titleField.id]).trim();
    return `<li>${button('detail-child-open', esc(title || '未命名记录'), `data-record-id="${esc(record.id)}"`)}</li>`;
  }).join('');
  const add = canAdd ? button('detail-child-add', '添加子记录',
    'data-write aria-keyshortcuts="I" title="添加子记录 (I)"') : '';
  return `<section class="sd-detail-children" aria-label="子记录">
    <div><strong>子记录</strong>${add}</div>${rows ? `<ul>${rows}</ul>` : ''}
  </section>`;
}

export function detailFullscreenButton(expanded = false) {
  const title = expanded ? '退出全屏' : '全屏';
  return `<button type="button" data-action="detail-fullscreen" aria-label="全屏显示记录详情" aria-pressed="${expanded}" title="${title}">⛶</button>`;
}

export function setDetailFullscreen(detail, expanded) {
  detail.toggleAttribute('data-detail-fullscreen', expanded);
  if (!detail.matches('dialog')) {
    if (expanded && !detail.parentElement.matches('dialog:modal')) {
      detail.setAttribute('role', 'dialog');
      detail.setAttribute('aria-modal', 'true');
    } else {
      detail.removeAttribute('role');
      detail.removeAttribute('aria-modal');
    }
  }
  const toggle = detail.querySelector(fullscreenSelector);
  toggle.setAttribute('aria-pressed', String(expanded));
  toggle.title = expanded ? '退出全屏' : '全屏';
  toggle.focus({ preventScroll: true });
}

export function handleDetailFullscreenKey(event, detail) {
  if (event.defaultPrevented || event.isComposing || !detail?.hasAttribute('data-detail-fullscreen') || !detail.contains(event.target)) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    setDetailFullscreen(detail, false);
  }
  if (event.key !== 'Tab') return;
  const controls = [...detail.querySelectorAll('button, input, textarea, select, a[href], summary, [tabindex]')]
    .filter(control => control.tabIndex >= 0 && !control.disabled && control.getClientRects().length);
  const first = controls[0], last = controls.at(-1);
  if (event.target !== (event.shiftKey ? first : last)) return;
  event.preventDefault();
  (event.shiftKey ? last : first).focus();
}
