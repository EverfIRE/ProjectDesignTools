import { esc } from './smart-document-render.js';

const openSelector = '[data-smart-notifications-open]';
const triggerLabels = { checked: '状态已打勾', updated: '内容有变更', dueDate: '记录到期', contactAdded: '你被添加为联系人' };
const noticeTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function noticeMarkup(notice, canOpenRecord) {
  const time = new Date(notice.createdAt);
  const displayTime = Number.isFinite(time.getTime()) ? noticeTime.format(time) : '';
  const id = esc(notice.id);
  const unread = !notice.readAt;
  const location = [notice.tableTitle, notice.recordTitle].filter(Boolean).join(' · ');
  const openRecord = canOpenRecord ? `<button type="button" data-smart-notification-open-record="${id}">查看记录</button>` : '';
  const markRead = unread ? `<button type="button" data-smart-notification-mark-read="${id}">标为已读</button>` : '';
  return `<li data-smart-notification-id="${id}"${unread ? ' data-unread' : ''}>
    <div class="sd-notification-heading">
      <strong>${esc(notice.fieldTitle || (notice.trigger === 'contactAdded' ? '联系人提醒' : '自动任务'))}</strong>
      ${unread ? '<span class="sd-notification-unread">未读</span>' : ''}
      <time datetime="${esc(notice.createdAt)}">${esc(displayTime)}</time>
    </div>
    <p>${esc(triggerLabels[notice.trigger] ?? '自动任务通知')}</p>
    ${location ? `<p class="sd-note">${esc(location)}</p>` : ''}
    ${openRecord || markRead ? `<div class="sd-notification-actions">${openRecord}${markRead}</div>` : ''}
  </li>`;
}

