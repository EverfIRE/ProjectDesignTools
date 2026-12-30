import {VISUAL_BOARD_SCHEMA, normalizeVisualBoard, removeElements} from './visual-board.js';
import {resolveTypedPage} from './typed-pages.js';

const element = VISUAL_BOARD_SCHEMA.properties.elements.items;
const kinds = new Map(element.oneOf.map(schema => [schema.properties.kind.const, schema]));
const id = element.oneOf[0].properties.id;
const operation = (type, fields) => ({
  type:'object', additionalProperties:false, properties:{type:{const:type}, ...fields},
  required:['type', ...Object.keys(fields)],
});
const patch = {};
for (const schema of kinds.values()) {
  for (const [key, field] of Object.entries(schema.properties)) {
    if (key === 'id' || key === 'kind' || Object.hasOwn(patch,key)) continue;
    patch[key] = schema.required.includes(key) ? field : {anyOf:[field,{type:'null'}]};
  }
}

export const BOARD_OPERATIONS_SCHEMA = {
  type:'array', minItems:1, maxItems:200, items:{anyOf:[
    operation('element:add',{element}),
    operation('element:update',{elementId:id, patch:{type:'object', properties:patch,
      minProperties:1, additionalProperties:false, description:'只传入对应类型需要更新的属性。可选属性传 null 可清除。'}}),
    operation('element:remove',{elementId:id}),
  ]},
};

function check(ok, message) {
  if (!ok) throw Object.assign(new Error(message), {code:'INVALID_ACTION', status:400});
}

// The storage reader tolerates unknown fields on old snapshots. An explicit write
// must report a misspelled field rather than acknowledge a discarded property.
function fieldsFor(item) {
  const schema = kinds.get(item?.kind);
  check(schema, '白板元素类型不受支持');
  for (const key of Object.keys(item)) check(Object.hasOwn(schema.properties,key), `白板 ${item.kind} 不支持属性 ${key}`);
  return schema;
}

function checkEndpoints(elements, originals) {
  const edges = new Set(elements.filter(item => item.kind === 'edge').map(item => item.id));
  for (const item of elements) {
    if (item.kind !== 'edge') continue;
    const previous = originals?.get(item.id);
    if (previous?.from === item.from && previous?.to === item.to) continue;
    check(!edges.has(item.from) && !edges.has(item.to), '白板连线不能连接到另一条连线');
  }
}

export function checkBoardInput(board, previous) {
  for (const item of board.elements) fieldsFor(item);
  checkEndpoints(board.elements, previous && new Map(previous.elements.map(item => [item.id,item])));
}

function updateElement(current, changes) {
  const schema = fieldsFor(current);
  check(Object.keys(changes).length, '请指定白板元素需要修改的属性');
  const next = {...current};
  if (current.kind === 'media' && changes.assetId && changes.assetId !== current.assetId) {
    delete next.previewId;
    delete next.previewIndex;
  }
  for (const [key, value] of Object.entries(changes)) {
    check(key !== 'id' && key !== 'kind' && Object.hasOwn(schema.properties,key), `白板 ${current.kind} 不支持修改属性 ${key}`);
    if (value === null && !schema.required.includes(key)) delete next[key];
    else next[key] = value;
  }
  return next;
}

export function resolveBoardResource(project, {resourceId, pageId}) {
  check(Boolean(resourceId) !== Boolean(pageId), '请指定白板资料 ID 或白板页面 ID，二选一');
  const page = pageId && project.pages.find(item => item.id === pageId);
  if (pageId) check(page?.kind === 'board' && !page.archived, '请指定未归档的白板页面');
  const resource = page ? resolveTypedPage(project,page).resource : project.resources?.find(item => item.id === resourceId);
  check(resource?.type === 'visualBoard', '白板资料不存在或类型不符');
  return resource;
}

export function planBoardAction(project, {resourceId, pageId, operations}, batched) {
  const resource = resolveBoardResource(project,{resourceId,pageId});
  const before = resource.board.elements;
  const original = new Map(before.map(item => [item.id,item]));
  const elements = new Map(original);
  const removed = new Set();
  for (const edit of operations) {
    if (edit.type === 'element:add') {
      fieldsFor(edit.element);
      check(!elements.has(edit.element.id), '新增白板元素 ID 不能重复');
      elements.set(edit.element.id,edit.element);
    } else {
      const item = elements.get(edit.elementId);
      check(item && !removed.has(item.id), `白板元素不存在或已删除：${edit.elementId}`);
      if (edit.type === 'element:remove') removed.add(item.id);
      else elements.set(item.id,updateElement(item,edit.patch));
    }
  }
  const all = [...elements.values()];
  const after = removed.size ? removeElements(all,removed) : all;
  const board = normalizeVisualBoard({version:1, elements:after});
  checkEndpoints(board.elements,original);
  const remaining = new Set(board.elements.map(item => item.id));
  const remove = before.filter(item => !remaining.has(item.id)).map(item => item.id);
  const upsert = board.elements.filter((item,i) => {
    const prior = original.get(item.id);
    return prior !== after[i] && JSON.stringify(prior) !== JSON.stringify(item);
  });
  // Native deltas must be committed alone. A multi-step draft instead uses the
  // ordinary old-value guard, so all its steps still commit or fail together.
  const op = batched
    ? {kind:'resource:update',resourceId:resource.id,expected:{board:resource.board},patch:{board}}
    : {kind:'resource:board-edit',resourceId:resource.id,expectedRevision:project.revision,remove,upsert};
  const ids = [...upsert.map(item => item.id),...remove];
  return {ops:ids.length ? [op] : [], result:{resourceId:resource.id,...(pageId ? {pageId} : {}),
    elementCount:board.elements.length, upsertCount:upsert.length, removedCount:remove.length,
    elementIds:ids.slice(0,32), ...(ids.length > 32 ? {omittedIds:ids.length-32} : {})}};
}
