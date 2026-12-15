/** A group owns its direct nodes. Child groups refer to it by ID. */
export function groupHierarchy(groups) {
  const byId = new Map(groups.map(group => [group.id, group]));
  const children = new Map();
  for (const group of groups) {
    const parentId = group.parentId ?? null;
    if (parentId && !byId.has(parentId)) throw Error(`分组 ${group.id} 的上级分组不存在`);
    if (!children.has(parentId)) children.set(parentId, []);
    children.get(parentId).push(group);
  }
  const depths = new Map();
  function depth(id) {
    if (depths.has(id)) return depths.get(id);
    const walk = new Set();
    let next = id;
    while (next && !depths.has(next)) {
      if (walk.has(next)) throw Error('分组层级不能形成循环');
      walk.add(next);
      next = byId.get(next)?.parentId;
    }
    let level = next ? depths.get(next) + 1 : 0;
    for (const visited of [...walk].reverse()) depths.set(visited, level++);
    return depths.get(id);
  }
  for (const {id} of groups) depth(id);
  function ancestors(id, includeSelf = false) {
    const result = [];
    for (let group = byId.get(id); group; group = byId.get(group.parentId)) {
      if (includeSelf || group.id !== id) result.push(group);
    }
    return result;
  }
  function descendants(id) {
    const result = [];
    const remaining = [id];
    while (remaining.length) {
      const group = byId.get(remaining.pop());
      if (!group) continue;
      result.push(group);
      remaining.push(...(children.get(group.id) || []).map(child => child.id).reverse());
    }
    return result;
  }
  return {byId, children, ancestors, descendants, depth};
}
