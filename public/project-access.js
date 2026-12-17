import { ACCESS_MODES } from './core/project-access-modes.js';
export { ACCESS_MODES };

/** Directory/session metadata is a hint; missing legacy policy remains protected. */
export function normalizeProjectAccess(value) {
  const mode = ACCESS_MODES.includes(value?.mode) ? value.mode : 'protected';
  const visibility=typeof value?.discoverable==='boolean'?{discoverable:value.discoverable}:{};
  if (mode === 'wps') return {...visibility,...(value?.isOwner===true&&{isOwner:true}),mode,hasEditorPassword:false,hasReaderPassword:false,canManageAccess:value?.canManageAccess===true,
    ...(typeof value?.canDownload==='boolean'?{canDownload:value.canDownload}:{}),
    ...(typeof value?.canDeleteProject==='boolean'?{canDeleteProject:value.canDeleteProject}:{}),
    ...(value?.pagePermissions&&{pagePermissions:Object.fromEntries(Object.entries(value.pagePermissions).filter(([,level])=>['deny','reader','downloader','editor','manager'].includes(level)))}),
    ...(['deny','reader','downloader','editor','manager'].includes(value?.permission)?{permission:value.permission}:{})};
  return { ...visibility,...(typeof value?.canDeleteProject==='boolean'&&{canDeleteProject:value.canDeleteProject}),mode, hasEditorPassword: mode !== 'open' && value?.hasEditorPassword !== false,
    hasReaderPassword: mode === 'protected' && value?.hasReaderPassword === true };
}
