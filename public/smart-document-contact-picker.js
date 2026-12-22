import { SMART_DOCUMENT_LIMITS } from './core/smart-document.js';
import { contactNameHints, smartContactLabel as nameOf, loadSmartActorAvatars, readSmartContacts, setSmartContactSelection, smartActorMarkup } from './smart-document-render.js';
import { contactSearchKey, wpsContactId } from './smart-document-contact-actor.js';
import { normalizeWpsAvatarUrl } from './wps-login.js';

const wpsPartnerMemberId = /^wps-partner:[a-f0-9]{64}$/u;
const partnerHandle = /^p_[a-f0-9]{32}$/u;
const partnerCursor = /^d_[a-f0-9]{32}$/u;
const maxDirectoryItems = 1000;
const maxDirectoryPages = 20;
const maxRecentContacts = 8;
const enterpriseCursor = /^[\x21-\x7e]{1,4096}$/u;
const validDirectoryPerson = (person, idPattern) => typeof person?.id === 'string' && idPattern.test(person.id)
  && typeof person.name === 'string' && Boolean(person.name.trim()) && person.name.length <= 128;
const directoryLabels = {
  table: { heading: '表格联系人', search: '搜索联系人' },
  recent: { heading: '最近联系人', search: '搜索最近联系人' },
  project: { heading: '当前项目的 WPS 成员', search: '搜索项目成员', scope: '项目成员' },
  enterprise: { heading: '企业通讯录', search: '搜索企业成员姓名', scope: '企业成员' },
};
const partnerLabels = {
  partners: { search: '搜索已加载的关联组织', scope: '关联组织' },
  departments: { search: '搜索已加载的部门', scope: '部门' },
  contacts: { search: '搜索已加载的成员', scope: '成员' },
};
let nextPickerId = 0;

export function smartContactDirectory(document) {
  const people = new Map();
  function remember(values) {
    for (const person of readSmartContacts(values)) {
      const known = people.get(person.id);
      if (!known || (!known.name && person.name)) people.set(person.id, person);
    }
  }
  for (const table of document.tables) {
    for (const field of table.fields.filter(field => field.type === 'contact')) {
      remember(field.defaultValue);
      for (const record of table.records) remember(record.values[field.id]);
    }
  }
  return people;
}