export function bindSmartDocumentNotifications(element, { list, markRead, subscribe, resolveRecord, openRecord, projectInbox, localInbox }) {
  const owner = element.ownerDocument;
  const win = owner.defaultView;
  const inboxTitle = projectInbox ? '项目收件箱' : '络简收件箱';
  let layer, trigger, controller, opening, disposed = false;
  let notices = [], unread = 0, filter = 'all', error = '', rowsMarkup;
  let background = false, refreshPending = false;

  function canOpenRecord(notice) {
    try { return !!(openRecord && resolveRecord?.(notice)); }
    catch { return false; }
  }

  function paintBadge() {
    const opener = element.querySelector(openSelector);
    if (!opener) return;
    const count = opener.querySelector('[data-smart-notifications-count]') ?? element.querySelector('[data-smart-notifications-count]');
    if (count) {
      count.hidden = unread === 0;
      count.textContent = unread > 99 ? '99+' : String(unread);
    }
    opener.setAttribute('aria-label', unread ? `通知，${unread} 条未读` : '通知');
    opener.setAttribute('aria-expanded', String(!!layer));
  }

  function render() {
    if (!layer) return;
    for (const control of layer.querySelectorAll('[data-smart-notifications-filter]')) {
      control.setAttribute('aria-pressed', String(control.dataset.smartNotificationsFilter === filter));
    }
    const rows = filter === 'all' ? notices : notices.filter(notice => !notice.readAt);
    const listElement = layer.querySelector('[data-smart-notifications-list]');
    const markup = rows.map(notice => noticeMarkup(notice, canOpenRecord(notice))).join('');
    const loading = controller && !background;
    let restoreFocus;
    if (rowsMarkup !== markup) {
      const active = owner.activeElement;
      if (listElement.contains(active)) {
        restoreFocus = [...active.attributes].find(attribute => attribute.name.startsWith('data-smart-notification-'));
      }
      rowsMarkup = markup;
      listElement.innerHTML = markup;
    }
    listElement.hidden = !rows.length;
    for (const control of listElement.querySelectorAll('button')) control.disabled = !!(loading || opening);
    if (restoreFocus) {
      const selector = `[${restoreFocus.name}="${win.CSS.escape(restoreFocus.value)}"]:not(:disabled)`;
      (listElement.querySelector(selector) ?? layer.querySelector('[data-smart-notifications-filter][aria-pressed=true]'))?.focus({ preventScroll:true });
    }
    const status = layer.querySelector('[data-smart-notifications-status]');
    const message = loading ? '正在更新通知…' : error || (!rows.length
      ? (filter === 'unread' ? '没有未读通知' : '暂无通知') : '');
    status.textContent = message;
    status.classList.toggle('sd-error', !!error && !loading);
    status.hidden = !message;
  }

  async function load(request, { clearOnError = false, restoreAfter = false, passive = false } = {}) {
    controller?.abort();
    const pending = new win.AbortController();
    controller = pending;
    background = passive;
    refreshPending = false;
    error = '';
    if (!passive) render();
    try {
      const result = await request(pending.signal);
      if (pending.signal.aborted) return;
      if (!Array.isArray(result?.notices) || !Number.isSafeInteger(result.unread) || result.unread < 0) {
        throw Error('通知服务返回的内容无效');
      }
      ({ notices, unread } = result);
    } catch (failure) {
      if (pending.signal.aborted) return;
      error = failure?.message || '通知暂时无法更新';
      if (clearOnError) { notices = []; unread = 0; }
    } finally {
      if (controller === pending) {
        controller = undefined;
        background = false;
        paintBadge();
        render();
        if (restoreAfter && layer) layer.querySelector('[data-smart-notifications-filter][aria-pressed=true]')?.focus();
        flushPendingRefresh();
      }
    }
  }

  function refresh(passive = false) { return load(signal => list({ signal }), { clearOnError: true, passive }); }

  function flushPendingRefresh() {
    if (refreshPending && !controller && !opening && !disposed) void refresh(true);
  }

  function close(restoreFocus = true) {
    if (!layer) return;
    if (!background) {
      if (controller && subscribe) refreshPending = true;
      controller?.abort();
      controller = undefined;
    }
    opening = undefined;
    layer.remove();
    layer = undefined;
    rowsMarkup = undefined;
    paintBadge();
    if (restoreFocus) (trigger?.isConnected ? trigger : element.querySelector(openSelector))?.focus({ preventScroll: true });
    trigger = undefined;
    flushPendingRefresh();
  }

  async function openNoticeRecord(id) {
    const notice = notices.find(item => item.id === id);
    if (!notice) return;
    const inbox = layer;
    const active = () => layer === inbox && opening === inbox;
    opening = inbox;
    error = '';
    const focusFilter = () => inbox.querySelector('[data-smart-notifications-filter][aria-pressed=true]')?.focus();
    focusFilter();
    render();
    try {
      const focusTarget = await openRecord(notice, active);
      if (!focusTarget || !active()) return;
      close(false);
      focusTarget.focus({ preventScroll: true });
    } catch (failure) {
      if (active()) error = failure?.message || '暂时无法打开记录';
    } finally {
      if (active()) { opening = undefined; render(); flushPendingRefresh(); }
    }
  }

  function onLayerClick(event) {
    const control = event.target.closest('button');
    if (event.target === layer || control?.matches('[data-smart-notifications-close]')) { close(); return; }
    if (!control) return;
    const next = control.dataset.smartNotificationsFilter;
    if (next) { filter = next; render(); return; }
    if (control.disabled || (controller && !background) || opening) return;
    const recordNoticeId = control.dataset.smartNotificationOpenRecord;
    if (recordNoticeId) { void openNoticeRecord(recordNoticeId); return; }
    const readId = control.dataset.smartNotificationMarkRead;
    if (readId) {
      layer.querySelector('[data-smart-notifications-filter][aria-pressed=true]')?.focus();
      void load(signal => markRead(readId, { signal }), { restoreAfter: true });
    }
  }

  function onLayerKey(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.key !== 'Tab') return;
    const controls = [...layer.querySelectorAll('button:not(:disabled)')];
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey ? owner.activeElement === first : owner.activeElement === last) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }

  function open(opener, initialFilter = 'all') {
    if (!opener || opener.disabled || disposed || layer) return;
    trigger = opener;
    filter = initialFilter;
    layer = owner.createElement('div');
    layer.className = 'sd-notifications-layer';
    layer.innerHTML = `<section class="sd-notifications-pane" data-smart-notifications-pane role="dialog" aria-modal="true" aria-label="${inboxTitle}">
      <header><div><h3>${inboxTitle}</h3>${projectInbox && !localInbox ? '<small class="sd-note">项目成员共享已读状态。</small>' : ''}</div>
        <button type="button" data-smart-notifications-close aria-label="关闭收件箱">×</button></header>
      <div class="sd-notifications-filters" role="group" aria-label="筛选通知">
        <button type="button" data-smart-notifications-filter="all">全部</button>
        <button type="button" data-smart-notifications-filter="unread">未读</button>
      </div>
      <div class="sd-notifications-body">
        <p class="sd-note" data-smart-notifications-status role="status" hidden></p>
        <ol data-smart-notifications-list hidden></ol>
      </div>
    </section>`;
    layer.addEventListener('click', onLayerClick);
    layer.addEventListener('keydown', onLayerKey);
    element.append(layer);
    paintBadge();
    layer.querySelector('[data-smart-notifications-close]').focus();
    void refresh();
  }

  function onClick(event) {
    const opener = event.target.closest(openSelector);
    if (!opener || opener.disabled || disposed) return;
    if (layer) close();
    else open(opener);
  }

  element.addEventListener('click', onClick);
  const unsubscribe = subscribe?.(() => {
    refreshPending = true;
    flushPendingRefresh();
  });
  void refresh();
  return {
    close,
    open: initialFilter => open(element.querySelector(openSelector), initialFilter),
    openFilter: () => layer ? filter : undefined,
    destroy() {
      disposed = true;
      unsubscribe?.();
      close(false);
      controller?.abort();
      controller = undefined;
      element.removeEventListener('click', onClick);
    },
  };
}

