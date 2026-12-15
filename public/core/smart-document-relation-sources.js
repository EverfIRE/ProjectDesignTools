import { copySmartPersonInfo } from './smart-document-person-info-runtime.js';

const resolvers = new WeakMap();
const tablesOf = value => Array.isArray(value) ? value : value?.tables;

// Runtime only. A saved document contains reference IDs and no copy of the source rows.
export function setSmartRelationSources(document, resolver, resolveWps) {
  const tables = tablesOf(document);
  if (Array.isArray(tables)) {
    const local = typeof resolver === 'function' ? resolver : undefined;
    const wps = typeof resolveWps === 'function' ? resolveWps : undefined;
    if (local || wps) resolvers.set(tables, { local, wps });
    else resolvers.delete(tables);
  }
  return document;
}

export function smartRelationSourceResolver(document) {
  return resolvers.get(tablesOf(document))?.local;
}

export function smartWpsRelationSourceResolver(document) {
  return resolvers.get(tablesOf(document))?.wps;
}

export function copySmartRelationSources(input, output) {
  const { local, wps } = resolvers.get(tablesOf(input)) ?? {};
  return setSmartRelationSources(output, local, wps);
}

export function resolveSmartRelationTarget(document, field, currentTableId) {
  const settings = field?.recordLinkSettings;
  if (settings?.sourceDeleted) return null;
  const { sourceResourceId: resourceId, wpsSource } = settings ?? {};
  const { local, wps } = resolvers.get(tablesOf(document)) ?? {};
  const source = wpsSource ? resourceId && wps?.(resourceId, wpsSource)
    : resourceId ? local?.(resourceId) : document;
  const table = tablesOf(source)?.find(item => item.id === (settings?.tableId ?? currentTableId));
  if (!table) return null;
  if (resourceId) {
    setSmartRelationSources(source, local, wps);
    copySmartPersonInfo(document, source);
  }
  return { document: source, table, resourceId, ...(wpsSource ? { wpsSource } : {}) };
}

export function resolveProjectSmartRelationSource(project, resourceId) {
  return project?.resources?.find(item => item.id === resourceId && item.type === 'smartTable')?.smartTable ?? null;
}
