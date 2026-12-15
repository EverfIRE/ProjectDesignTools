export const MATERIAL_LANGUAGE = 'material';
// A save can carry both the old and new JSON strings. Leave room for their
// escaping in a 2 MiB operation and for the graph-only native request envelope.
export const MATERIAL_CONTENT_MAX_BYTES = 448 * 1024;
const encoder = new TextEncoder();

export function validateMaterialContent(content) {
  if (typeof content !== 'string' || content.length > MATERIAL_CONTENT_MAX_BYTES ||
      encoder.encode(content).byteLength > MATERIAL_CONTENT_MAX_BYTES)
    throw Error('材质资料内容不能超过 448 KiB（UTF-8）');
  return content;
}

export const isMaterialAssetId = value => typeof value === 'string' && /^a_[a-f0-9]{32}$/.test(value);

export function readMaterialResource(content) {
  if (!content) return {version:1, graph:null};
  const record = JSON.parse(content);
  if (record?.version !== 1 || !Object.hasOwn(record, 'graph')) throw Error('无法识别此版本的材质资料');
  return record;
}

export function* materialNativeDefaults(graph) {
  let instance = graph?.nativeInstance;
  for (let depth = 0; instance && depth < 16; depth++, instance = instance.parentInstance) {
    if (Array.isArray(instance.parameterDefaults)) yield* instance.parameterDefaults;
  }
}

// Published shader binaries are immutable. Their texture keys map to project-owned
// assets here so restoring a backup never requires recompilation.
function visitIds(record, visit) {
  function field(owner,key){if(owner && isMaterialAssetId(owner[key])) visit(owner,key);}
  field(record.source,'archiveAssetId');
  field(record.report?.pendingImport?.original,'archiveAssetId');
  field(record.published,'coverAssetId');
  field(record.published,'artifactAssetId');
  for (const key of Object.keys(record.published?.bindings || {})) field(record.published.bindings,key);
  const graph=record.graph;
  function nodes(list){if(Array.isArray(list)) for(const node of list) {field(node,'assetId');field(node?.nativeTexture,'assetId');}}
  nodes(graph?.nodes);
  for (const node of materialNativeDefaults(graph)) { field(node,'assetId');field(node?.nativeTexture,'assetId'); }
  if(Array.isArray(graph?.functions)) for(const fn of graph.functions) nodes(fn?.nodes);
  if(Array.isArray(graph?.instances)) for(const instance of graph.instances) {
    for(const key of Object.keys(instance.parameters||{})) field(instance.parameters,key);
  }
  // Compiled artifacts are scanned once, when building their immutable binding table.
  if(Array.isArray(record.textures)) for(const texture of record.textures) field(texture,'assetId');
}

export function materialIds(value) {
  const ids = new Set();
  visitIds(value, (owner, key) => ids.add(owner[key]));
  return ids;
}

function* records(project) {
  const entries = [...(project.resources || []), ...(project.pages || []).flatMap(page => page.blocks || []),
    ...(project.home?.modules || []).map(module => module.block)];
  for (const entry of entries) {
    if (entry?.type === 'webgl' && entry.language === MATERIAL_LANGUAGE) yield {entry, record:readMaterialResource(entry.content)};
  }
}

export function* materialResourceAssetIds(project) {
  const ids = new Set();
  for (const {record} of records(project)) for (const id of materialIds(record)) ids.add(id);
  yield* ids;
}

export function rewriteMaterialResourceIds(project, mapping) {
  if (!mapping.size) return;
  for (const {entry, record} of records(project)) {
    let changed = false;
    visitIds(record, (owner, key) => {
      if (!mapping.has(owner[key])) return;
      owner[key] = mapping.get(owner[key]);
      changed = true;
    });
    if (changed) entry.content = JSON.stringify(record);
  }
}
