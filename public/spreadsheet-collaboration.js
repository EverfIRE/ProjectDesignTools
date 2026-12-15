import {observePersistenceOutcomes} from './automation-session.js';
import {watchResourcePresence} from './resource-presence.js';
import {mergeSpreadsheetWorkbook} from './spreadsheet-merge.js';
import {renderSheetPeers} from './spreadsheet-peers.js';
import {stableSpreadsheetJSON} from './core/spreadsheet-native.js';

const same = (a,b) => a === b || stableSpreadsheetJSON(a) === stableSpreadsheetJSON(b);
function source(project, {resourceId, pageId, blockId, homeModuleId}) {
  if (resourceId) return project?.resources?.find(item => item.id === resourceId)?.workbook;
  const block = homeModuleId ? project?.home?.modules?.find(item => item.id === homeModuleId)?.block
    : project?.pages?.find(item => item.id === pageId && !item.archived)?.blocks.find(item => item.id === blockId);
  return block && block.id === blockId && !block.resourceId ? block.workbook : undefined;
}
function difference(base, latest) {
  const changes = [];
  for (const sheet of latest.sheets) {
    const prior = base.sheets.find(item => item.id === sheet.id);
    if (!prior) return '新增工作表 ' + sheet.name;
    for (const address of new Set([...Object.keys(sheet.cells),...Object.keys(prior.cells)])) {
      if (same(sheet.cells[address],prior.cells[address])) continue;
      changes.push(sheet.name + ' ' + address);
      if (changes.length >= 4) return changes.join('、') + ' 等';
    }
  }
  return changes.join('、') || '工作簿';
}
const describe = (book,id,address) => {
  const cell = book.sheets.find(item => item.id === id)?.cells[address];
  return String(cell?.formula ?? cell?.value ?? '空白').slice(0,80);
};

export function mountSpreadsheetCollaboration(options, editor) {
  const {session,resourceId,pageId,blockId,homeModuleId,homeDraft} = options;
  if (!session?.isShared) return null;
  const {room} = session;
  let unsubscribeSave;
  const waiting = () => !!unsubscribeSave && session.room === room;
  let base = options.workbook, peers = [], selection, disposed = false, pending = false, conflict, timer, deferred;
  const roster = document.createElement('div');
  roster.className = 'ws-peers';
  roster.setAttribute('aria-label','工作簿协作者');
  const message = document.createElement('div');
  message.className = 'ws-editor-notice ws-remote';
  message.setAttribute('role','status');
  editor.notice.before(roster,message);
  function redraw() {
    renderSheetPeers(roster,editor.current(),peers,selection);
    editor.mark(peers);
  }
  const current = () => session.room === room && session.authoritative?.id === room.projectId && source(session.authoritative,options);
  function accept(value) {
    base = value;
    deferred = null;
    conflict = null;
    message.replaceChildren();
  }
  function schedule() {
    if (!pending || disposed || timer) return;
    timer = setTimeout(() => { timer = null; refresh(); },0);
  }
  function refresh() {
    if (disposed || homeDraft) return;
    pending = editor.busy() || waiting();
    if (pending) return;
    const remote = current();
    if (!remote) {
      message.textContent = '工作簿来源或工程已改变。请导出未保存的草稿。';
      return;
    }
    if (deferred === remote && editor.dirty()) { pending = true; return; }
    deferred = null;
    if (conflict && same(remote,conflict.remote)) return;
    conflict = null;
    if (same(remote,base)) { message.replaceChildren(); return; }
    if (editor.dirty()) {
      pending = true;
      deferred = remote;
      message.textContent = `同伴已更新${difference(base,remote)}。保存时将合并不同单元格的修改。`;
      return;
    }
    accept(remote);
    editor.replace(remote).catch(editor.error);
  }
  function button(label, action) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    node.addEventListener('click',action);
    message.append(node);
  }
  function prepare(mine, replace, choice) {
    if (homeDraft) return {workbook:mine,base};
    const remote = current();
    if (!remote) throw new Error('工作簿来源或工程已改变，请先导出草稿。');
    if (same(remote,base)) return {workbook:mine,base:remote};
    if (replace) throw new Error('远端工作簿已更新，导入的文件未覆盖远端版本。请导出草稿后重新打开工作簿。');
    const resolve = choice && conflict && same(remote,conflict.remote) && same(mine,conflict.mine);
    let count = 0, sample = '';
    const workbook = mergeSpreadsheetWorkbook(base,mine,remote,({sheetId,name,address}) => {
      if (resolve) return choice;
      if (++count <= 3) sample += `${name} ${address}（本地「${describe(mine,sheetId,address)}」，远端「${describe(remote,sheetId,address)}」） `;
      return 'remote';
    });
    if (!count) return {workbook,base:remote};
    deferred = null;
    conflict = {mine,remote};
    const detail = `${count} 个单元格存在冲突。 ${sample}`;
    message.textContent = detail;
    button('用本地冲突值合并保存', () => editor.save('mine'));
    button('用远端冲突值合并保存', () => editor.save('remote'));
    throw new Error('请选择冲突单元格的版本，再合并保存。其他单元格的独立修改将保留。');
  }
  const watcher = watchResourcePresence({session,resourceId,pageId,blockId,homeModuleId,surface:'spreadsheet',
    onPeers(value) { peers = value; redraw(); },
    onChange() { pending = true; schedule(); },
  });
  function waitForSave(requestId, submitted) {
    if (!requestId || disposed || homeDraft || session.room !== room) return;
    unsubscribeSave = observePersistenceOutcomes(session, outcome => {
      if (outcome.opId !== requestId || !waiting()) return;
      unsubscribeSave();
      unsubscribeSave = undefined;
      const op = outcome.ops?.[0];
      const confirmed = resourceId && op?.kind === 'resource:update' && op.resourceId === resourceId
        || !resourceId && pageId && op?.kind === 'block:update' && op.pageId === pageId && op.id === blockId
        || !resourceId && homeModuleId && op?.kind === 'home:replace'
          && op.home.modules.some(item => item.id === homeModuleId && item.block?.id === blockId);
      if (outcome.status === 'ack' && confirmed) {
        // The frame still contains the submitted *local* snapshot. A rebase
        // can add a peer's cells to the accepted op. Only advance the local
        // baseline here, then project the actual server version as usual.
        accept(submitted);
        editor.acknowledge(submitted);
      } else editor.reject(outcome.message || '上次提交未获得确认，草稿已保留。可重试或导出。');
      pending = true;
      schedule();
    });
  }
  // Switching to a chart hides the grid. Stop advertising its last active
  // cell while the user is actually reviewing a different view.
  let gridSelection;
  function share() {
    selection = editor.host.hidden ? undefined : gridSelection;
    watcher.publish(selection);
    renderSheetPeers(roster,editor.current(),peers,selection);
  }
  const visibility = new MutationObserver(share);
  visibility.observe(editor.host,{attributes:true,attributeFilter:['hidden']});
  return {
    publish(value) { gridSelection = value; share(); },
    redraw, refresh, schedule, prepare, accept, waitForSave, waiting,
    destroy() { disposed = true; clearTimeout(timer); visibility.disconnect(); unsubscribeSave?.(); watcher.destroy(); },
  };
}
