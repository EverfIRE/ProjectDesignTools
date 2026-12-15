import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {appendFile,mkdtemp,open,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createStorage} from '../server/storage.js';
import {createLiveJournal} from '../server/live-journal.js';

const id='p_crash';
function record(revision){
  const createdAt='2026-10-10T00:00:00.000Z';
  return {version:1,accessMode:'open',password:null,readerPassword:null,accessRevision:0,
    project:{id,revision,createdAt,updatedAt:createdAt,name:'协作测试 '+revision,pages:[],documents:[
      {id:'d_main',name:'图表',mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}
    ]},appliedOperations:[],dedupeFloorRevision:0};
}
async function fixture(t){
  const directory=await mkdtemp(path.join(tmpdir(),'luojian-journal-'));
  const storage=await createStorage(directory);
  const filename=storage.recordPath(id);
  await storage.save(record(0));
  let closed=false;
  async function close(){if(!closed){closed=true;await storage.close();}}
  t.after(async()=>{try{await close();}finally{await rm(directory,{recursive:true,force:true});}});
  return {storage,directory,filename,close,log:path.join(path.dirname(filename),'.project.json.live')};
}
async function killAfterCommit(t,h){
  await h.close();
  const mod=new URL('../server/storage.js',import.meta.url);
  const child=spawn(process.execPath,['--input-type=module','--eval',`
    import {createStorage} from ${JSON.stringify(mod.href)};
    const db=await createStorage(${JSON.stringify(h.directory)});
    for(const row of ${JSON.stringify([record(1),record(2)])}){
      await db.save(row,db.records.get(row.project.id),{live:true});
    }
    setInterval(()=>{},10000);
    process.send('committed');`],{stdio:['ignore','ignore','inherit','ipc']});
  t.after(()=>{if(child.exitCode===null&&!child.killed)child.kill('SIGKILL');});
  const exited=once(child,'exit');
  assert.equal((await Promise.race([once(child,'message'),exited]))[0],'committed');
  child.kill('SIGKILL');
  await exited;
}
async function verifyRecovery(h){
  const db=await createStorage(h.directory);
  try{
    assert.equal(db.records.get(id).project.name,'协作测试 2');
    assert.equal(JSON.parse(await readFile(h.filename)).project.revision,2);
    await assert.rejects(readFile(h.log),{code:'ENOENT'});
    for(const revision of [0,1]){
      const backup=path.join(h.directory,'backups',id+'-r'+String(revision).padStart(12,'0')+'.json');
      assert.equal(JSON.parse(await readFile(backup)).project.revision,revision);
    }
  }finally{await db.close();}
}

test('SIGKILL after acknowledged live writes replays over prior JSON and ignores incomplete final append',async t=>{
  const h=await fixture(t);
  const old=await readFile(h.filename);
  await killAfterCommit(t,h);
  await writeFile(h.filename,old);
  await appendFile(h.log,'0123456789 incomplete');
  await rm(path.join(h.directory,'backups'),{recursive:true});
  await verifyRecovery(h);
  await verifyRecovery(h);
});

for(const damage of ['empty','short','zero-padded'])test('preserve and recover '+damage+' post-rename project from complete frames',async t=>{
  const h=await fixture(t);
  await killAfterCommit(t,h);
  const original=await readFile(h.filename);
  const prefix=original.subarray(0,original.indexOf('协作测试')+1);
  const bytes=damage==='empty'?Buffer.alloc(0):damage==='short'?prefix:Buffer.concat([prefix,Buffer.alloc(128)]);
  await writeFile(h.filename,bytes);
  await writeFile(path.join(h.directory,'backups',id+'-r000000000001.json'),Buffer.alloc(0));
  await verifyRecovery(h);
  const folder=path.dirname(h.filename);
  const saved=(await readdir(folder)).find(name=>name.endsWith('.damaged'));
  assert.deepEqual(await readFile(path.join(folder,saved)),bytes);
});

test('replacement during live editing blocks reload, ordinary saves, checkpoint and recovery without removing either file',async t=>{
  const h=await fixture(t);
  const next=record(1);
  await h.storage.save(next,h.storage.records.get(id),{live:true});
  const log=await readFile(h.log);
  const external=JSON.stringify(record(9));
  await writeFile(h.filename+'.replace',external);
  await rename(h.filename+'.replace',h.filename);
  const conflict={code:'PROJECT_CHANGED_ON_DISK'};
  await assert.rejects(h.storage.readForOpen(id,next),conflict);
  await assert.rejects(h.storage.save(record(2),next),conflict);
  await assert.rejects(h.close(),conflict);
  await assert.rejects(createStorage(h.directory),/外部变动/);
  assert.equal(await readFile(h.filename,'utf8'),external);
  assert.deepEqual(await readFile(h.log),log);
});

