const detachedPrefix = '-detached-';
const detachedWarning = '导入内容缺少跨文件关联的来源资料。已保留关联记录，需要时可在字段设置中重选来源。';

/** Only remap sources included in the import. Input has already been normalized. */
export function rewriteImportedSmartRelationSources(document, { mapSourceId, onWarning } = {}) {
  let changed = false, detached = false;
  const tables = document.tables.map(table => {
    const fields = table.fields.map(field => {
      const settings = field.recordLinkSettings;
      const sourceId = settings?.sourceResourceId;
      if (!sourceId || settings.wpsSource) return field;
      if (sourceId.startsWith(detachedPrefix)) {
        detached = true;
        return field;
      }
      let mapped = mapSourceId?.(sourceId);
      if (!mapped) {
        // Real resource IDs cannot start with "-". This reference cannot bind to a destination resource.
        mapped = (detachedPrefix + sourceId).slice(0, 64);
        detached = true;
      }
      if (mapped === sourceId) return field;
      changed = true;
      return { ...field, recordLinkSettings: { ...settings, sourceResourceId: mapped } };
    });
    return fields.some((field, index) => field !== table.fields[index]) ? { ...table, fields } : table;
  });
  if (detached) onWarning?.(detachedWarning);
  return changed ? { ...document, tables } : document;
}
