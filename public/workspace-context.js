import { normalizeProjectAccess } from './project-access.js';
import { workspaceHttpsOrigin, wpsOriginMismatch } from './core/workspace-origin.js';

/** The server is the authority for the active data directory and its projects. */
let currentWorkspace = null;

function validateWorkspace(value) {
  if (!value || !/^ws_[a-f0-9]{64}$/.test(value.workspaceId) || !Array.isArray(value.projects)) {
    throw new Error('服务返回了无效的工作空间目录');
  }
  const ids = new Set();
  const projects = value.projects.map(project => {
    if (!project || typeof project.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(project.id)
      || typeof project.name !== 'string' || !project.name.trim() || project.name.length > 200
      || typeof project.updatedAt !== 'string' || !Number.isFinite(Date.parse(project.updatedAt)) || ids.has(project.id)) {
      throw new Error('服务返回了无效的项目目录');
    }
    ids.add(project.id);
    return { id: project.id, name: project.name, updatedAt: project.updatedAt, access:normalizeProjectAccess(project.access) };
  });
  const entryMode=['domain','ip'].includes(value.entryMode)?value.entryMode:undefined;
  const publicUrl = workspaceHttpsOrigin(value.publicUrl,undefined,entryMode);
  const secureOrigin = entryMode ? value.secureOrigin===publicUrl&&publicUrl : workspaceHttpsOrigin(value.secureOrigin);
  const wpsSignInError = typeof value.wpsSignInError === 'string' && value.wpsSignInError.trim()
    ? value.wpsSignInError.slice(0, 1000)
    : value.wpsSignIn && value.secureOrigin && !secureOrigin ? wpsOriginMismatch : '';
  return {workspaceId:value.workspaceId, projects, ...(secureOrigin && {secureOrigin}), ...(publicUrl && {publicUrl,...(entryMode&&{entryMode})}),
    ...(wpsSignInError ? {wpsSignInError} : value.wpsSignIn === true && {wpsSignIn:true}),
    ...(value.demoOnServer === true && {demoOnServer:true})};
}

/** Never falls back to origin-global caches when the server cannot be reached. */
export async function initializeWorkspace() {
  const response = await fetch('/api/v1/workspace', { cache: 'no-store', signal: AbortSignal.timeout(15000) });
  const value = await response.json().catch(() => { throw new Error('服务返回了无效的工作空间目录'); });
  if (!response.ok) throw new Error(typeof value.error === 'string' ? value.error : value.message || '无法读取当前工作空间');
  currentWorkspace = validateWorkspace(value);
  return currentWorkspace;
}

export async function refreshWorkspace() { return initializeWorkspace(); }
export function getWorkspaceContext() { return currentWorkspace; }

/** Wrap the complete existing key; unrelated namespaces cannot collide. */
export function storageKey(key, workspace = currentWorkspace) {
  if (typeof key !== 'string' || !key) throw new Error('浏览器存储键不能为空');
  if (!workspace || !/^ws_[a-f0-9]{64}$/.test(workspace.workspaceId)) throw new Error('请先初始化当前工作空间');
  return `linkweave:workspace:${workspace.workspaceId}:${key}`;
}