test('corruption of a complete journal frame prevents checkpoint and recovery',async t=>{
  const h=await fixture(t);
  await h.storage.save(record(1),h.storage.records.get(id),{live:true});
  const original=await readFile(h.filename);
  await appendFile(h.log,'corrupt\n');
  await assert.rejects(h.close(),{code:'PROJECT_CHANGED_ON_DISK'});
  await assert.rejects(createStorage(h.directory),/校验失败/);
  assert.deepEqual(await readFile(h.filename),original);
  assert.ok((await readFile(h.log,'utf8')).endsWith('corrupt\n'));
});

test('a deferred close error marks the write uncertain and prevents further appends',async t=>{
  const h=await fixture(t);
  const journal=createLiveJournal({directory:h.directory,recordLimit:1024*1024,syncDirectory:async()=>{}});
  const probe=await open(h.filename,'r');
  const proto=Object.getPrototypeOf(probe),write=proto.writeFile;
  await probe.close();
  t.mock.method(proto,'writeFile',async function(...args){
    const value=await write.apply(this,args);
    const close=this.close;
    this.close=async()=>{await close.call(this);throw Error('deferred close error');};
    return value;
  });
  const append=()=>journal.append(id,h.filename,JSON.stringify(record(1))+'\n',async()=>{});
  await assert.rejects(append(),{message:'deferred close error',committed:true});
  await assert.rejects(append(),/尚未确认/);
  await journal.close();
  assert.ok((await readFile(h.log)).length>0);
});

test('guard cancellation leaves no new journal, clean shutdown checkpoints durable state',async t=>{
  const h=await fixture(t);
  const previous=h.storage.records.get(id);
  await assert.rejects(h.storage.save(record(1),previous,{live:true,beforeCommit(){throw Error('cancelled');}}),/cancelled/);
  await assert.rejects(readFile(h.log),{code:'ENOENT'});
  for(let n=1;n<=7;n++)await h.storage.save(record(n),h.storage.records.get(id),{live:true});
  await h.close();
  await assert.rejects(readFile(h.log),{code:'ENOENT'});
  assert.equal(JSON.parse(await readFile(h.filename)).project.revision,7);
  assert.equal((await readdir(path.join(h.directory,'backups'))).length,5);
});

test('an incomplete first write leaves original formatting intact',async t=>{
  const h=await fixture(t);
  const original=JSON.stringify(JSON.parse(await readFile(h.filename)),null,2);
  await killAfterCommit(t,h);
  const bytes=await readFile(h.log);
  await writeFile(h.log,bytes.subarray(0,bytes.indexOf(10)+6));
  await writeFile(h.filename,original);
  const db=await createStorage(h.directory);
  try{
    assert.equal(db.records.get(id).project.revision,0);
    assert.equal(await readFile(h.filename,'utf8'),original);
    await assert.rejects(readFile(h.log),{code:'ENOENT'});
  }finally{await db.close();}
});

test('a mismatched or truncated external edit does not qualify as a torn project',async t=>{
  const h=await fixture(t);
  await killAfterCommit(t,h);
  const log=await readFile(h.log);
  const invalid='{"different":true,';
  await writeFile(h.filename,invalid);
  await assert.rejects(createStorage(h.directory));
  assert.equal(await readFile(h.filename,'utf8'),invalid);
  assert.deepEqual(await readFile(h.log),log);
});

test('a synced complete journal can recover a missing project entry after process death',async t=>{
  const h=await fixture(t);
  await killAfterCommit(t,h);
  await rm(h.filename);
  await verifyRecovery(h);
});

test('legacy data directories discover their own recovery log even if the JSON is gone',async t=>{
  const h=await fixture(t);
  await killAfterCommit(t,h);
  await rm(h.filename);
  const log=path.join(h.directory,'.'+id+'.json.live');
  await rename(h.log,log);
  const db=await createStorage(h.directory);
  try{
    assert.equal(db.isLegacyProject(id),true);
    assert.equal(db.records.get(id).project.revision,2);
    await assert.rejects(readFile(log),{code:'ENOENT'});
  }finally{await db.close();}
});

test('journal rotation waits for the replacement and keeps the next edit recoverable',async t=>{
  const h=await fixture(t);
  const large=n=>{
    const value=record(n);
    value.project.documents[0].source='长'.repeat(410000)+n;
    return value;
  };
  for(let i=1;i<=15;i++)await h.storage.save(large(i),h.storage.records.get(id),{live:true});
  // 14 writes exceed 16 MiB. The next one waits for the durable rotation,
  // leaving just the verified base and the new revision.
  const frames=(await readFile(h.log,'utf8')).trim().split('\n');
  assert.deepEqual(frames.map(row=>JSON.parse(row.slice(65)).project.revision),[14,15]);
  await h.close();
  const again=await createStorage(h.directory);
  try{assert.equal(again.records.get(id).project.documents[0].source,large(15).project.documents[0].source);}
  finally{await again.close();}
});
