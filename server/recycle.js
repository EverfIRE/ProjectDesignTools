import path from 'node:path';
import * as fs from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {constants} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';

export const RETENTION = 30 * 86400000;
export const recycleId = /^r_[a-f0-9]{32}$/;
export const expiresAt = entry => new Date(Date.parse(entry.retainedFrom ?? entry.deletedAt) + RETENTION).toISOString();
export const expired = (entry, now) => now >= Date.parse(expiresAt(entry));
export function conflict(message) {
  return Object.assign(new Error(message), {status:409,code:'RECYCLE_CONFLICT'});
}

async function directory(location, create=false) {
  if(create) await fs.mkdir(location,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
  if(!(await fs.lstat(location)).isDirectory() || await fs.realpath(location)!==location) throw Error('回收目录无效');
  return location;
}

async function read(file,limit) {
  if(!(await fs.lstat(file)).isFile())throw Error('回收文件无效');
  const handle=await fs.open(file,constants.O_RDONLY | (constants.O_NOFOLLOW||0));
  try{
    const info=await handle.stat();
    if(!info.isFile()||info.size>limit)throw Error('回收文件无效');
    return JSON.parse(await handle.readFile('utf8'));
  }finally{await handle.close();}
}

// Retire by rename first. A restart can finish an interrupted purge without
// trying to open half-deleted records as valid projects.
export async function createDisposal(dataDir) {
  const root=await directory(path.join(dataDir,'.recycle-purge'),true);
  async function finish(id){
    const target=await directory(path.join(root,id));
    await fs.rm(target,{recursive:true,force:true});
  }
  async function retry(){
    await directory(root);
    for(const id of await fs.readdir(root))if(/^[rd]_[a-f0-9]{32}$/.test(id))await finish(id);
  }
  return {retry,async retire(source,id){
    if(!/^[rd]_[a-f0-9]{32}$/.test(id))throw Error('回收编号无效');
    await directory(root);
    await directory(source);
    await fs.rename(source,path.join(root,id));
  }};
}

const collections=['pages','resources','documents'];
function removedItems(before,after){
  const result={};
  for(const key of collections){
    if(before[key]===after[key])continue;
    const ids=new Set((after[key]??[]).map(item=>item.id));
    const removed=(before[key]??[]).filter(item=>!ids.has(item.id));
    if(removed.length)result[key]=removed;
  }
  return result;
}

// Content is stored outside the public project. Only opaque identifiers are
// committed with the private project record, so a failed save cannot publish
// a deletion, or make a successful restore replayable after a crash.
export async function createRecycleStore(dataDir,{records,deletedIds,now,sync,limit,disposal}){
  const root=await directory(path.join(dataDir,'recycle'),true);
  const entries=new Map();
  const location=async id=>{
    if(!recycleId.test(id))throw Error('回收编号无效');
    return directory(path.join(root,id));
  };
  const committed=entry=>records.get(entry.projectId)?.recycleIds?.includes(entry.trashId);
  async function discard(id){
    await disposal.retire(await location(id),id);
    entries.delete(id);
  }
  async function check(entry){
    if(entries.get(entry.trashId)!==entry||expired(entry,now()))throw conflict('记录已恢复或已过期，请刷新。');
    const dir=await location(entry.trashId);
    if(!isDeepStrictEqual(await read(path.join(dir,'entry.json'),16384),entry))throw conflict('回收记录已改变，请检查数据目录。');
    return dir;
  }
  for(const id of await fs.readdir(root)){
    if(!recycleId.test(id))continue;
    const dir=await location(id);
    const names=await fs.readdir(dir);
    if(!names.includes('entry.json')){
      if(names.every(name=>['.entry.tmp','content.json'].includes(name)))await discard(id);
      continue;
    }
    const entry=await read(path.join(dir,'entry.json'),16384);
    if(entry?.trashId!==id||!['asset','content'].includes(entry.kind)||
      typeof entry.projectId!=='string'||!/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(entry.projectId)||
      typeof entry.name!=='string'||typeof entry.projectName!=='string'||!Number.isFinite(Date.parse(entry.deletedAt))||
      entry.kind==='asset'&&!/^a_[a-f0-9]{32}$/.test(entry.assetId))throw Error('服务器回收记录无效');
    // Moving the original manifest is the commit point in both directions.
    if(entry.kind==='asset'?!names.includes(entry.assetId+'.json'):!committed(entry)&&!deletedIds.has(entry.projectId)){
      await discard(id);continue;
    }
    entries.set(id,entry);
  }
  async function stage(project,details,payload){
    const trashId='r_'+randomBytes(16).toString('hex');
    const entry={trashId,projectId:project.id,projectName:project.name,deletedAt:new Date(now()).toISOString(),...details};
    await directory(root);
    const dir=path.join(root,trashId);
    await fs.mkdir(dir,{mode:0o700});
    try{
      const write=(file,data)=>fs.writeFile(path.join(dir,file),JSON.stringify(data),{mode:0o600,flag:'wx',flush:true});
      if(payload)await write('content.json',payload);
      await write('.entry.tmp',entry);
      await fs.rename(path.join(dir,'.entry.tmp'),path.join(dir,'entry.json'));
      await sync(dir);await sync(root);
      return {dir,entry,publish(){entries.set(trashId,entry);},abort:()=>discard(trashId)};
    }catch(error){await discard(trashId).catch(()=>{});throw error;}
  }
  async function prepare(previous,next){
    const items=removedItems(previous.project,next.project);
    const all=Object.values(items).flat();
    if(!all.length)return;
    const first=all[0],name=first.title||first.name||'未命名';
    const rules=previous.wpsAccess?.pages?.filter(rule=>items.pages?.some(page=>page.id===rule.pageId));
    const staged=await stage(previous.project,{kind:'content',name:all.length>1?name+' 等 '+all.length+' 项':name,
      type:items.pages?'页面':items.resources?'资料':'图表'},
      {items,...(rules?.length&&{rules,appId:previous.wpsAccess.appId})});
    next.recycleIds=[...(previous.recycleIds??[]).filter(id=>entries.has(id)),staged.entry.trashId];
    return staged;
  }
  return {entries,check,discard,stage,prepare,
    async content(entry){
      if(!committed(entry))throw conflict('该记录不属于当前项目或已经恢复。');
      return read(path.join(await check(entry),'content.json'),limit);
    },
    async sweep(){
      for(const [id,entry] of entries){
        if(expired(entry,now())){
          const dir=await location(id);
          if(!isDeepStrictEqual(await read(path.join(dir,'entry.json'),16384),entry))continue;
          await discard(id);
        }
      }
    }};
}
