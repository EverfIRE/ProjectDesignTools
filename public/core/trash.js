/** Plan permanent page removal without collecting separately shared content. */
function reject(message, code = 'CONFLICT') {
  throw Object.assign(new Error(message), {code});
}

export function trashDeletionPages(project, {pageId, empty = false, expectedRevision} = {}) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    reject('永久删除需要提供确认时的项目修订号', 'INVALID_REVISION');
  }
  if (project.revision !== expectedRevision) reject('项目已改变，请重新打开回收站并确认删除范围');
  const pages = project.pages ?? [];
  const targets = empty ? pages.filter(page => page.archived && !page.vault) : pages.filter(page => page.id === pageId);
  if (!empty && !targets.length) reject('页面已不存在，请刷新回收站后重试');
  if (targets.some(page => !page.archived || page.vault)) reject('只能永久删除回收站中的页面；页面已恢复，请重新确认');
  const children = new Map();
  for (const page of pages) {
    if (!children.has(page.parentId)) children.set(page.parentId, []);
    children.get(page.parentId).push(page);
  }
  const selected = new Map(targets.map(page => [page.id, page]));
  const queue = [...targets];
  for (let index = 0; index < queue.length; index++) {
    for (const child of children.get(queue[index].id) ?? []) {
      if (child.vault) continue;
      if (!child.archived) reject('回收站页面下仍有未归档的子页面，请先移动或归档这些子页面');
      if (!selected.has(child.id)) { selected.set(child.id, child); queue.push(child); }
    }
  }
  return pages.filter(page => selected.has(page.id));
}
