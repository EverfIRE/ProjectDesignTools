import {LIMITS} from './operations.js';
import {normalizeVisualBoard} from './visual-board.js';

const budget = Math.min(1_800_000, LIMITS.operationBytes);
const encoder = new TextEncoder();
const bytes = value => encoder.encode(JSON.stringify(value)).byteLength;
const indexById = elements => new Map(elements.map(item => [item.id, item]));
// UTF-8 needs at most three bytes per UTF-16 code unit. Only allocate the
// encoded copy when the cheap bounds straddle the actual byte limit.
function exceeds(value,limit) {
  const json=JSON.stringify(value);
  return json.length>limit || (json.length*3>limit && encoder.encode(json).byteLength>limit);
}

// Board snapshots contain plain objects and arrays. Preserve array order,
// but ignore object key order and stop on the first changed coordinate.
export function sameBoardValue(a,b) {
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object')return false;
  if(Array.isArray(a)){
    if(!Array.isArray(b)||a.length!==b.length)return false;
    for(let i=0;i<a.length;i++)if(!sameBoardValue(a[i],b[i]))return false;
    return true;
  }
  if(Array.isArray(b))return false;
  const keys=Object.keys(a);
  if(keys.length!==Object.keys(b).length)return false;
  for(const key of keys)if(!Object.hasOwn(b,key)||!sameBoardValue(a[key],b[key]))return false;
  return true;
}

// Share the normalized target between validation, diffing and partial-save
// checks. The public planner still validates both caller-provided snapshots.
export function prepareBoardWrite(resourceId,previousBoard,draft,revision,collaborative,retry) {
  const target=normalizeVisualBoard(draft);
  if(!retry&&!collaborative&&sameBoardValue(target,previousBoard))return null;
  if(!collaborative&&previousBoard.elements.length+target.elements.length<=2500&&!exceeds([previousBoard,target],1_800_000)){
    const op={kind:'resource:update',resourceId,patch:{board:target},expected:{board:structuredClone(previousBoard)}};
    return {op,board:target,target};
  }
  const plan=planNormalized(resourceId,previousBoard,target,revision);
  const {upsert,remove,order}=plan.op;
  if(!retry&&!upsert.length&&!remove.length&&!order)return null;
  return {...plan,target};
}

/**
 * Plan one write from the last acknowledged state. Never queue the remaining chunks:
 * the user may edit again or another session may advance the project revision.
 */
export function planBoardEdit(resourceId, previousBoard, nextBoard, expectedRevision) {
  return planNormalized(resourceId,previousBoard,normalizeVisualBoard(nextBoard),expectedRevision);
}
function planNormalized(resourceId,previousBoard,after,expectedRevision) {
  if (typeof resourceId !== 'string' || !/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(resourceId)) throw new Error('白板资料 ID 不合法');
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('白板保存缺少有效的工程版本');
  const before = normalizeVisualBoard(previousBoard);
  if (exceeds(after,LIMITS.projectBytes)) throw new Error('白板数据超出工程大小限制，请减少元素后再保存。');
  const current = indexById(before.elements), target = indexById(after.elements);
  const remove = [], naturalOrder = [], upsert = [];
  for (const id of current.keys()) (target.has(id) ? naturalOrder : remove).push(id);
  for (const item of after.elements) {
    const original = current.get(item.id);
    if (!original) naturalOrder.push(item.id);
    if (!sameBoardValue(original,item)) upsert.push(item);
  }
  const op = {kind: 'resource:board-edit', resourceId, expectedRevision, remove, upsert};
  if (after.elements.some((item, i) => item.id !== naturalOrder[i])) op.order = [...target.keys()];
  if (!exceeds([op],budget)) return {op, board: after};

  // Defer ordering to the final write. New frames precede their contents and links
  // follow both endpoints. Keep the target's order within each group.
  const chunk = {...op, upsert: []};
  delete chunk.order;
  let available = budget - bytes([chunk]);
  const frames = [], contents = [], edges = [];
  for (const item of upsert) {
    if (item.kind === 'frame') frames.push(item);
    else if (item.kind === 'edge') edges.push(item);
    else contents.push(item);
  }
  for (const item of [...frames, ...contents, ...edges]) {
    const size = bytes(item) + (chunk.upsert.length ? 1 : 0);
    if (size > available) break;
    available -= size;
    chunk.upsert.push(item);
    current.set(item.id, item);
  }

  // A child awaiting its new parent or a link awaiting retargeting still needs its
  // old dependencies. Retain their full transitive closure until a later write.
  const keep = new Set(target.keys());
  for (const id of keep) {
    const item = current.get(id);
    if (item?.parentId) keep.add(item.parentId);
    if (item?.kind === 'edge') { keep.add(item.from); keep.add(item.to); }
  }
  chunk.remove = remove.filter(id => !keep.has(id));
  for (const id of chunk.remove) current.delete(id);
  if (!chunk.remove.length && !chunk.upsert.length) throw new Error('白板修改过大，请缩小选择范围后重试。');
  try {
    const board = normalizeVisualBoard({version: 1, elements: [...current.values()]});
    return {op: chunk, board};
  } catch (error) {
    throw new Error(`无法在保留白板引用的同时分批保存，请分次修改。原因：${error.message}`);
  }
}
