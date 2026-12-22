'use strict';
export const wpsPicker=(()=>{
const esc = value => String(value??'').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
function icon(id){
  const extra={folder:'M3 6h7l2 2h9v12H3z',users:'M16 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M17 4a4 4 0 0 1 0 7M22 20v-2a4 4 0 0 0-4-4',search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',chevron:'M9 5l7 7-7 7',close:'M6 6l12 12M6 18L18 6'};
  return '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+extra[id]+'"/></svg>';
}
const identity = (type, companyId, id) => JSON.stringify([type, companyId, id]);
const userGrant = ({ companyId, userId, role }) => ({ companyId, userId, role });
const groupGrant = ({ companyId, groupId, role, kind }) => ({ companyId, groupId, role, ...(kind ? {kind} : {}) });
const roles={deny:'不可见',reader:'可阅读',downloader:'可下载',editor:'可编辑',manager:'可管理'};
const kinds = { departments:'部门', users:'人员', groups:'用户组', groupUsers:'组内成员' };
const limit = { user:200, group:50 };

function wpsAccessPickerFields(access) {
  return `<section data-wps-access-picker class="wps-picker" aria-label="项目访问权限">
    <input type="hidden" name="wpsMembers" value="${esc(JSON.stringify((access.wpsMembers || []).map(userGrant)))}">
    <input type="hidden" name="wpsGroups" value="${esc(JSON.stringify((access.wpsGroups || []).map(groupGrant)))}">
    <div class="wps-picker-heading"><strong>添加成员</strong><span data-wps-owner></span></div>
    <div class="wps-picker-panel">
      <div class="wps-picker-tools">
        <div class="wps-picker-sources" role="group" aria-label="选择范围">
          <button type="button" data-wps-directory="users" aria-pressed="true">组织架构</button>
          <button type="button" data-wps-directory="groups" aria-pressed="false">用户组</button>
        </div>
        <label class="wps-picker-filter">${icon('search', 15)}<input type="search" data-wps-access-search aria-label="筛选当前列表" placeholder="筛选当前列表" autocomplete="off"></label>
      </div>
      <div class="wps-picker-location" hidden><button type="button" data-wps-access-back>${icon('chevron', 14)}返回</button><strong></strong></div>
      <div class="wps-picker-options" data-wps-directory-list aria-label="通讯录" role="group"></div>
    </div>
    <div class="wps-picker-heading"><strong>访问权限</strong><span data-wps-access-count aria-live="polite"></span></div>
    <div class="wps-picker-note" data-wps-group-note>部门包含下级部门。个人设置优先，否则按所属部门和用户组的最高权限访问。可下载含阅读，可编辑含下载，可管理含编辑和成员授权。</div>
    <div class="wps-picker-selected" data-wps-access-list role="group" aria-label="访问名单"></div>
    <div class="wps-picker-status" role="status" data-wps-access-status></div>
  </section>`;
}

function badge(person) {
  if (person.type === 'department') return '<span class="wps-picker-avatar">' + icon('folder') + '</span>';
  if (person.type === 'group') return `<span class="wps-picker-avatar">${icon('users', 16)}</span>`;
  return `<span class="wps-picker-avatar" aria-hidden="true">${esc(Array.from(person.name || '人')[0])}</span>`;
}

function bindWpsAccessPicker(form,{access,request,isCurrent,onChange}){
  const choices=Object.entries(roles).filter(([id])=>!access.grantLevels||access.grantLevels.includes(id));
  const root = form.querySelector('[data-wps-access-picker]');
  const find = selector => root.querySelector(selector);
  const search = find('[data-wps-access-search]'), list = find('[data-wps-directory-list]');
  const selected = find('[data-wps-access-list]'), status = find('[data-wps-access-status]');
  const location = find('.wps-picker-location');
  const owner = access.wpsOwner, ownerKey = identity('user', owner.companyId, owner.userId);
  const directory = new Map(), grants = new Map();
  const userKey = person => identity('user', person.companyId, person.userId);
  for (const person of access.wpsMemberNames || []) directory.set(userKey(person), person);
  directory.set(ownerKey,owner);
  for (const person of access.wpsMembers || []) grants.set(userKey(person), { ...userGrant(person), type:'user' });
  for (const group of access.wpsGroups || []) {
    const type = group.kind || 'group';
    const key = identity(type, group.companyId, group.groupId);
    directory.set(key, group);
    grants.set(key, { ...groupGrant(group), type });
  }
  find('[data-wps-owner]').textContent = '所有者 · ' + (owner.name || owner.userId);

  let active = false, disposed = false, source = 'users', path = [], controller;
  let pages = [], rows = [];
  const current = () => !disposed && isCurrent();
  const grantRows = () => Array.from(grants.values());
  function serialize() {
    const users = grantRows().filter(item => item.type === 'user').map(userGrant);
    const groups = grantRows().filter(item => item.type !== 'user').map(groupGrant);
    const departments = groups.filter(group => group.kind === 'department').length;
    find('[name=wpsMembers]').value = JSON.stringify(users);
    find('[name=wpsGroups]').value = JSON.stringify(groups);
    find('[data-wps-access-count]').textContent = users.length+' 人 · '+departments+' 个部门 · '+(groups.length-departments)+' 个用户组';
    const denied=users.filter(person=>person.role==='deny').length;
    if(denied)find('[data-wps-access-count]').textContent += ' · 已禁止 '+denied+' 人';
    selected.classList.toggle('wps-has-groups',groups.length>0);
    if(active)onChange();
  }
  function personLabel(item, key, duplicate) {
    const info = directory.get(key) || {};
    const id = item.userId || item.groupId || item.id;
    const name = info.name || (item.type === 'group' ? '未命名组' : '未记录姓名');
    const detail = !info.name || duplicate || (item.type==='user'&&item.role==='deny') ? `${item.companyId} / ${id}` : '';
    return `${badge({ ...info, type:item.type })}<span class="wps-picker-label" title="${esc(detail ? name + ' · ' + detail : name)}">
      <span>${esc(name)}</span>${detail ? `<small>${esc(detail)}</small>` : ''}
    </span>`;
  }
  function duplicates(items) {
    const seen = new Set(), repeated = new Set();
    for (const { name } of items) {
      if (seen.has(name)) repeated.add(name);
      seen.add(name);
    }
    return repeated;
  }
  function showSelected(labelsOnly = false) {
    if (!labelsOnly) {
      selected.innerHTML = grantRows().map(({ type, role }, index) => `<div class="wps-picker-row" data-wps-access-row="${type}" data-role="${esc(role)}">
        <span class="wps-picker-person"></span>
        <select data-wps-access-role="${index}">
          ${choices.map(([id,label])=>`<option value="${id}"${role===id?' selected':''}>${label}</option>`).join('')}
        </select>
        <button type="button" class="wps-picker-remove" data-wps-remove-${type}="${index}" title="移除">${icon('close', 15)}</button>
      </div>`).join('') || '<div class="wps-picker-note">'+(access.addOnly?'只能新增低于自己权限的授权。':access.pageId?'此页沿用项目权限。':'名单为空时，仅项目所有者可以访问。')+'</div>';
    }
    // Directory responses can arrive while a role select is open. Keep the control intact.
    const repeated = duplicates(Array.from(grants.keys(), key => directory.get(key) || {}));
    let index = 0;
    for (const [key, item] of grants) {
      const { name } = directory.get(key) || {};
      const label = name || item.userId || item.groupId;
      const row = selected.children[index++];
      row.querySelector('.wps-picker-person').innerHTML = personLabel(item, key, repeated.has(name));
      if(item.type==='department'){
        const scope=document.createElement('small');
        scope.textContent='部门 · 含下级部门';
        row.querySelector('.wps-picker-label').append(scope);
      }
      if(item.type==='user'){
        const note=document.createElement('small');
        note.className='wps-personal-priority';
        note.textContent='个人设置覆盖组权限';
        row.querySelector('.wps-picker-label').append(note);
      }
      row.querySelector('select').setAttribute('aria-label', label + '的访问权限');
      const remove=row.querySelector('button');
      remove.title=item.type==='user'?'移除个人设置，恢复按部门和用户组授权':item.type==='department'?'移除部门授权':'移除用户组授权';
      remove.setAttribute('aria-label', label+' · '+remove.title);
    }
  }
  function option(item, index, repeatedNames) {
    const { name, key, type } = item;
    const added = grants.has(key), owner = key === ownerKey;
    if (type === 'department') {
      const label = added ? '已添加' : '添加部门';
      return `<div class="wps-picker-row" data-wps-access-row="department">
        <button type="button" class="wps-picker-folder" data-wps-department="${index}" aria-label="展开 ${esc(name)}">
          ${icon('folder')}<span title="${esc(name)}">${esc(name)}</span>${icon('chevron')}
        </button>
        <button type="button" class="wps-picker-add" data-wps-add-department="${index}"
          aria-label="${label} ${esc(name)}（含下级部门）" title="含下级部门"${added ? ' disabled' : ''}>${label}</button>
      </div>`;
    }
    const count = Number.isSafeInteger(item.memberCount) ? ` ${item.memberCount} 人` : '';
    const preview = type === 'group' && item.handle ? `<button type="button" data-wps-group-users="${index}" aria-label="查看${esc(name)}的成员${count}">成员${count}${icon('chevron', 13)}</button>` : '';
    const action = owner ? '所有者' : added ? '已添加' : '添加';
    return `<div class="wps-picker-row" data-wps-access-row="${type}">
      ${personLabel(item, key, repeatedNames.has(name))}${preview}
      <button type="button" class="wps-picker-add" data-wps-add-${type}="${index}" aria-label="${action} ${esc(name)}"${added || owner ? ' disabled' : ''}>${action}</button>
    </div>`;
  }
  function showOptions() {
    const query = search.value.trim().toLocaleLowerCase();
    const items = pages.flatMap(page => page.items);
    const repeatedNames = duplicates(items);
    rows = items.filter(item => item.name.toLocaleLowerCase().includes(query));
    const feedback = new Set();
    const buttons = [];
    for (const page of pages) {
      if (page.loading) feedback.add('正在读取'+kinds[page.kind]+'…');
      if (page.error) feedback.add(kinds[page.kind]+'读取失败 · '+page.error);
      if (!page.loading && (page.next || page.error)) {
        buttons.push(`<button type="button" data-wps-more="${page.kind}">${page.error ? '重试' : '加载更多'}${kinds[page.kind]}</button>`);
      }
    }
    const content = rows.map((item, index) => option(item, index, repeatedNames)).join('');
    if (!content && !feedback.size) feedback.add(query ? '当前列表中没有匹配项。' : '当前范围内暂无可选项。');
    const message = feedback.size ? `<div class="wps-picker-note" role="status">${Array.from(feedback, esc).join('<br>')}</div>` : '';
    const hasErrors = pages.some(page => page.error);
    const notice = hasErrors ? message + (access.grantLevels?'':'<button type="button" data-wps-configure>前往 WPS 配置</button>') : '';
    list.innerHTML = notice + content + (hasErrors ? '' : message) + buttons.join('');
  }
  async function load(page, signal) {
    if (page.loading || !current()) return;
    page.loading = true;
    page.error = '';
    const query = new URLSearchParams({ kind:page.kind });
    if (path.length) query.set('parentId', path.at(-1).handle);
    if (page.next) query.set('cursor', page.next);
    try {
      const data=await request(query,AbortSignal.any([signal,AbortSignal.timeout(20000)]));
      if (signal.aborted || !current()) return;
      if (data.available === false) {
        page.error=data.message||'请先在 WPS 配置中启用企业通讯录。';
        return;
      }
      if (data.available !== true || !Array.isArray(data.items) || (data.nextCursor && data.nextCursor === page.next)) throw new Error();
      const type = page.kind === 'groups' ? 'group' : page.kind === 'departments' ? 'department' : 'user';
      const seen = new Set(page.items.map(item => item.key));
      for (const item of data.items) {
        if (typeof item?.name !== 'string' || !item.name.trim() || typeof item.id !== 'string' || !item.id) continue;
        if (type === 'department' && !item.handle) continue;
        const companyId = item.companyId || owner.companyId;
        const key = identity(type, companyId, item.id);
        if (seen.has(key)) continue;
        seen.add(key);
        const entry = { ...item, companyId, type, key };
        page.items.push(entry);
        directory.set(key, entry);
      }
      page.next = data.nextCursor;
    } catch (error) {
      page.error = error.name==='TimeoutError'?'请求超时，请检查服务器网络后重试。':error.message||'请检查服务器网络或应用授权。';
    } finally {
      page.loading = false;
    }
  }
  async function browse({ more, restore } = {}) {
    if (!current()) return;
    let requests;
    if (!more) {
      controller?.abort();
      controller = new AbortController();
      const categories = source === 'users' ? ['departments', 'users'] : path.length ? ['groupUsers'] : ['groups'];
      pages = restore?.pages || categories.map(kind => ({ kind, items:[] }));
      requests = restore?.pages ? [] : pages;
      search.value = restore?.query || '';
      list.scrollTop = 0;
      location.hidden = !path.length;
      location.querySelector('strong').textContent = path.map(item => item.name).join(' / ');
      for (const button of root.querySelectorAll('[data-wps-directory]')) button.setAttribute('aria-pressed', String(button.dataset.wpsDirectory === source));
    } else requests = pages.filter(page => page.kind === more);
    const { signal } = controller;
    if (restore?.pages) {
      showOptions();
      list.scrollTop = restore.scroll;
      list.querySelector(`[data-wps-department="${restore.index}"],[data-wps-group-users="${restore.index}"]`)?.focus({ preventScroll:true });
      return;
    }
    const tasks = requests.map(page => load(page, signal));
    showOptions();
    await Promise.all(tasks);
    if (signal.aborted || !current()) return;
    showOptions();
    showSelected(true);
  }
  function edit(item, remove) {
    status.textContent = '';
    if (remove) {
      const personal=grants.get(item.key)?.type==='user';
      grants.delete(item.key);
      if(personal&&grantRows().some(grant=>grant.type!=='user'))
        status.textContent='保存后此人将按所属部门和用户组的最高权限访问。如需阻止访问，请重新添加此人并选择「不可见」。';
    }
    else {
      if (item.key === ownerKey || grants.has(item.key)) return;
      const personal = item.type === 'user';
      if (grantRows().filter(entry => (entry.type === 'user') === personal).length >= (personal ? limit.user : limit.group)) {
        status.textContent = personal ? '最多可添加 200 位成员。' : '部门和用户组合计最多添加 50 个。';
        return;
      }
      const id = personal ? { userId:item.id } : { groupId:item.id, ...(item.type==='department'?{kind:'department'}:{}) };
      grants.set(item.key, { type:item.type, companyId:item.companyId, ...id, role:choices.find(([id])=>id==='reader')?.[0]??choices[0][0] });
    }
    serialize();
    showSelected();
    if (!remove) selected.scrollTop = selected.scrollHeight;
    showOptions();
  }
  function click(event) {
    const button = event.target.closest('button');
    if (!button || button.disabled || !current()) return;
    const data = button.dataset;
    if (button.hasAttribute('data-wps-configure')) {
      document.querySelector('[data-tab="wps"]').click();
      return;
    }
    if (data.wpsDirectory) {
      source = data.wpsDirectory;
      path = [];
      void browse();
      return;
    }
    if (button.hasAttribute('data-wps-access-back')) {
      const restore = path.pop();
      void browse({ restore });
      if (!restore?.pages && !event.detail) search.focus({ preventScroll:true });
      return;
    }
    if (data.wpsMore) { void browse({ more:data.wpsMore }); return; }
    const childIndex = Number(data.wpsDepartment ?? data.wpsGroupUsers);
    const child = rows[childIndex];
    if (child?.handle) {
      // Keep the parent filter and pages when inspecting a department or a group's members.
      path.push({ name:child.name, handle:child.handle, query:search.value, scroll:list.scrollTop,
        index:childIndex, pages:pages.some(page => page.loading) ? null : pages });
      void browse();
      find('[data-wps-access-back]').focus({ preventScroll:true });
      return;
    }
    const index = data.wpsRemoveUser ?? data.wpsRemoveGroup ?? data.wpsRemoveDepartment;
    if (index !== undefined) {
      const key = Array.from(grants.keys())[index];
      edit({ key }, true);
      if (event.detail) return;
      const targets = selected.querySelectorAll('button');
      (targets[Math.min(Number(index), targets.length - 1)] || search).focus({ preventScroll:true });
      return;
    }
    const addedIndex = Number(data.wpsAddUser ?? data.wpsAddGroup ?? data.wpsAddDepartment);
    const item = rows[addedIndex];
    if (!item) return;
    edit(item, false);
    if (event.detail) return;
    const targets = Array.from(list.querySelectorAll('.wps-picker-add:not(:disabled)'));
    const next = targets.find(target => Number(target.dataset.wpsAddUser ?? target.dataset.wpsAddGroup ?? target.dataset.wpsAddDepartment) > addedIndex);
    (next || search).focus({ preventScroll:true });
  }
  function change(event) {
    const grant = grantRows()[event.target.dataset.wpsAccessRole];
    if (grant && current() && choices.some(([id])=>id===event.target.value)) {
      status.textContent='';
      grant.role = event.target.value;
      event.target.closest('[data-wps-access-row]').dataset.role=grant.role;
      if(grant.type==='user')showSelected(true);
      serialize();
    }
  }
  function preventSubmit(event) {
    if (event.key === 'Enter' && !event.isComposing) event.preventDefault();
  }
  root.addEventListener('click', click);
  root.addEventListener('change', change);
  search.addEventListener('input', showOptions);
  search.addEventListener('keydown', preventSubmit);
  serialize();
  showSelected();
  active=true;
  void browse();
  return {dispose() {
    disposed=true;
    controller?.abort();
    root.removeEventListener('click',click);
    root.removeEventListener('change',change);
    search.removeEventListener('input',showOptions);
    search.removeEventListener('keydown',preventSubmit);
  }};
}
return {fields:wpsAccessPickerFields,bind:bindWpsAccessPicker};
})();
