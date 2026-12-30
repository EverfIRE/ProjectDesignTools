import {boardTagCounts,boardTags} from './visual-board.js';
import {tagKey} from './page-tags.js';
import {resolveBoardResource} from './board-automation.js';

function requireInput(ok,message) {
  if (!ok) throw Object.assign(new Error(message),{status:400,code:'INVALID_ACTION'});
}

// Frame membership is explicit. Do not infer it from bounding boxes or pull
// an external endpoint into the group through a crossing connector.
function membersOf(elements,frameId,recursive) {
  const children = new Map();
  for (const item of elements) if (item.parentId) {
    if (!children.has(item.parentId)) children.set(item.parentId,[]);
    children.get(item.parentId).push(item.id);
  }
  const ids = new Set([frameId]);
  for (const id of ids) {
    for (const child of children.get(id) ?? []) ids.add(child);
    if (!recursive) break;
  }
  for (const edge of elements) if (edge.kind === 'edge' && ids.has(edge.from) && ids.has(edge.to)) ids.add(edge.id);
  return ids;
}

// Traverse once before filtering or paging, so skipped intermediate nodes
// never change reachability. An edge belongs to the hop that traversed it.
function distancesFrom(elements,start,direction='any',depth=1) {
  const adjacent = new Map();
  function link(id,edge,target) {
    if (!adjacent.has(id)) adjacent.set(id,[]);
    adjacent.get(id).push([edge,target]);
  }
  for (const edge of elements) if (edge.kind === 'edge') {
    const twoWay = edge.direction === 'both' || edge.direction === 'none';
    if (twoWay || direction !== 'in') link(edge.from,edge.id,edge.to);
    if (twoWay || direction !== 'out') link(edge.to,edge.id,edge.from);
  }
  const distances = new Map([[start,0]]), queue = [start];
  for (let i=0; i<queue.length; i++) {
    const id = queue[i], hop = distances.get(id)+1;
    if (hop > depth) break;
    for (const [edge,target] of adjacent.get(id) ?? []) {
      if (!distances.has(edge)) distances.set(edge,hop);
      if (!distances.has(target)) {
        distances.set(target,hop);
        queue.push(target);
      }
    }
  }
  return distances;
}

function summary(item) {
  if (item.kind !== 'stroke') return item;
  const {points,...stroke} = item;
  let left=Infinity, top=Infinity, right=-Infinity, bottom=-Infinity;
  for (const [x,y] of points) {
    left=Math.min(left,x); top=Math.min(top,y);
    right=Math.max(right,x); bottom=Math.max(bottom,y);
  }
  return {...stroke,pointCount:points.length,bounds:{x:left,y:top,w:right-left,h:bottom-top}};
}

const encoder = new TextEncoder();
export function readBoard(project,args) {
  const {elementId,elementIds,frameId,recursive,connectedTo,direction,depth,tagMode,kinds,
    format='full',limit=30,offset=0,expectedRevision} = args;
  if (expectedRevision !== undefined && expectedRevision !== project.revision)
    throw Object.assign(new Error('项目版本已更新，请从第一页重新读取白板'),{status:409,code:'STALE_REVISION',revision:project.revision});
  const resource = resolveBoardResource(project,args);
  const elements = resource.board.elements;
  requireInput(!(elementId && elementIds),'elementId 和 elementIds 只能指定一项');
  requireInput(frameId || recursive === undefined,'请指定分组 frameId');
  requireInput(connectedTo || (!direction && !depth),'请指定关系起点 connectedTo');
  requireInput(args.tags || !tagMode,'请指定要匹配的标签 tags');
  const ids = elementId ? new Set([elementId]) : elementIds && new Set(elementIds);
  if (ids || frameId || connectedTo) {
    const byId = new Map(elements.map(item=>[item.id,item]));
    if (ids) for (const id of ids) requireInput(byId.has(id),`白板对象不存在：${id}`);
    if (frameId) requireInput(byId.get(frameId)?.kind === 'frame','白板分组不存在');
    if (connectedTo) requireInput(byId.has(connectedTo) && byId.get(connectedTo).kind !== 'edge','请指定白板连线的起点对象');
  }
  const group = frameId && membersOf(elements,frameId,recursive !== false);
  const hops = connectedTo && distancesFrom(elements,connectedTo,direction,depth);
  let tags;
  if (args.tags) {
    try { tags = boardTags(args.tags).map(tagKey); }
    catch (error) { throw Object.assign(error,{status:400,code:'INVALID_ACTION'}); }
  }
  const query = tagKey(args.query);
  const matches = elements.filter(item=>{
    if (ids && !ids.has(item.id) || group && !group.has(item.id) || hops && !hops.has(item.id)) return false;
    if (kinds && !kinds.includes(item.kind)) return false;
    if (tags) {
      const keys = item.tags?.map(tagKey);
      if (!keys || !tags[tagMode === 'any' ? 'some':'every'](key=>keys.includes(key))) return false;
    }
    return !query || [item.title,item.text,item.name,item.url,item.label,...(item.tags ?? [])]
      .some(value=>value && tagKey(value).includes(query));
  });
  // Stable for equal hop counts, including parallel links, cycles and ties.
  if (hops) matches.sort((a,b)=>hops.get(a.id)-hops.get(b.id));
  const rows = format === 'tags' ? [...boardTagCounts(matches).values()] : matches;
  const page = [];
  // Stay below the AI envelope limit without splitting any stroke or object.
  let bytes = 0;
  for (let i=offset; i<rows.length && page.length<limit; i++) {
    const item = format === 'summary' ? summary(rows[i]) : rows[i];
    bytes += encoder.encode(JSON.stringify(item)).length + 128;
    if (page.length && bytes > 230 * 1024) break;
    page.push(structuredClone(item));
  }
  const next = offset+page.length;
  return {resource:{id:resource.id,name:resource.name},revision:project.revision,format,
    totalCount:elements.length,filteredCount:rows.length,offset,nextOffset:next<rows.length ? next : null,
    ...(format === 'tags' ? {tags:page} : {elements:page}),
    ...(hops && format !== 'tags' ? {distances:Object.fromEntries(page.map(item=>[item.id,hops.get(item.id)]))} : {})};
}
