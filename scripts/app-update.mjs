import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFile, writeFile, mkdir, rm, rename, lstat, mkdtemp, statfs, copyFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join, dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { extractBackupZip, ZIP_LIMITS } from '../server/zip-reader.js';
import { safeRelativePath } from '../server/backup-files.js';

export const magic = Buffer.from('LJU0001\n');
export const maxUpload = 256 * 1024 * 1024;
export const signedDigest = bytes => createHash('sha256').update(magic).update(bytes).digest();
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const manifestFile = 'RELEASE_MANIFEST.json';
const prefix = 'LuojianWorkspace/';
const rootFiles = new Set(['LICENSE','README.md','THIRD_PARTY_NOTICES.md','package.json','package-lock.json',
  'Dockerfile','.dockerignore','compose.yaml','compose.https.yaml','manage-server.ps1','remote-admin.cmd',
  // 旧版清单含 setup-lan-client.bat，升级清理和回退时仍需识别。
  'diagnose-lan.cmd','enable-lan-ip.cmd','repair-lan.cmd','setup-browser.cmd','setup-lan-client.bat',
  'start.bat','start-lan.bat','stop.bat','start.sh']);
const optional = async path => lstat(path).catch(e => { if(e.code !== 'ENOENT') throw e; return null; });
const parse = async path => JSON.parse(await readFile(path,'utf8'));
const version = text => {
  if (!/^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/.test(text)) throw Error('版本格式无效');
  return text.split('.').reduce((n,part)=>n*100000+Number(part),0);
};
function programPath(name) {
  safeRelativePath(name);
  return (rootFiles.has(name) || /^(public|server|scripts|docs|examples|third-party|node_modules\/ws)\//.test(name)) &&
    !name.split('/').some(part=>/[. ]$|[<>"|?*]/.test(part) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part));
}
export async function unpackRelease(bytes, publicKey, directory) {
  if (bytes.length > maxUpload || !bytes.subarray(0,8).equals(magic)) throw Error('请选择发布工具生成的 .lju 更新包');
  const key = createPublicKey({key:Buffer.from(publicKey,'base64'),type:'spki',format:'der'});
  const zip = bytes.subarray(72);
  if (key.asymmetricKeyType !== 'ed25519' || !verify(null,signedDigest(zip),key,bytes.subarray(8,72)))
    throw Error('发布签名不匹配，未停止服务');
  const file = join(directory,'package.zip');
  await writeFile(file,zip,{flag:'wx'});
  await extractBackupZip(file,directory,{
    limits:{ ...ZIP_LIMITS, files:10000, textBytes:768*1024*1024, archiveBytes:maxUpload },
    acceptPath(name,folder) {
      if (!name.startsWith(prefix)) return false;
      const path = name.slice(prefix.length);
      if (folder) return !path || programPath(path+'placeholder') || ['node_modules/','data/'].includes(path);
      return [manifestFile,'UPDATE_PUBLIC_KEY','data/README.md'].includes(path) || programPath(path);
    },
  });
  const stage = join(directory,'LuojianWorkspace');
  if ((await readFile(join(stage,'UPDATE_PUBLIC_KEY'),'utf8')).trim() !== publicKey) throw Error('更新包内的发布者不匹配');
  return stage;
}

async function inventory(root) {
  const bytes = await readFile(join(root,manifestFile));
  const {name,profile,files,version:tag} = JSON.parse(bytes);
  if (name !== 'LuojianWorkspace' || profile !== 'runtime' || !Array.isArray(files) || files.length > 10000)
    throw Error('请先安装带签名更新支持的完整运行包');
  version(tag);
  const names = new Set(), hashes = new Map();
  for (const {path,sha256} of files) {
    if (!programPath(path) || !/^[a-f0-9]{64}$/.test(sha256) || names.has(path.toLowerCase()))
      throw Error('发行文件清单无效');
    names.add(path.toLowerCase());
    hashes.set(path,sha256);
  }
  for (const required of ['server/index.js','public/index.html','package.json','node_modules/ws/index.js','scripts/remote-admin.mjs','scripts/LuojianService.cs'])
    if (!hashes.has(required)) throw Error('安装文件不完整，请部署完整运行包');
  if ((await parse(join(root,'package.json'))).version !== tag) throw Error('程序与发行清单版本不一致');
  hashes.set(manifestFile,sha(bytes));
  return { tag, hashes };
}

function inside(directory,path) {
  const rel=relative(directory,path);
  return !isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+sep);
}
async function checkedFile(root,name,dataDir) {
  if (name !== manifestFile && !programPath(name)) throw Error('不可更新的路径');
  const path = join(root,name);
  if (inside(dataDir,path))
    throw Error('工程数据与程序文件位置重合，已取消更新');
  let current = root;
  for (const part of name.split('/')) {
    current = join(current,part);
    const info = await optional(current);
    if (!info) return null;
    if (info.isSymbolicLink() || (current === path ? !info.isFile() || info.nlink>1 : !info.isDirectory())) throw Error('更新路径包含链接或类型不符的文件');
  }
  return sha(await readFile(path));
}
const wait = ms => new Promise(r=>setTimeout(r,ms));
// A second, already-open console may be running the former version. Only
// reload from this installation, after validating the installed inventory.
export async function verifyControllerRelease(root,dataDir,expected){
  const {tag,hashes}=await inventory(root);
  if(tag!==expected)throw Error('安装版本已经变化，请刷新后重试。');
  for(const name of ['scripts/controller-host.mjs','scripts/server-admin.mjs','public/core/app-version.js']){
    if(!hashes.has(name))throw Error('此安装版本不支持管理工具自动切换，请重新打开管理工具。');
  }
  for(const [name,hash] of hashes){
    if(await checkedFile(root,name,dataDir)!==hash)throw Error('安装文件校验未通过，请核对 '+name);
  }
}

export async function waitHealthy(status, expected, attempts=30) {
  for (let i=0;i<attempts;i++) {
    const state = await status().catch(()=>null);
    if (state?.state === 'running' && state.runtime?.version === expected) return;
    if (i+1<attempts) await wait(1000);
  }
  throw Error('服务未通过版本和运行状态检查');
}

// Only manifest-owned paths participate. The journal is written before Stop.
// Recovery is idempotent, including after interruption in the middle of a file copy.
export function createUpdater({root, dataDir, control, status, healthy = tag=>waitHealthy(status,tag)}) {
  root = resolve(root);
  const base = join(root,'.luojian-maintenance'), pending = join(base,'pending'), previous = join(base,'previous');
  const journal = dir=>join(dir,'plan.json');
  async function ensureBase(create=true) {
    if (inside(base,dataDir) || inside(dataDir,base)) throw Error('维护目录与项目数据路径重合');
    for (const path of [root,base,pending,previous]) {
      const info = await optional(path);
      if (info && (!info.isDirectory() || info.isSymbolicLink())) throw Error('更新目录不能是链接');
    }
    if(create)await mkdir(base,{recursive:true,mode:0o700});
  }
  async function checkIdle(force = false,rollbackTarget) {
    const current = await status();
    if (current.state !== 'running' || !current.runtime) throw Error('请先启动服务并确认运行状态');
    if(rollbackTarget&&current.runtime.needsAiWriteLimits&&version(rollbackTarget)<version('1.28.22'))
      throw Error('回退版本不支持 AI 标签与正文限制，请先备份工程、导出规则并清除新增的写入限制。');
    if(rollbackTarget&&current.runtime.needsDocumentArchive&&version(rollbackTarget)<version('1.28.3'))
      throw Error('回退版本不支持文档归档，请先取消归档并备份工程。');
    if(rollbackTarget&&current.runtime.needsPagePermissions&&version(rollbackTarget)<version('1.26.6'))
      throw Error('旧版不支持当前页面权限或新增角色。请先备份并在新版移除不兼容的权限，再回退。');
    const {clients,queued,uploads}=current.runtime;
    if (![clients,queued,uploads].every(n=>Number.isSafeInteger(n)&&n>=0))
      throw Error('无法确认在线连接、上传与写入数量，请检查服务运行状态');
    // Forced installs may disconnect editors, never interrupt an active
    // transfer or a queued commit. Manual rollback always requires idle.
    if (force === true && (queued || uploads))
      throw Error('仍有上传或写入正在进行，未停止服务。请在上传和写入结束后重新确认更新。');
    if ((clients && force !== true) || queued || uploads)
      throw Error('仍有用户在线或写入正在进行，请通知用户关闭工作空间后重试');
    if (resolve(current.settings.dataDir) !== resolve(dataDir)) throw Error('数据目录发生变化，请重新打开管理工具');
    return current.runtime.version;
  }
  async function replace(source, target, hash) {
    const dest = join(root,target);
    if (hash === null) { await rm(dest,{force:true}); return; }
    await mkdir(dirname(dest),{recursive:true});
    // Stage on the target volume with the destination folder's inherited service ACL.
    const staging = await mkdtemp(join(dirname(dest),'.luojian-write-'));
    try {
      const file = join(staging,'next');
      await copyFile(join(source,target),file);
      if (sha(await readFile(file)) !== hash) throw Error('写入后校验失败');
      await rename(file,dest);
    } finally { await rm(staging,{recursive:true,force:true}); }
  }
  async function restore(dir,manual) {
    const plan = await parse(journal(dir));
    if (manual && (await checkIdle(false,plan.from)) !== plan.to) throw Error('当前版本已发生变化');
    const backup = join(dir,'backup');
    for (const {name,old,next} of plan.changes) {
      const installed = await checkedFile(root,name,dataDir);
      if (manual && installed !== next) throw Error('安装文件已变化，无法自动回退');
      if (old !== null && await checkedFile(backup,name,dataDir) !== old) throw Error('回退副本校验失败');
    }
    if (manual) await rename(dir,pending);
    await control('Stop');
    for (const {name,old} of plan.changes) await replace(join(pending,'backup'),name,old);
    await control('Start');
    await healthy(plan.from);
    await rm(pending,{recursive:true,force:true});
    return plan.from;
  }
  async function rollback() {
    await ensureBase();
    if (await optional(journal(pending))) {
      const {runtime,settings}=await status();
      if (runtime && (runtime.clients || runtime.uploads || runtime.queued)) throw Error('仍有在线用户或未完成操作，请稍后再恢复');
      if (resolve(settings.dataDir)!==resolve(dataDir)) throw Error('数据目录发生变化，请重新打开管理工具');
      return restore(pending,false);
    }
    if (!await optional(journal(previous))) throw Error('没有可用的回退版本');
    return restore(previous,true);
  }
  async function info() {
    await ensureBase(false);
    const interrupted = !!await optional(journal(pending));
    const file = journal(interrupted ? pending : previous);
    return { interrupted, previous:await optional(file) ? (await parse(file)).from : null };
  }
  async function install(bytes, {force=false}={}) {
    await ensureBase();
    if (await optional(pending)) throw Error('上次更新未完成，请先回退');
    const publicKey = (await readFile(join(root,'UPDATE_PUBLIC_KEY'),'utf8')).trim();
    const work = await mkdtemp(join(base,'verify-'));
    try {
      const stage = await unpackRelease(bytes,publicKey,work);
      const before = await inventory(root), after = await inventory(stage);
      if (version(after.tag) <= version(before.tag)) throw Error('请选择比当前安装版本更高的更新包');
      if (before.hashes.get('scripts/LuojianService.cs') !== after.hashes.get('scripts/LuojianService.cs'))
        throw Error('服务宿主有变化，须在服务器本机升级');
      const changes = [];
      for (const name of new Set([...before.hashes.keys(),...after.hashes.keys()])) {
        const old = before.hashes.get(name) ?? null, next = after.hashes.get(name) ?? null;
        if (next !== null && sha(await readFile(join(stage,name))) !== next) throw Error('更新包内容与清单不一致');
        const installed = await checkedFile(root,name,dataDir);
        if (installed !== old) {
          if (old === null) throw Error('新增文件与安装目录中清单外的同名文件冲突，未覆盖。请备份并核对 '+name);
          if (installed === null) throw Error('已安装的程序文件缺失，请从 '+before.tag+' 原版完整包恢复 '+name);
          throw Error('已安装的程序文件与 '+before.tag+' 清单不一致，请备份并核对 '+name);
        }
        if (old !== next) changes.push({name,old,next});
      }
      const disk = await statfs(root);
      if (disk.bavail*disk.bsize < 1024**3) throw Error('请在安装盘至少保留 1 GiB 可用空间');
      const plan = join(work,'transaction'), backup = join(plan,'backup');
      await mkdir(backup,{recursive:true});
      for (const {name,old} of changes) if (old !== null) {
        const dest = join(backup,name);
        await mkdir(dirname(dest),{recursive:true});
        await copyFile(join(root,name),dest,constants.COPYFILE_EXCL);
        if (sha(await readFile(dest)) !== old) throw Error('回退副本校验失败');
      }
      await writeFile(journal(plan),JSON.stringify({from:before.tag,to:after.tag,changes}),{flag:'wx'});
      if ((await checkIdle(force)) !== before.tag) throw Error('服务版本与安装文件不一致');
      await rename(plan,pending);
      try {
        await control('Stop');
        for (const {name,next} of changes) await replace(stage,name,next);
        await control('Start');
        await healthy(after.tag);
        await rm(previous,{recursive:true,force:true});
        await rename(pending,previous);
      } catch (error) {
        try { await restore(pending,false); }
        catch { throw Error('升级或恢复未完成，请保留维护目录，使用“回退”重试并检查服务器日志'); }
        throw Error('升级失败，已恢复原版本 '+before.tag);
      }
      return after.tag;
    } finally { await rm(work,{recursive:true,force:true}); }
  }
  return {install,rollback,info};
}
