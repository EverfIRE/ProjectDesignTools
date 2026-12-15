import { normalizeSmartRichText } from './core/smart-document-rich-text.js';
import { icon } from './icons.js';

const kinds = { all: '全部', person: '联系人', document: '云文档', date: '时间' };
const glyphs = { person: 'users', document: 'file' };
const limit = 120;
let serial = 0;

export const richTextMentionPickerMarkup = `<section class="sd-rich-text-mention-picker" data-rich-text-mention-panel aria-label="提及" hidden>
  <div class="sd-rich-text-mention-search"><input type="search" data-rich-text-mention-search aria-label="搜索提及" placeholder="搜索联系人或云文档" autocomplete="off" maxlength="256">
    <button type="button" data-rich-text-mention-dismiss aria-label="关闭提及">${icon('close', 15)}</button></div>
  <div class="sd-rich-text-mention-workspace"><div class="sd-rich-text-mention-categories" role="group" aria-label="提及类型">
    ${Object.entries(kinds).map(([kind, label]) => `<button type="button" data-rich-text-mention-category="${kind}" aria-pressed="false">${label}</button>`).join('')}
  </div><div class="sd-rich-text-mention-main">
    <div data-rich-text-mention-results role="listbox" aria-label="提及搜索结果"></div>
    <p class="sd-note" data-rich-text-mention-status role="status" hidden></p>
    <div class="sd-rich-text-mention-date" data-rich-text-mention-date-panel hidden>
      <label>选择日期<input type="date" data-rich-text-mention-date min="0001-01-01" max="9999-12-31" required></label>
      <button type="button" data-rich-text-mention-date-apply class="sd-primary">插入日期</button>
    </div>
  </div></div>
</section>`;

function validatedMention(candidate) {
  try {
    const { kind, target, label } = candidate;
    return normalizeSmartRichText({ format: 'wenshu-rich-text', nodes: [{ tag: 'mention', kind, target, label }] }).nodes[0];
  } catch { return undefined; }
}

function snapshotCandidates(getCandidates) {
  const seen = new Set();
  return (getCandidates?.() ?? []).flatMap(candidate => {
    if (!candidate || !Object.hasOwn(glyphs, candidate.kind)) return [];
    const mention = validatedMention(candidate);
    if (!mention) return [];
    const id = JSON.stringify([mention.kind, mention.target]);
    if (seen.has(id)) return [];
    seen.add(id);
    return [mention];
  });
}

const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dateLabel = date => `${date.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1年$2月$3日')} ${new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', weekday: 'long' }).format(new Date(`${date}T00:00:00Z`))}`;

