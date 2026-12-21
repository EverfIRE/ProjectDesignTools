import { withResourcePayload } from './resource-references.js';

const kinds = { image: '图片', video: '视频', model: '模型标注', webgl: '渲染预览' };
export const flowSourceKey = ref => JSON.stringify([ref.resourceId, ref.pageId, ref.homeModuleId, ref.blockId]);

// Keep only locations in the document. Always resolve against the active project.
export function flowSources(project) {
  const result = new Map();
  function add(ref, block, pageTitle) {
    if (!block || !Object.hasOwn(kinds, block.type) || block.unconfigured) return;
    const name = [pageTitle, block.caption || block.alt || block.title].filter(Boolean).join(' / ');
    const pending = block.modelNotes?.filter(note => !note.done).length;
    const label = kinds[block.type] + ' · ' + name + (pending ? ' · ' + pending + ' 条待处理' : '');
    result.set(flowSourceKey(ref), { ref, label, block });
  }
  for (const item of project?.resources ?? []) if (item.type === 'webgl' && !item.archived)
    add({ resourceId: item.id }, withResourcePayload({ type: 'webgl', id: item.id }, item), item.name || item.title);
  for (const page of project?.pages ?? []) if (!page.archived) for (const block of page.blocks ?? [])
    if (!block.resourceId) add({ pageId: page.id, blockId: block.id }, block, page.title);
  for (const item of project?.home?.modules ?? []) if (item.block && !item.block.resourceId)
    add({ homeModuleId: item.id, blockId: item.block.id }, item.block, item.title || '项目首页');
  return result;
}