export function bindSmartContactReminders(element, { cancel, canEdit, undo }) {
  const owner = element.ownerDocument, win = owner.defaultView;
  const pane = owner.createElement('aside');
  pane.className = 'sd-contact-reminder-feedback';
  pane.setAttribute('aria-label', '联系人提醒');
  pane.hidden = true;
  pane.innerHTML = '<div data-contact-reminder-queue></div><div data-contact-reminder-scheduled></div><p data-contact-reminder-message role="status" hidden></p>';
  element.append(pane);
  const queue = pane.querySelector('[data-contact-reminder-queue]');
  const scheduled = pane.querySelector('[data-contact-reminder-scheduled]');
  const status = pane.querySelector('[data-contact-reminder-message]');
  const batches = new Map(), seenReceipts = new Set();
  let expiryTimer, messageTimer, queueSignature;

  function reveal() {
    pane.hidden = !queue.childElementCount && !scheduled.childElementCount && status.hidden;
  }
  function announce(message = '', error = false) {
    win.clearTimeout(messageTimer);
    status.hidden = !message;
    status.textContent = message;
    status.classList.toggle('sd-error', error);
    if (message) messageTimer = win.setTimeout(() => announce(), 5000);
    reveal();
  }
  function update(entries, saving = false) {
    const signature = JSON.stringify([saving, entries.map(({ id, title, recipientIds, awaiting }) => [id, title, recipientIds.length, awaiting])]);
    if (queueSignature === signature) return;
    queueSignature = signature;
    queue.innerHTML = entries.map(({ id, title, recipientIds, awaiting }) => `<div><span>「${esc(title)}」${awaiting ? '等待保存确认' : `已为 ${recipientIds.length} 人选择提醒`}</span>${awaiting ? '' : `<button type="button" data-contact-reminder-undo="${esc(id)}"${saving ? ' disabled' : ''}>撤回提醒</button>`}</div>`).join('');
    reveal();
  }
  function updateScheduled() {
    win.clearTimeout(expiryTimer);
    const now = Date.now();
    for (const [id, batch] of batches) if (batch.cancelUntil <= now && !batch.request) batches.delete(id);
    scheduled.innerHTML = [...batches.values()].map(({ id, count, request }) => `<div><span>即将提醒 ${count} 人</span><button type="button" data-contact-reminder-cancel="${esc(id)}"${request ? ' disabled' : ''}>${request ? '正在取消…' : '取消发送'}</button></div>`).join('');
    const next = Math.min(...[...batches.values()].filter(batch => !batch.request).map(batch => batch.cancelUntil));
    if (Number.isFinite(next)) expiryTimer = win.setTimeout(updateScheduled, Math.max(0, next - now));
    reveal();
  }
  function accept(result) {
    const id = result?.batchId, count = result?.count, cancelUntil = result?.cancelUntil;
    if (!canEdit() || typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/u.test(id) || seenReceipts.has(id)
      || !Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(cancelUntil)) return;
    seenReceipts.add(id);
    if (seenReceipts.size > 256) seenReceipts.delete(seenReceipts.values().next().value);
    const now = Date.now();
    if (cancelUntil <= now) { announce(`已安排 ${count} 人的联系人提醒`); return; }
    batches.set(id, { id, count, cancelUntil: Math.min(cancelUntil, now + 5000) });
    updateScheduled();
  }
  async function cancelBatch(id) {
    const batch = batches.get(id);
    if (!batch || batch.request || !canEdit()) return;
    if (batch.cancelUntil <= Date.now()) { updateScheduled(); return; }
    const request = new win.AbortController();
    batch.request = request;
    updateScheduled();
    const timeout = win.setTimeout(() => request.abort(), 5000);
    const aborted = new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true }));
    try {
      const acknowledgment = await Promise.race([cancel(id, { signal: request.signal }), aborted]);
      if (batches.get(id) !== batch) return;
      if (acknowledgment?.canceled !== true) throw Error('联系人提醒未能取消');
      batches.delete(id);
      announce('已取消联系人提醒');
    } catch (error) {
      if (batches.get(id) === batch) announce(request.signal.aborted ? '取消提醒超时' : error.message || '暂时无法取消联系人提醒', true);
    } finally {
      win.clearTimeout(timeout);
      if (batches.get(id) === batch) batch.request = undefined;
      updateScheduled();
    }
  }
  pane.addEventListener('click', event => {
    const control = event.target.closest('button');
    if (!control || control.disabled || !canEdit()) return;
    if (control.hasAttribute('data-contact-reminder-undo')) {
      if (undo(control.dataset.contactReminderUndo)) announce('已撤回提醒，所选联系人已保留');
    } else if (control.hasAttribute('data-contact-reminder-cancel')) void cancelBatch(control.dataset.contactReminderCancel);
  });
  function reset() {
    for (const batch of batches.values()) batch.request?.abort();
    batches.clear();
    seenReceipts.clear();
    update([]);
    updateScheduled();
    announce();
  }
  return { accept, update, reset, destroy() { reset(); pane.remove(); } };
}