export function bindSmartContactPicker(editor, directory, canEdit, {
  listDirectory, listProjectParticipants, listEnterpriseDirectory, enterpriseDirectoryAvailable, listPartnerDirectory,
  reminderAddress, queueReminder, onDismiss, currentContact,
} = {}) {
  const owner = editor.ownerDocument, win = owner.defaultView;
  const lifetime = new win.AbortController();
  const hasProjectDirectory = typeof listDirectory === 'function';
  const hasProjectParticipants = typeof listProjectParticipants === 'function';
  const tableHeading = hasProjectParticipants ? '项目成员和表格联系人' : directoryLabels.table.heading;
  const hasEnterpriseDirectory = typeof listEnterpriseDirectory === 'function' && enterpriseDirectoryAvailable !== false;
  const hasPartnerDirectory = typeof listPartnerDirectory === 'function';
  const sources = [hasProjectDirectory && ['project', '项目成员'], hasEnterpriseDirectory && ['enterprise', '企业通讯录'],
    hasPartnerDirectory && ['partner', '关联组织']].filter(Boolean);
  const hasDirectory = sources.length > 0;
  let active, recentPeople = new Map();
  const canChange = (control, trigger) => canEdit() && control?.isConnected && trigger?.isConnected && !control.disabled && !trigger.disabled;

  function rememberContact(person) {
    recentPeople.delete(person.id);
    recentPeople = new Map([[person.id, person], ...[...recentPeople].slice(0, maxRecentContacts - 1)]);
  }

  function changeSelection(control, people) {
    setSmartContactSelection(control, people);
    control.dispatchEvent(new win.Event('input', { bubbles: true }));
  }

  function close(focus = false, enqueue = true) {
    if (!active) return;
    const { trigger, control, popup, dialog, listeners, remind } = active;
    active = undefined;
    if (enqueue && !lifetime.signal.aborted) remind?.();
    listeners.abort();
    if (dialog?.open) dialog.close();
    dialog?.remove();
    popup.remove();
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('aria-controls');
    if (focus && trigger.isConnected) trigger.focus({ preventScroll: true });
    if (enqueue && !lifetime.signal.aborted) onDismiss?.(control);
  }

  function reset() {
    close(false, false);
    recentPeople.clear();
  }

  function open(trigger) {
    if (active?.trigger === trigger) { close(true); return; }
    close();
    const container = trigger.parentElement;
    const control = container.querySelector('[data-contact-value]');
    if (!canChange(control, trigger)) return;
    const trackRecent = Boolean(control.dataset.cellField || control.dataset.formField);
    let selected = new Map(readSmartContacts(control.value).map(person => [person.id, person]));
    const supportsReminder = container.hasAttribute('data-contact-notice');
    const address = supportsReminder ? reminderAddress?.(control) : undefined;
    const initiallySelected = address ? new Set(selected.keys()) : undefined;
    let tablePeople = new Map([...directory(), ...selected]);
    for (const [id, person] of recentPeople) if (!tablePeople.has(id)) tablePeople.set(id, person);
    const account = currentContact?.();
    const self = account && wpsContactId.test(account.id) ? account : undefined;
    const origins = new Map();
    if (self) {
      origins.set(self.id, '项目成员');
      tablePeople.delete(self.id);
      tablePeople = new Map([[self.id, self], ...tablePeople]);
    }
    const participantAvatars = new Map();
    const directoryMembers = new Map(), loadedCursors = new Set();
    const directoryAvatars = new Map();
    const partnerPath = [];
    let source = 'table', tableSearch = '', request, nextCursor, directoryMessage = '', selectionMessage = '', directoryDraft;
    let lookup, composing = false;
    let participantsPending = false, participantsMessage = '';
    let reachedLimit = false, retryDirectory = false, partnerKind = 'partners';
    const host = trigger.closest('.sd-panel') || editor;
    const popup = owner.createElement('div');
    popup.id = `sd-contact-picker-${++nextPickerId}`;
    popup.className = 'sd-contact-picker';
    popup.setAttribute('popover', 'manual');
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-label', trigger.getAttribute('aria-label'));
    const headingId = `${popup.id}-people`;
    const reminderId = `${popup.id}-reminder`;
    popup.innerHTML = `<input type="search" data-contact-search placeholder="搜索" aria-label="搜索联系人" maxlength="256" autocomplete="off">
      <p class="sd-contact-people-heading" id="${headingId}" data-contact-heading>${tableHeading}</p>
      <div class="sd-contact-people" data-contact-people role="group" aria-labelledby="${headingId}"></div>
      <button type="button" data-contact-search-more hidden>继续搜索</button>
      <button type="button" data-contact-add hidden>＋ 添加本机联系人</button>
      ${hasDirectory ? '<button type="button" data-contact-directory-open>从通讯录选择</button>' : ''}
      <p role="status" data-contact-status></p>
      ${supportsReminder ? `<div class="sd-contact-reminder" data-contact-reminder>
        <label><input type="checkbox" ${address ? 'data-contact-reminder-toggle checked' : 'disabled'} aria-describedby="${reminderId}">消息提醒对方</label>
        <p id="${reminderId}">${address ? '保存后向新选中的 WPS 项目成员发送络简通知' : reminderAddress ? '此处不发送联系人通知' : 'WPS 通知服务未连接'}</p>
      </div>` : ''}`;
    host.append(popup);
    const dialog = hasDirectory ? owner.createElement('dialog') : undefined;
    if (dialog) {
      dialog.className = 'sd-contact-directory-dialog';
      dialog.setAttribute('data-contact-directory-dialog', '');
      dialog.setAttribute('aria-labelledby', `${popup.id}-directory-title`);
      dialog.innerHTML = `<header><h3 id="${popup.id}-directory-title">从通讯录选择</h3></header>
        <div class="sd-contact-directory-body">
          <div class="sd-contact-directory-browser">
            <div class="sd-contact-directory-sources" data-contact-directory-sources role="group" aria-label="通讯录来源">
              ${[['recent', '最近'], ...sources].map(([id, label]) => `<button type="button" data-contact-source="${id}" data-contact-${id}-open aria-pressed="false">${label}</button>`).join('')}
            </div>
            ${hasPartnerDirectory ? `<div class="sd-contact-directory-sources" data-contact-partner-navigation role="group" aria-label="关联组织目录" hidden>
              <button type="button" data-contact-partner-back>返回上一级</button>
              <button type="button" data-contact-partner-kind="departments" aria-pressed="false">部门</button>
              <button type="button" data-contact-partner-kind="contacts" aria-pressed="false">成员</button>
            </div>` : ''}
            <div class="sd-contact-directory-results" data-contact-directory-results></div>
            ${hasEnterpriseDirectory || hasPartnerDirectory ? `<button type="button" data-contact-directory-more${hasEnterpriseDirectory ? ' data-contact-enterprise-more' : ''} hidden>加载更多</button>` : ''}
          </div>
          <div class="sd-contact-directory-summary">
            <p id="${popup.id}-directory-selected-label" data-contact-directory-selection-label></p>
            <div class="sd-contact-directory-selected" data-contact-directory-selected role="group" aria-labelledby="${popup.id}-directory-selected-label"></div>
          </div>
        </div>
        <footer><button type="button" data-contact-directory-back data-contact-directory-cancel>取消</button>
          <button type="button" data-contact-directory-confirm disabled>确定</button></footer>`;
    }
    const search = popup.querySelector('[data-contact-search]'), list = popup.querySelector('[data-contact-people]');
    const searchMore = popup.querySelector('[data-contact-search-more]');
    if (hasEnterpriseDirectory) search.placeholder = '搜索表格联系人或企业成员';
    const add = popup.querySelector('[data-contact-add]'), status = popup.querySelector('[data-contact-status]');
    const heading = popup.querySelector('[data-contact-heading]');
    const statusAfter = status.nextElementSibling, directoryButton = popup.querySelector('[data-contact-directory-open]');
    const back = dialog?.querySelector('[data-contact-directory-back]'), confirm = dialog?.querySelector('[data-contact-directory-confirm]');
    const sourceControls = dialog?.querySelector('[data-contact-directory-sources]');
    const partnerNavigation = dialog?.querySelector('[data-contact-partner-navigation]');
    const more = dialog?.querySelector('[data-contact-directory-more]');
    const results = dialog?.querySelector('[data-contact-directory-results]');
    const directorySelected = dialog?.querySelector('[data-contact-directory-selected]');
    const directorySelectionLabel = dialog?.querySelector('[data-contact-directory-selection-label]');
    const editable = () => canChange(control, trigger);
    function currentPeople() {
      if (lookup) return source === 'table' ? new Map([...tablePeople, ...lookup.people]) : lookup.people;
      if (source === 'table') return tablePeople;
      if (source !== 'recent') return directoryMembers;
      return new Map([...recentPeople.keys()].map(id => [id, tablePeople.get(id)]));
    }
    const currentLabels = () => source === 'partner' ? partnerLabels[partnerKind] : directoryLabels[source];
    const isPaged = () => source === 'partner' || source === 'enterprise';
    const multiple = container.dataset.multipleContacts !== 'false';
    function selectionChanged() {
      const originalIds = [...selected.keys()];
      return directoryDraft.size !== selected.size || [...directoryDraft.keys()].some((id, index) => id !== originalIds[index]);
    }

    function position() {
      if (directoryDraft) return;
      const rect = container.getBoundingClientRect(), width = Math.min(320, win.innerWidth - 16);
      popup.style.width = `${width}px`;
      popup.style.left = `${Math.max(8, Math.min(rect.left, win.innerWidth - width - 8))}px`;
      const above = rect.top - 8, below = win.innerHeight - rect.bottom - 8;
      const flip = below < 280 && above > below;
      popup.style.maxHeight = `${Math.max(80, Math.min(380, flip ? above : below))}px`;
      popup.style.top = `${Math.max(8, flip ? rect.top - popup.offsetHeight - 4 : rect.bottom + 4)}px`;
    }
    function describePerson(option, person, hints) {
      const hint = hints.get(person.id);
      const me = person.id === self?.id;
      if (!me && !hint && !lookup?.people.has(person.id)) return;
      const origin = me ? '我' : origins.get(person.id) ?? '表格联系人';
      const info = hint ? origin + ' · ' + hint : origin;
      option.querySelector('.sd-contact-person').dataset.contactHint = info;
      option.setAttribute('aria-description', info);
      option.title = nameOf(person) + ' · ' + info;
    }
    function paintDirectorySelection() {
      const hints = contactNameHints([...directoryDraft.values()]);
      directorySelectionLabel.textContent = directoryDraft.size ? `已选择 ${directoryDraft.size}` : '暂未选择数据';
      directorySelected.replaceChildren(...[...directoryDraft.values()].map(person => {
        const option = owner.createElement('button');
        option.type = 'button';
        option.dataset.contactDirectoryRemove = person.id;
        option.setAttribute('aria-label', `移除${nameOf(person)}`);
        option.innerHTML = `${directoryActorMarkup(person)}<span aria-hidden="true">×</span>`;
        describePerson(option, person, hints);
        return option;
      }));
      loadSmartActorAvatars(directorySelected);
      confirm.disabled = !selectionChanged() || !editable();
    }
    function directoryActorMarkup({ id, name }) {
      const avatarUrl = directoryAvatars.get(id) ?? participantAvatars.get(id);
      return smartActorMarkup({ id, name, avatarUrl });
    }
    function listHeading(label, recent = false) {
      const title = owner.createElement('p');
      title.className = 'sd-contact-people-heading';
      title.toggleAttribute('data-contact-recent-heading', recent);
      title.textContent = label;
      return title;
    }
    function paint() {
      const focused = owner.activeElement?.dataset.contactPerson || owner.activeElement?.dataset.contactPartnerEntry;
      const paged = isPaged(), browse = source === 'partner' && partnerKind !== 'contacts';
      const fromTable = source === 'table' || source === 'recent';
      const pending = lookup?.pending || !lookup && request || fromTable && participantsPending;
      const scrollTop = focused || lookup || paged && owner.activeElement === more ? list.scrollTop : 0;
      const query = contactSearchKey(search.value);
      if (source === 'table') heading.textContent = lookup ? '联系人和企业成员' : tableHeading;
      const people = currentPeople();
      const all = [...people.values()];
      const hints = browse ? new Map() : contactNameHints(all);
      const myself = self && people.has(self.id) && ['我', '本人'].includes(query);
      const matches = !query ? all : all.filter(person => contactSearchKey(nameOf(person)).includes(query)
        || !browse && (person.id.toLocaleLowerCase('zh-CN').includes(query) || myself && person.id === self.id));
      if (lookup) matches.sort((a,b) => Number(contactSearchKey(nameOf(b)) === query) - Number(contactSearchKey(nameOf(a)) === query));
      const recent = source === 'recent' ? matches
        : source === 'table' && !query ? [...recentPeople.keys()].map(id => people.get(id)) : [];
      const recentMatches = new Set(recent.map(person => person.id));
      const ordered = recent.length ? [...recent, ...matches.filter(person => !recentMatches.has(person.id))] : matches;
      const items = (paged || lookup ? ordered : ordered.slice(0, 120)).map(person => {
        const option = owner.createElement('button');
        option.type = 'button';
        if (browse) {
          option.dataset.contactPartnerEntry = person.id;
          option.textContent = person.name;
          return option;
        }
        option.dataset.contactPerson = person.id;
        option.toggleAttribute('data-contact-recent', recentMatches.has(person.id));
        option.innerHTML = `${directoryActorMarkup(person)}<span data-contact-check aria-hidden="true"></span>`;
        describePerson(option, person, hints);
        option.setAttribute('aria-pressed', String((directoryDraft ?? selected).has(person.id)));
        return option;
      });
      if (source === 'table' && recent.length) {
        if (items.length > recent.length) items.splice(recent.length, 0, listHeading('其他联系人'));
        items.unshift(listHeading('最近', true));
      }
      list.replaceChildren(...items);
      loadSmartActorAvatars(list);
      list.setAttribute('aria-busy', String(Boolean(pending)));
      if (!matches.length && !pending && !(lookup ? lookup.error : directoryMessage)) {
        if (lookup) list.textContent = '未找到匹配的联系人';
        else if (paged) {
          const { scope } = currentLabels();
          list.textContent = nextCursor || reachedLimit ? `已加载的${scope}中没有匹配项` : query ? '未搜索到匹配的数据' : `暂无${scope}`;
        }
        else if (query && directoryDraft) list.textContent = '未搜索到匹配的数据';
        else if (source === 'recent') list.textContent = '暂无最近联系人';
        else list.textContent = query ? '没有匹配的联系人' : source === 'project' ? '暂无项目成员' : '暂无联系人';
      }
      if (!paged && !lookup && matches.length > 120) {
        const remaining = owner.createElement('p');
        remaining.textContent = '请继续搜索以缩小联系人范围';
        list.append(remaining);
      }
      add.hidden = source !== 'table' || pending || !query || myself || matches.some(person =>
        contactSearchKey(nameOf(person)) === query || hints.get(person.id)?.toLocaleLowerCase('zh-CN') === query);
      const canContinue = lookup && !lookup.pending && (lookup.cursor || lookup.error);
      searchMore.hidden = source !== 'table' || !canContinue;
      searchMore.textContent = lookup?.error ? '重试企业搜索' : '继续搜索企业成员';
      if (more) {
        const restoreSearch = owner.activeElement === more;
        more.hidden = lookup ? source !== 'enterprise' || !canContinue : !paged || !(nextCursor || retryDirectory);
        more.setAttribute('aria-disabled', String(Boolean(lookup ? lookup.pending : request)));
        more.textContent = lookup ? lookup.error ? '重试' : '继续搜索' : retryDirectory ? '重试' : '加载更多';
        if (restoreSearch && more.hidden) search.focus({ preventScroll: true });
      }
      const searchStatus = lookup?.pending ? '正在搜索企业通讯录…' : lookup?.error || (lookup?.cursor ? '还有更多结果，可继续搜索或补全姓名' : '');
      status.textContent = selectionMessage || (lookup ? searchStatus : directoryMessage) || (fromTable ? participantsMessage : '')
        || (!lookup && reachedLimit ? source === 'enterprise' ? '请输入姓名搜索更多企业成员' : `已达到本次浏览上限，可搜索已加载${currentLabels().scope}` : '');
      list.scrollTop = scrollTop;
      if (focused) Array.from(list.children).find(option => (option.dataset.contactPerson || option.dataset.contactPartnerEntry) === focused)?.focus({ preventScroll: true });
      if (directoryDraft) paintDirectorySelection();
      position();
    }

    function select(person) {
      if (!editable()) { close(); return; }
      if (!person) return;
      const selection = directoryDraft ?? selected;
      if (selection.has(person.id)) selection.delete(person.id);
      else {
        if (!multiple) selection.clear();
        if (selection.size >= SMART_DOCUMENT_LIMITS.options) {
          selectionMessage = `最多选择 ${SMART_DOCUMENT_LIMITS.options} 位联系人`;
          paint();
          return;
        }
        selection.set(person.id, person);
        if (!directoryDraft) {
          tablePeople.set(person.id, person);
          if (trackRecent) rememberContact(person);
        }
      }
      selectionMessage = '';
      if (directoryDraft) { paint(); return; }
      changeSelection(control, [...selected.values()]);
      if (!multiple) close(true);
      else paint();
    }

    const listeners = new win.AbortController(), signal = listeners.signal;
    async function loadProjectParticipants() {
      participantsPending = true;
      participantsMessage = '正在读取项目成员…';
      paint();
      const isCurrent = () => !signal.aborted && editable();
      try {
        const result = await listProjectParticipants({ signal });
        if (!isCurrent()) return;
        if (!Array.isArray(result?.contacts)) throw Error('项目成员数据无效');
        let participants = new Map();
        for (const person of result.contacts) {
          if (!validDirectoryPerson(person, wpsContactId)) continue;
          origins.set(person.id, '项目成员');
          participants.set(person.id, { id:person.id, name:person.name });
          const avatarUrl = normalizeWpsAvatarUrl(person.avatarUrl);
          if (avatarUrl) participantAvatars.set(person.id, avatarUrl);
        }
        for (const [id, person] of tablePeople) if (!participants.has(id)) participants.set(id, person);
        if (self) {
          const current = self.name ? self : participants.get(self.id);
          participants.delete(self.id);
          participants = new Map([[self.id, current], ...participants]);
        }
        tablePeople = participants;
        participantsMessage = '';
      } catch {
        if (isCurrent()) participantsMessage = '无法读取项目成员，重新打开可重试';
      } finally {
        participantsPending = false;
        if ((source === 'table' || source === 'recent') && isCurrent()) paint();
      }
    }
    function showSource(nextSource, initialSearch = '') {
      source = nextSource;
      const { heading: label, search: searchLabel } = currentLabels();
      heading.textContent = source === 'table' ? tableHeading
        : source === 'partner' && partnerPath.length ? partnerPath.map(entry => entry.name).join(' / ') : label ?? '关联组织';
      if (sourceControls) {
        for (const button of sourceControls.children) button.setAttribute('aria-pressed', String(button.dataset.contactSource === source));
      }
      if (partnerNavigation) {
        partnerNavigation.hidden = source !== 'partner' || !partnerPath.length;
        for (const button of partnerNavigation.querySelectorAll('[data-contact-partner-kind]')) {
          button.setAttribute('aria-pressed', String(button.dataset.contactPartnerKind === partnerKind));
        }
      }
      search.value = source === 'table' ? tableSearch : initialSearch;
      search.setAttribute('aria-label', searchLabel);
      search.placeholder = source === 'table' && hasEnterpriseDirectory ? '搜索表格联系人或企业成员' : isPaged() ? searchLabel : '搜索';
      list.scrollTop = 0;
      paint();
      (source === 'table' ? directoryButton : search).focus({ preventScroll: true });
    }
    function abortDirectory() {
      stopSearch();
      request?.abort();
      request = undefined;
    }
    function stopSearch() {
      if (!lookup) return;
      win.clearTimeout(lookup.timer);
      lookup.controller.abort();
      lookup = undefined;
    }
    // Browsing keeps its own cursor and selection. A name search starts at
    // the first authorized department, regardless of how far browsing got.
    function searchChanged() {
      stopSearch();
      selectionMessage = '';
      list.scrollTop = 0;
      const name = search.value.trim();
      if (hasEnterpriseDirectory && !composing && name && (source === 'enterprise' || source === 'table')) {
        if (source === 'enterprise' && request) {
          // A late browse error must not reset the new search or its cursor.
          request.abort();
          request = undefined;
          directoryMessage = '';
        }
        const job = lookup = { name, key:contactSearchKey(name), people:new Map(), cursors:new Set(), controller:new win.AbortController(), pending:true };
        job.timer = win.setTimeout(() => void findEnterprise(job), 260);
      } else if (source === 'enterprise' && !name && !loadedCursors.size && !request && !directoryMessage) {
        void loadDirectory();
      }
      paint();
    }
    async function findEnterprise(job) {
      const current = () => lookup === job && !signal.aborted && editable() && search.value.trim() === job.name;
      if (!current()) return;
      job.pending = true;
      job.error = '';
      paint();
      const start = job.people.size;
      try {
        do {
          const result = await listEnterpriseDirectory({query:job.name, cursor:job.cursor, signal:job.controller.signal});
          if (!current()) return;
          if (result?.available === false) {
            job.cursor = undefined;
            if (source === 'enterprise') job.error = '企业通讯录未启用';
            return;
          }
          if (!result?.available || !Array.isArray(result.contacts)) throw Error('通讯录数据无效');
          const next = result.nextCursor;
          if (next !== undefined && (typeof next !== 'string' || !enterpriseCursor.test(next) || job.cursors.has(next)))
            throw Error('通讯录分页无效');
          for (const person of result.contacts) {
            if (!validDirectoryPerson(person, wpsContactId) || !contactSearchKey(person.name).includes(job.key)) continue;
            job.people.set(person.id, { id:person.id, name:person.name });
            if (!origins.has(person.id)) origins.set(person.id, '企业成员');
            const avatar = normalizeWpsAvatarUrl(person.avatarUrl);
            if (avatar) directoryAvatars.set(person.id, avatar);
          }
          job.cursor = next;
          if (next) job.cursors.add(next);
          if (result.contacts.length) paint();
        } while (job.cursor && job.people.size - start < 50 && current());
      } catch (error) {
        if (!current()) return;
        if (error.code === 'INVALID_DIRECTORY_CURSOR') {
          job.cursor = undefined;
          job.cursors.clear();
          job.people.clear();
        }
        job.error = error.code === 'RATE_LIMITED' ? '查询较频繁，请稍后重试' : '企业通讯录搜索未完成，请重试';
      } finally {
        if (current()) { job.pending = false; paint(); }
      }
    }
    function continueSearch() {
      if (lookup && !lookup.pending && (lookup.cursor || lookup.error)) void findEnterprise(lookup);
    }
    async function loadDirectory(cursor) {
      if (!editable() || source === 'table' || request) return;
      const requestedSource = source, enterprise = source === 'enterprise', partner = source === 'partner';
      const paged = isPaged(), { scope } = currentLabels();
      const validId = partner ? (partnerKind === 'contacts' ? wpsPartnerMemberId : partnerHandle) : wpsContactId;
      const validCursor = partner ? partnerCursor : enterpriseCursor;
      const pending = new win.AbortController();
      request = pending;
      selectionMessage = '';
      retryDirectory = false;
      directoryMessage = `正在读取${scope}…`;
      paint();
      const isCurrent = () => request === pending && source === requestedSource && !signal.aborted && editable();
      try {
        const args = { cursor, signal: pending.signal };
        const result = partner ? await listPartnerDirectory({ ...args, kind: partnerKind, parent: partnerPath.at(-1)?.id })
          : enterprise ? await listEnterpriseDirectory(args) : await listDirectory({ signal: pending.signal });
        if (!isCurrent()) return;
        if (paged && result?.available === false) {
          directoryMembers.clear();
          nextCursor = undefined;
          directoryMessage = partner ? '关联组织通讯录未启用' : '企业通讯录未启用';
          return;
        }
        const items = partner ? result?.items : result?.contacts;
        if (!Array.isArray(items) || (paged && result.available !== true)) throw Error('通讯录数据无效');
        const following = paged ? result.nextCursor : undefined;
        if (following !== undefined && (typeof following !== 'string' || !validCursor.test(following)
          || following === cursor || loadedCursors.has(following))) throw Error('通讯录分页无效');
        for (const member of items) {
          if (!validDirectoryPerson(member, validId)) continue;
          if (paged && directoryMembers.size >= maxDirectoryItems && !directoryMembers.has(member.id)) { reachedLimit = true; break; }
          directoryMembers.set(member.id, { id: member.id, name: member.name });
          if (requestedSource === 'project') origins.set(member.id, '项目成员');
          else if (enterprise && !origins.has(member.id)) origins.set(member.id, '企业成员');
          else if (partner && partnerKind === 'contacts') origins.set(member.id, '关联组织');
          if (requestedSource === 'project' || enterprise) {
            const avatarUrl = normalizeWpsAvatarUrl(member.avatarUrl);
            if (avatarUrl) directoryAvatars.set(member.id, avatarUrl);
            else directoryAvatars.delete(member.id);
          }
        }
        if (paged) {
          loadedCursors.add(cursor);
          reachedLimit ||= Boolean(following && (loadedCursors.size >= maxDirectoryPages || directoryMembers.size >= maxDirectoryItems));
          nextCursor = reachedLimit ? undefined : following;
        }
        directoryMessage = '';
      } catch (error) {
        if (!isCurrent()) return;
        if (paged && error?.code === 'INVALID_DIRECTORY_CURSOR') {
          resetDirectory();
          retryDirectory = true;
          if (partner) {
            partnerPath.length = 0;
            partnerKind = 'partners';
            directoryMessage = '通讯录位置已失效，请重试以重新加载组织列表';
            showSource('partner');
          } else {
            directoryMessage = '企业通讯录分页已失效，请重试以加载最新名单';
            paint();
          }
          return;
        }
        retryDirectory = paged;
        directoryMessage = `无法读取${scope}，${paged ? '请重试' : '请返回后重试'}`;
      } finally {
        if (isCurrent()) { request = undefined; paint(); }
      }
    }
    function resetDirectory() {
      abortDirectory();
      directoryMembers.clear();
      loadedCursors.clear();
      nextCursor = undefined;
      directoryMessage = selectionMessage = '';
      reachedLimit = retryDirectory = false;
    }
    function switchSource(nextSource) {
      if (!editable() || source === nextSource) return;
      const name = nextSource === 'enterprise' && source !== 'partner' ? search.value : '';
      if (source === 'table') tableSearch = search.value;
      resetDirectory();
      partnerPath.length = 0;
      partnerKind = 'partners';
      showSource(nextSource, name);
      if (name.trim()) searchChanged();
      else if (nextSource !== 'table' && nextSource !== 'recent') void loadDirectory();
    }
    function browsePartner(kind) {
      resetDirectory();
      partnerKind = kind;
      showSource('partner');
      void loadDirectory();
    }
    function openDirectory() {
      if (!editable() || directoryDraft) return;
      directoryDraft = new Map(selected);
      directoryAvatars.clear();
      popup.hidePopover();
      results.append(search, heading, list, status);
      host.append(dialog);
      dialog.showModal();
      switchSource(search.value.trim() && hasEnterpriseDirectory ? 'enterprise' : sources[0][0]);
    }
    function finishDirectory(accept = false) {
      if (!directoryDraft) return;
      if (!editable()) { close(false, false); return; }
      const accepted = accept && selectionChanged() ? directoryDraft : undefined;
      directoryDraft = undefined;
      directoryAvatars.clear();
      resetDirectory();
      dialog.close();
      dialog.remove();
      for (const node of [search, heading, list]) popup.insertBefore(node, searchMore);
      popup.insertBefore(status, statusAfter);
      if (accepted) {
        if (trackRecent) for (const [id, person] of accepted) if (!selected.has(id)) rememberContact(person);
        selected = accepted;
        for (const [id, person] of selected) tablePeople.set(id, person);
        changeSelection(control, [...selected.values()]);
        if (!multiple) { close(true); return; }
      }
      popup.showPopover();
      showSource('table');
      if (tableSearch.trim()) searchChanged();
    }
    const remind = address && (() => {
      if (!editable() || !popup.querySelector('[data-contact-reminder-toggle]').checked) return;
      const recipientIds = [...selected.keys()].filter(id => wpsContactId.test(id) && !initiallySelected.has(id));
      if (recipientIds.length) queueReminder?.(address, recipientIds);
    });
    active = { trigger, control, popup, dialog, listeners, remind };
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-controls', popup.id);
    popup.showPopover?.();
    if (hasProjectParticipants) void loadProjectParticipants();
    else paint();
    search.focus({ preventScroll: true });
    search.addEventListener('compositionstart', () => { composing = true; stopSearch(); }, { signal });
    search.addEventListener('compositionend', () => { composing = false; searchChanged(); }, { signal });
    search.addEventListener('input', searchChanged, { signal });
    searchMore.addEventListener('click', continueSearch, { signal });
    list.addEventListener('click', event => {
      const entryId = event.target.closest('[data-contact-partner-entry]')?.dataset.contactPartnerEntry;
      const entry = entryId && directoryMembers.get(entryId);
      if (entry && editable()) {
        partnerPath.push(entry);
        browsePartner('contacts');
        return;
      }
      const id = event.target.closest('[data-contact-person]')?.dataset.contactPerson;
      if (id) select(currentPeople().get(id));
    }, { signal });
    add.addEventListener('click', () => {
      const name = search.value.trim();
      if (!name || add.hidden || !editable()) return;
      const bytes = win.crypto.getRandomValues(new Uint8Array(16));
      const id = `local_contact_${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
      const person = { id, name };
      select(person);
    }, { signal });
    directoryButton?.addEventListener('click', openDirectory, { signal });
    back?.addEventListener('click', () => finishDirectory(), { signal });
    confirm?.addEventListener('click', () => finishDirectory(true), { signal });
    directorySelected?.addEventListener('click', event => {
      const id = event.target.closest('[data-contact-directory-remove]')?.dataset.contactDirectoryRemove;
      if (id && directoryDraft?.delete(id)) { paint(); search.focus({ preventScroll:true }); }
    }, { signal });
    dialog?.addEventListener('cancel', event => { event.preventDefault(); event.stopPropagation(); finishDirectory(); }, { signal });
    dialog?.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault(); event.stopPropagation(); finishDirectory();
    }, { signal });
    sourceControls?.addEventListener('click', event => {
      const nextSource = event.target.closest('[data-contact-source]')?.dataset.contactSource;
      if (nextSource) switchSource(nextSource);
    }, { signal });
    partnerNavigation?.addEventListener('click', event => {
      if (!editable() || source !== 'partner' || !partnerPath.length) return;
      if (event.target.closest('[data-contact-partner-back]')) {
        partnerPath.pop();
        browsePartner(partnerPath.length ? 'departments' : 'partners');
      } else {
        const kind = event.target.closest('[data-contact-partner-kind]')?.dataset.contactPartnerKind;
        if (kind && kind !== partnerKind) browsePartner(kind);
      }
    }, { signal });
    more?.addEventListener('click', () => {
      if (lookup) continueSearch();
      else if (isPaged() && (nextCursor || retryDirectory)) void loadDirectory(nextCursor);
    }, { signal });
    signal.addEventListener('abort', abortDirectory, { once: true });
    popup.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }, { signal });
    owner.addEventListener('pointerdown', event => {
      if (!dialog?.contains(event.target) && !popup.contains(event.target) && !trigger.contains(event.target)) close();
    }, { signal, capture: true });
    owner.addEventListener('scroll', event => {
      if (!popup.contains(event.target)) position();
    }, { signal, capture: true });
    win.addEventListener('resize', position, { signal });
  }

  editor.addEventListener('click', event => {
    const remove = event.target.closest('[data-contact-remove]');
    if (remove) {
      const container = remove.closest('.sd-contact-control');
      const control = container.querySelector('[data-contact-value]');
      const trigger = container.querySelector('[data-contact-open]');
      if (remove.disabled || !canChange(control, trigger)) return;
      const id = remove.dataset.contactRemove;
      const people = readSmartContacts(control.value);
      const index = people.findIndex(person => person.id === id);
      if (index < 0) return;
      if (active?.trigger === trigger) close();
      changeSelection(control, people.filter(person => person.id !== id));
      const remaining = container.querySelectorAll('[data-contact-remove]');
      (remaining[Math.min(index, remaining.length - 1)] ?? trigger).focus({ preventScroll: true });
      return;
    }
    const trigger = event.target.closest('[data-contact-open]');
    if (trigger && !trigger.disabled) open(trigger);
  }, { signal: lifetime.signal });
  return { dismiss: close, isOpen: () => !!active, reset, destroy() { lifetime.abort(); reset(); } };
}
