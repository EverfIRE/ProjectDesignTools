import { ACCESS_MODES } from './core/project-access-modes.js';
export { ACCESS_MODES };

/** Directory/session metadata is a hint; missing legacy policy remains protected. */
export function normalizeProjectAccess(value) {
  const mode = ACCESS_MODES.includes(value?.mode) ? value.mode : 'protected';
  const visibility=typeof value?.discoverable==='boolean'?{discoverable:value.discoverable}:{};
  if (mode === 'wps') return {...visibility,mode,hasEditorPassword:false,hasReaderPassword:false,canManageAccess:value?.canManageAccess===true};
  return { ...visibility,mode, hasEditorPassword: mode !== 'open' && value?.hasEditorPassword !== false,
    hasReaderPassword: mode === 'protected' && value?.hasReaderPassword === true };
}
