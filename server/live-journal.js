// The regular project.json is replaced on every commit. While interactive
// editors are active, one synced append protects the complete new record and
// its predecessors until the JSON files and their directories are synced.
import {constants} from 'node:fs';
import {open,lstat,rename,rm,readdir,mkdir,realpath} from 'node:fs/promises';
import {createHash,randomBytes} from 'node:crypto';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';

const hash=data=>createHash('sha256').update(data).digest('hex');
const frame=text=>hash(text)+' '+text;
const missing=error=>{if(error.code!=='ENOENT')throw error;return null;};
const noLinks=constants.O_NOFOLLOW||0;
const journalPath=target=>path.join(path.dirname(target),'.'+path.basename(target)+'.live');
const checkpointBytes=16*1024*1024;
const changed=()=>Object.assign(Error('工程或协作日志发生外部变动，文件已保留'),{code:'PROJECT_CHANGED_ON_DISK'});
const statFile=file=>lstat(file,{bigint:true});
const fingerprint=s=>[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs,s.nlink].join(':');
const canonical=text=>JSON.stringify(JSON.parse(text))+'\n';

async function readRegular(filename,limit,sync=false){
  const info=await statFile(filename);
  if(!info.isFile()||info.nlink!==1n||info.size>limit)throw Error('协作记录大小或类型不正确');
  const file=await open(filename,(sync?constants.O_RDWR:constants.O_RDONLY)|noLinks);
  try{
    const stamp=fingerprint(info);
    if(fingerprint(await file.stat({bigint:true}))!==stamp)throw changed();
    const bytes=await file.readFile();
    if(sync)await file.sync();
    if(fingerprint(await file.stat({bigint:true}))!==stamp)throw changed();
    return {bytes,stamp};
  }finally{await file.close();}
}
function isTorn(bytes,entries){
  let end=bytes.length;
  while(end&&bytes[end-1]===0)end--;
  const prefix=bytes.subarray(0,end);
  return entries.some(e=>end<e.bytes.length-1&&e.bytes.subarray(0,end).equals(prefix));
}
async function writeSynced(filename,bytes){
  const handle=await open(filename,'wx',0o600);
  try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
}

