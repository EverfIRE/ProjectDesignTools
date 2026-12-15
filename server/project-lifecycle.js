import * as filesystem from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { projectRecordPath, projectMediaPath } from './project-paths.js';

const ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const TRASH_ID = /^d_[a-f0-9]{32}$/;

function lifecycleError(code, message) { return Object.assign(new Error(message), { code }); }

/** Recoverable, bounded moves inside the locked data directory. No caller supplies a path. */
export async function createProjectLifecycle(directory, { io = filesystem } = {}) {
  const root = path.join(directory, 'trash');
  const deletedIds = new Set();

  async function info(filename) {
    try { return await io.lstat(filename); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  async function safeDirectory(filename, create = false) {
    if (create) await io.mkdir(filename, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
    const value = await info(filename);
    if (!value) return false;
    if (!value.isDirectory() || value.isSymbolicLink() || await io.realpath(filename) !== filename) {
      throw lifecycleError('INVALID_PROJECT_PATH', '项目回收目录或媒体路径不能是符号链接');
    }
    return true;
  }
  async function regularFile(filename) {
    const value = await info(filename);
    if (value && (!value.isFile() || value.isSymbolicLink())) throw lifecycleError('INVALID_PROJECT_PATH', '项目回收路径必须是普通文件');
    return value;
  }
  async function sync(filename) {
    let handle;
    try { handle = await io.open(filename, 'r'); await handle.sync(); }
    catch (error) {
      if (!['EINVAL', 'ENOTSUP', 'EISDIR', ...(process.platform === 'win32' ? ['EPERM', 'EBADF', 'EACCES'] : [])].includes(error.code)) throw error;
    } finally { await handle?.close(); }
  }
  async function journal(archive, value) {
    const temporary = path.join(archive, '.tombstone.tmp');
    const handle = await io.open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW || 0), 0o600);
    try { await handle.writeFile(`${JSON.stringify(value)}\n`); await handle.sync(); }
    finally { await handle.close(); }
    await io.rename(temporary, path.join(archive, 'tombstone.json'));
    await sync(archive);
  }
  async function restorePrepared(archive, manifest) {
    const legacy = manifest.layout !== 'directory';
    const active = projectRecordPath(directory,manifest.projectId,legacy);
    const archived = path.join(archive, 'project.json');
    const activeMedia = projectMediaPath(directory,manifest.projectId,legacy);
    const archivedMedia = path.join(archive, 'assets');
    const archivedInfo = await regularFile(archived);
    const activeInfo = await regularFile(active);
    if (archivedInfo && activeInfo) throw lifecycleError('TRASH_RECOVERY_CONFLICT', '恢复中断的删除时发现同编号项目，请检查回收目录');
    if (!archivedInfo && !activeInfo) throw lifecycleError('TRASH_RECOVERY_FAILED', '恢复中断的删除时找不到项目数据，请检查回收目录');
    if (archivedInfo) await io.rename(archived, active);
    if (await safeDirectory(archivedMedia)) {
      await safeDirectory(path.dirname(activeMedia), true);
      if (await info(activeMedia)) throw lifecycleError('TRASH_RECOVERY_CONFLICT', '恢复中断的删除时发现同编号媒体目录');
      await io.rename(archivedMedia, activeMedia);
    } else if (manifest.hadAssets && !(await safeDirectory(activeMedia))) {
      throw lifecycleError('TRASH_RECOVERY_FAILED', '恢复中断的删除时找不到媒体目录');
    }
    await sync(path.dirname(active));
    if (await safeDirectory(path.dirname(activeMedia))) await sync(path.dirname(activeMedia));
    await io.rm(archive, { recursive: true });
    await sync(root);
  }
  async function readJournal(archive, projectId) {
    const filename = path.join(archive, 'tombstone.json');
    const value = await regularFile(filename);
    if (!value || value.size > 16384) throw lifecycleError('TRASH_RECOVERY_FAILED', '项目回收记录缺失或过大');
    const handle = await io.open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    let manifest;
    try { manifest = JSON.parse(await handle.readFile('utf8')); }
    finally { await handle.close(); }
    if (manifest?.version !== 1 || !['prepared', 'deleted'].includes(manifest.state) || manifest.projectId !== projectId ||
      !TRASH_ID.test(manifest.trashId) || typeof manifest.name !== 'string' || manifest.name.length > 200 ||
      !Number.isSafeInteger(manifest.revision) || manifest.revision < 0 || typeof manifest.hadAssets !== 'boolean' ||
      typeof manifest.deletedAt !== 'string' || !Number.isFinite(Date.parse(manifest.deletedAt)) ||
      ![undefined,'directory'].includes(manifest.layout)) {
      throw lifecycleError('TRASH_RECOVERY_FAILED', '项目回收记录无效，原始数据已保留');
    }
    return manifest;
  }

  if (await safeDirectory(root)) {
    for (const entry of await io.readdir(root, { withFileTypes: true })) {
      if (!ID.test(entry.name) || !entry.isDirectory() || !(await safeDirectory(path.join(root, entry.name)))) {
        throw lifecycleError('INVALID_PROJECT_PATH', '项目回收目录包含无效路径');
      }
      const archive = path.join(root, entry.name);
      const entries = await io.readdir(archive);
      if (entries.some(name => !['project.json', 'assets', 'tombstone.json', '.tombstone.tmp'].includes(name))) {
        throw lifecycleError('TRASH_RECOVERY_FAILED', '项目回收目录包含未知文件，已停止自动恢复');
      }
      // A crash before publication of the prepared journal moved no active data.
      if (!entries.includes('tombstone.json') && entries.every(name => name === '.tombstone.tmp')) {
        await io.rm(archive, { recursive: true }); await sync(root); continue;
      }
      const manifest = await readJournal(archive, entry.name);
      if (manifest.state === 'prepared') await restorePrepared(archive, manifest);
      else {
        if (!(await regularFile(path.join(archive, 'project.json'))) ||
            await info(projectRecordPath(directory,entry.name,manifest.layout !== 'directory'))) {
          throw lifecycleError('TRASH_RECOVERY_CONFLICT', '已删除项目的回收数据与活动目录冲突，请检查后重启');
        }
        if (manifest.hadAssets && !(await safeDirectory(path.join(archive, 'assets')))) throw lifecycleError('TRASH_RECOVERY_FAILED', '项目回收媒体缺失');
        deletedIds.add(entry.name);
      }
    }
  }

  async function trash(project,{legacy = true} = {}) {
    if (!ID.test(project.id)) throw lifecycleError('INVALID_PROJECT_ID', '项目 ID 不合法');
    if (deletedIds.has(project.id)) throw lifecycleError('PROJECT_DELETED', '此项目已删除，不能重新写入');
    const source = projectRecordPath(directory,project.id,legacy);
    const activeDirectory = path.dirname(source);
    await safeDirectory(activeDirectory);
    if (!(await regularFile(source))) throw lifecycleError('PROJECT_NOT_FOUND', '项目文件不存在');
    const sourceMedia = projectMediaPath(directory,project.id,legacy);
    const activeMediaParent = path.dirname(sourceMedia);
    const hasMediaRoot = await safeDirectory(activeMediaParent);
    const hadAssets = hasMediaRoot && await safeDirectory(sourceMedia);
    await safeDirectory(root, true);
    const archive = path.join(root, project.id);
    await io.mkdir(archive, { mode: 0o700 }); // Exclusive: never overwrite an earlier archive.
    const manifest = { version: 1, state: 'prepared', projectId: project.id, trashId: `d_${randomBytes(16).toString('hex')}`,
      name: project.name, revision: project.revision, deletedAt: new Date().toISOString(), hadAssets,
      ...(!legacy && {layout:'directory'}) };
    let prepared = false;
    try {
      await journal(archive, manifest); prepared = true;
      await sync(root); await sync(activeDirectory);
      if (hadAssets) { await io.rename(sourceMedia, path.join(archive, 'assets')); await sync(activeMediaParent); }
      await io.rename(source, path.join(archive, 'project.json'));
      await sync(activeDirectory); await sync(archive);
      await journal(archive, { ...manifest, state: 'deleted' });
      await sync(root);
      deletedIds.add(project.id);
      return { projectId: project.id, revision: project.revision, trashId: manifest.trashId };
    } catch (error) {
      try {
        if (prepared) {
          // The final journal rename may have succeeded before a directory fsync
          // failed. Put it back into recovery state before moving any files back.
          await io.rm(path.join(archive, '.tombstone.tmp'), { force: true });
          await journal(archive, manifest);
          await restorePrepared(archive, manifest);
        } else { await io.rm(archive, { recursive: true }); await sync(root); }
      } catch (rollbackError) {
        error.rollbackFailed = true;
        error.rollbackError = rollbackError;
      }
      throw error;
    }
  }
  return { deletedIds, trash };
}
