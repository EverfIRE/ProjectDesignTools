const detachedPrefix = '-detached-';
const detachedWarning = '导入内容缺少跨文件关联的来源资料。已保留关联记录，需要时可在字段设置中重选来源。';

/** Only remap sources included in the import. Input has already been normalized. */
export function rewriteImportedSmartRelationSources(document, { mapSourceId, resourceRouteMap, onWarning } = {}) {
  let changed = false, detached = false, missingComponent = false;
  const remapEmbed = (item, index) => {
    const route = item.resourceId ? `resource:${item.resourceId}`
      : item.pageId ? `page:${item.pageId}:${item.blockId}` : `home:${item.homeModuleId}:${item.blockId}`;
    const mapped = resourceRouteMap?.get(route);
    if (!mapped) {
      missingComponent = true;
      const key = item.resourceId ? 'resourceId' : item.pageId ? 'pageId' : 'homeModuleId';
      return { ...item, [key]: (detachedPrefix + index + '_' + item[key]).slice(0, 64) };
    }
    const [, parentId, blockId] = mapped.split(':');
    if (item.resourceId) return { ...item, resourceId: parentId };
    return { ...item, [item.pageId ? 'pageId' : 'homeModuleId']: parentId, blockId };
  };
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
    const views = table.views.map(view => {
      if (!view.options?.flowEmbeds?.length) return view;
      changed = true;
      return { ...view, options: { ...view.options, flowEmbeds: view.options.flowEmbeds.map(remapEmbed) } };
    });
    return fields.some((field, i) => field !== table.fields[i]) || views.some((view, i) => view !== table.views[i])
      ? { ...table, fields, views } : table;
  });
  if (missingComponent) onWarning?.('部分流程图组件未包含在导入内容中。已保留任务和依赖，可在任务卡片中重新嵌入组件。');
  if (detached) onWarning?.(detachedWarning);
  return changed ? { ...document, tables } : document;
}