export function createLiveJournal({directory,syncDirectory,recordLimit,validateRecord}){
  const active=new Map(),backupDir=path.join(directory,'backups');
  async function checkBackupDirectory(){
    const info=await lstat(backupDir);
    if(!info.isDirectory()||await realpath(backupDir)!==backupDir)throw Error('备份目录已被替换');
  }
  async function syncCurrent(log){
    const {target}=log;
    const saved=await readRegular(target,recordLimit,true);
    if(hash(saved.bytes)!==log.digest)throw changed();
    if(log.backups.size){
      await checkBackupDirectory();
      const names=await readdir(backupDir);
      const pending=names.filter(name=>log.backups.has(name)).map(async name=>{
        const handle=await open(path.join(backupDir,name),constants.O_RDWR|noLinks);
        try{await handle.sync();}finally{await handle.close();}
      });
      for(const result of await Promise.allSettled(pending))if(result.status==='rejected')throw result.reason;
      await syncDirectory(backupDir);
      await syncDirectory(directory);
    }
    await syncDirectory(path.dirname(target));
    if(fingerprint(await statFile(target))!==saved.stamp||fingerprint(await statFile(journalPath(target)))!==log.stamp)throw changed();
    return saved;
  }
  // Rotate only after the committed JSON has replaced its predecessor.
  // Keep one synced base frame so the next append doesn't need to create a
  // directory entry. Both generations remain recoverable across rename.
  async function rotate(log){
    const {target}=log,file=journalPath(target);
    const saved=await syncCurrent(log);
    const temp=file+'.'+randomBytes(12).toString('hex')+'.tmp';
    try{
      await writeSynced(temp,Buffer.concat([Buffer.from(log.digest+' '),saved.bytes]));
      if(fingerprint(await statFile(target))!==saved.stamp||fingerprint(await statFile(file))!==log.stamp)throw changed();
      await rename(temp,file);
      await syncDirectory(path.dirname(target));
      const stat=await statFile(file);
      log.stamp=fingerprint(stat);
      log.bytes=Number(stat.size);
      log.backups.clear();
    }finally{await rm(temp,{force:true});}
  }
  function published(id){
    const log=active.get(id);
    if(log&&log.bytes>=checkpointBytes&&!log.rotating){
      log.rotating=rotate(log).catch(error=>{log.rotationError=error;});
    }
  }
  async function ready(log){
    if(log?.uncertain)throw Error('尚未确认上一次协作保存结果');
    if(log?.rotating)await log.rotating;
    if(log?.rotationError)throw log.rotationError;
  }
  async function checkpoint(id,target){
    const file=journalPath(target),log=active.get(id);
    if(!log)return;
    await ready(log);
    await syncCurrent(log);
    await rm(file);
    active.delete(id);
    await syncDirectory(path.dirname(target));
  }
  async function append(id,target,text,beforeCommit,backup,onSync){
    const log=active.get(id);
    await ready(log);
    const file=journalPath(target);
    const digest=hash(text);
    let data=digest+' '+text;
    if(!log){
      const {bytes}=await readRegular(target,recordLimit);
      data=frame(canonical(bytes))+data;
    }
    const flags=log?constants.O_WRONLY|constants.O_APPEND:constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL;
    const handle=await open(file,flags|noLinks,0o600);
    let writing=false;
    try{
      try{
        const info=await handle.stat({bigint:true});
        if(!info.isFile()||info.nlink!==1n||log&&fingerprint(info)!==log.stamp)throw changed();
        await beforeCommit();
        writing=true;
        await handle.writeFile(data);
        const synced=handle.sync();
        try{onSync?.();}finally{await synced;}
        if(!log)await syncDirectory(path.dirname(target));
        const stat=await handle.stat({bigint:true});
        if(stat.size!==info.size+BigInt(Buffer.byteLength(data)))throw changed();
        const backups=log?.backups??new Set();
        if(backup)backups.add(path.basename(backup));
        active.set(id,{id,target,backups,digest,stamp:fingerprint(stat),bytes:Number(stat.size)});
      }finally{await handle.close();}
    }catch(error){
      // Even close() can report a deferred write failure. Never acknowledge
      // or checkpoint a journal after an ambiguous append.
      if(writing){active.set(id,{uncertain:true});error.committed=true;}
      else if(!log)await rm(file,{force:true});
      throw error;
    }
  }

  // Recovery is performed under the server directory lock. A missing newline
  // means the final append was interrupted. A bad complete frame is fatal.
  async function recover(id,target){
    const file=journalPath(target);
    if(!await lstat(file).catch(missing))return;
    const log=await readRegular(file,checkpointBytes+2*recordLimit+1024);
    const entries=[];
    let start=0;
    for(let end;(end=log.bytes.indexOf(10,start))!==-1;start=end+1){
      const data=log.bytes.subarray(start,end+1);
      const bytes=data.subarray(65);
      const digest=hash(bytes);
      if(bytes.length>recordLimit||data[64]!==32||data.toString('utf8',0,64)!==digest)
        throw Error('协作日志校验失败，已保留原文件');
      entries.push({bytes,digest});
    }
    const current=await readRegular(target,recordLimit).catch(missing);
    if(!current&&entries.length<2)throw Error('工程文件缺失且协作日志不完整，日志已保留');
    const parse=bytes=>validateRecord(JSON.parse(bytes),id+'.json');
    if(!entries.length){
      parse(current.bytes);
      if(fingerprint(await statFile(file))!==log.stamp)throw changed();
      await rm(file);return;
    }
    const latest=entries.at(-1);
    const record=parse(latest.bytes);
    const first=parse(entries[0].bytes);
    const accessFields=['accessRevision','accessMode','creatorHash','discoverable','password','readerPassword','wpsAccess'];
    if(accessFields.some(key=>!isDeepStrictEqual(first[key],record[key])))throw changed();
    let revision=first.project.revision;
    for(let i=1;i<entries.length;i++){
      const item=i===entries.length-1?record:JSON.parse(entries[i].bytes);
      if(item.project?.id!==id||!Number.isSafeInteger(item.project.revision)||item.project.revision<=revision||
        (item.accessRevision??0)!==record.accessRevision)
        throw Error('协作日志与当前工程版本不一致，文件已保留');
      revision=item.project.revision;
    }
    // A power loss after rename can leave an empty, short or zero-padded
    // project file. Only accept an exact byte prefix of a known frame and
    // preserve the damaged bytes separately before replacing it.
    const torn=current&&entries.length>1&&isTorn(current.bytes,entries);
    if(current&&!torn){
      const digest=hash(canonical(current.bytes));
      if(!entries.some(e=>e.digest===digest))throw changed();
      const disk=parse(current.bytes);
      if(disk.accessRevision!==record.accessRevision||digest!==latest.digest&&record.project.revision<=disk.project.revision)
        throw changed();
    }
    // With only the base frame, no new commit was made. Preserve the
    // original file verbatim, including formatting of legacy records.
    const committedDigest=entries.length===1?hash(current.bytes):latest.digest;
    if(!current){
      // An exclusive create cannot replace a file concurrently restored by
      // an administrator. An interrupted write is still covered by the log.
      if(fingerprint(await statFile(file))!==log.stamp)throw changed();
      await writeSynced(target,latest.bytes);
    }else if(torn||hash(current.bytes)!==committedDigest){
      const suffix='.'+randomBytes(12).toString('hex');
      if(torn){
        await writeSynced(target+suffix+'.damaged',current.bytes);
        await syncDirectory(path.dirname(target));
      }
      const temporary=target+suffix+'.tmp';
      try{
        await writeSynced(temporary,latest.bytes);
        if(fingerprint(await statFile(target))!==current.stamp||fingerprint(await statFile(file))!==log.stamp)throw changed();
        await rename(temporary,target);
      }finally{await rm(temporary,{force:true});}
    }
    const backups=new Set();
    if(entries.length>1){
      await mkdir(backupDir,{mode:0o700}).catch(error=>{if(error.code!=='EEXIST')throw error;});
      await checkBackupDirectory();
    }
    for(const entry of entries.slice(-6,-1)){
      const prior=parse(entry.bytes);
      const name=id+'-r'+String(prior.project.revision).padStart(12,'0')+'.json';
      backups.add(name);
      const dest=path.join(backupDir,name);
      if(await lstat(dest).catch(missing)){
        const old=await readRegular(dest,recordLimit);
        if(hash(old.bytes)===entry.digest)continue;
        if(!isTorn(old.bytes,[entry])){
          if(hash(canonical(old.bytes))===entry.digest)continue;
          throw changed();
        }
        if(fingerprint(await statFile(dest))!==old.stamp)throw changed();
        await rename(dest,dest+'.'+randomBytes(12).toString('hex')+'.damaged');
        await syncDirectory(backupDir);
      }
      await writeSynced(dest,entry.bytes);
    }
    active.set(id,{id,target,backups,digest:committedDigest,stamp:log.stamp});
    await checkpoint(id,target);
  }
  return {append,recover,published,checkpoint,uncertain(id){active.set(id,{uncertain:true});},
    async close(){
      let error;
      for(const state of active.values())if(!state.uncertain){
        try{await checkpoint(state.id,state.target);}catch(cause){error??=cause;}
      }
      if(error)throw error;
    }};
}