export function bindRichTextMentionPicker(dialog, { getCandidates, onPick, onDismiss }) {
  const document = dialog.ownerDocument, win = document.defaultView;
  const panel = dialog.querySelector('[data-rich-text-mention-panel]');
  const get = name => panel.querySelector(`[data-rich-text-mention-${name}]`);
  const search = get('search'), results = get('results'), datePanel = get('date-panel'), date = get('date'), status = get('status');
  const categoryButtons = [...panel.querySelectorAll('[data-rich-text-mention-category]')];
  const activeId = `sd-rich-mention-${++serial}`;
  results.id = `${activeId}-results`;
  search.setAttribute('role', 'combobox');
  search.setAttribute('aria-autocomplete', 'list');
  search.setAttribute('aria-controls', results.id);
  let all = [], matches = [], active = 0, category = 'all', anchor, loadError = false;
  const labels = new Map();

  function position() {
    if (panel.hidden) return;
    const bounds = dialog.getBoundingClientRect();
    const selected = anchor?.getBoundingClientRect();
    const rect = selected?.height && selected.bottom >= bounds.top && selected.top <= bounds.bottom ? selected : bounds;
    const margin = 8, gap = 5;
    const available = Math.max(0, bounds.height - 2 * margin);
    const width = Math.max(0, Math.min(450, bounds.width - 2 * margin));
    const below = bounds.bottom - rect.bottom - gap - margin, above = rect.top - bounds.top - gap - margin;
    let top = bounds.top + margin;
    let height = Math.min(340, available);
    panel.style.width = `${width}px`;
    if (below >= 150 || above >= 150) {
      const toTop = below < 255 && above > below;
      height = Math.min(340, toTop ? above : below);
      // The actual panel may be shorter than its maximum (e.g. one candidate).
      panel.style.maxHeight = `${height}px`;
      top = toTop ? rect.top - gap - panel.offsetHeight : rect.bottom + gap;
    }
    panel.style.maxHeight = `${height}px`;
    panel.style.left = `${Math.max(bounds.left + margin, Math.min(rect.left, bounds.right - width - margin))}px`;
    panel.style.top = `${Math.max(bounds.top + margin, Math.min(top, bounds.bottom - panel.offsetHeight - margin))}px`;
  }

  function highlight(scroll = false) {
    for (const [index, button] of [...results.children].entries()) button.setAttribute('aria-selected', String(index === active));
    const current = results.children[active];
    if (current) search.setAttribute('aria-activedescendant', current.id);
    else search.removeAttribute('aria-activedescendant');
    if (scroll) current?.scrollIntoView({ block: 'nearest' });
  }

  function paint() {
    const query = search.value.trim().toLocaleLowerCase('zh-CN');
    const matching = all.filter(candidate => (category === 'all' || candidate.kind === category)
      && (candidate.label.toLocaleLowerCase('zh-CN').includes(query) || candidate.target.toLocaleLowerCase('zh-CN').includes(query)));
    matches = category === 'date' ? [] : matching.slice(0, limit);
    active = 0;
    for (const button of categoryButtons) button.setAttribute('aria-pressed', String(button.dataset.richTextMentionCategory === category));
    results.hidden = category === 'date';
    results.replaceChildren(...matches.map(({ kind, target, label }, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.tabIndex = -1;
      button.id = `${activeId}-${index}`;
      button.dataset.richTextMentionTarget = target;
      button.dataset.richTextMentionIndex = String(index);
      button.setAttribute('role', 'option');
      button.innerHTML = icon(glyphs[kind], 16);
      const description = document.createElement('span');
      const name = document.createElement('span');
      name.textContent = name.title = label;
      description.append(name);
      if (labels.get(label) > 1) {
        const detail = document.createElement('small');
        detail.textContent = detail.title = target;
        description.append(detail);
      }
      button.append(description);
      return button;
    }));
    const message = loadError ? '无法读取联系人或文档。' : !matches.length ? (query ? '没有匹配的结果' : '暂无可选的联系人或文档')
      : matching.length > limit ? '请继续搜索以缩小范围' : '';
    status.textContent = message;
    status.hidden = category === 'date' || !message;
    datePanel.hidden = category !== 'date';
    highlight();
    position();
  }

  function close(restoreFocus = false) {
    if (panel.hidden) return;
    panel.hidden = true;
    search.setAttribute('aria-expanded', 'false');
    all = matches = [];
    labels.clear();
    results.replaceChildren();
    anchor = undefined;
    onDismiss(restoreFocus);
  }
  function chooseDate() {
    if (!date.reportValidity() || !/^\d{4}-\d{2}-\d{2}$/.test(date.value)) return;
    const value = validatedMention({ kind: 'date', target: date.value, label: dateLabel(date.value) });
    if (value) onPick(value);
  }

  search.addEventListener('input', event => { event.stopPropagation(); paint(); });
  get('dismiss').addEventListener('click', () => close(true));
  get('date-apply').addEventListener('click', chooseDate);
  panel.addEventListener('click', event => {
    const toggle = event.target.closest('[data-rich-text-mention-category]');
    if (toggle) {
      category = toggle.dataset.richTextMentionCategory;
      paint();
      if (category === 'date') date.focus();
    }
    const choice = event.target.closest('[data-rich-text-mention-index]');
    if (choice) onPick(matches[Number(choice.dataset.richTextMentionIndex)]);
  });
  const reposition = () => position();
  win.addEventListener('resize', reposition);
  dialog.addEventListener('scroll', reposition, true);
  return {
    isOpen: () => !panel.hidden,
    contains: target => panel.contains(target),
    open(range, query, focusSearch) {
      anchor = range;
      category = 'all';
      search.value = query;
      date.value = /^\d{4}-\d{2}-\d{2}$/.test(query) ? query : today();
      loadError = false;
      try { all = snapshotCandidates(getCandidates); }
      catch { all = []; loadError = true; }
      labels.clear();
      for (const { label } of all) labels.set(label, (labels.get(label) ?? 0) + 1);
      panel.hidden = false;
      search.setAttribute('aria-expanded', 'true');
      paint();
      if (focusSearch) search.focus({ preventScroll: true });
    },
    query(range, query) {
      anchor = range;
      search.value = query;
      paint();
    },
    keydown(event, typing) {
      if (panel.hidden || event.isComposing) return false;
      if (event.key === 'Escape') { event.preventDefault(); close(true); return true; }
      if (event.target === date && event.key === 'Enter') { event.preventDefault(); chooseDate(); return true; }
      if ((event.target !== search && !typing) || category === 'date' || event.ctrlKey || event.metaKey || event.altKey) return false;
      if (event.key === 'Enter' && matches[active]) { event.preventDefault(); onPick(matches[active]); return true; }
      if (!matches.length || !['ArrowUp', 'ArrowDown'].includes(event.key)) return false;
      event.preventDefault();
      active = (active + (event.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length;
      highlight(true);
      return true;
    },
    close,
    destroy() {
      close();
      win.removeEventListener('resize', reposition);
      dialog.removeEventListener('scroll', reposition, true);
    },
  };
}
