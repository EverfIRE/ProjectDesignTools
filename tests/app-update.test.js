import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, open, writeFile, readFile, rm, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { generateKeyPairSync, createHash, sign } from 'node:crypto';
import { createZipWriter } from '../server/zip.js';
import { createUpdater, signedDigest, magic, waitHealthy } from '../scripts/app-update.mjs';

async function fixture(t) {
  const root=await mkdtemp(join(resolve(tmpdir()),'luojian-release-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const pin=publicKey.export({type:'spki',format:'der'}).toString('base64');
  function files(version,extra={}) {
    const contents={'package.json':JSON.stringify({version}),'server/index.js':'v'+version,'public/index.html':'content',
      'scripts/remote-admin.mjs':'entry','scripts/LuojianService.cs':'host','node_modules/ws/index.js':'ws',...extra};
    const files=Object.entries(contents).map(([path,text])=>({path,sha256:createHash('sha256').update(text).digest('hex')}));
    contents['UPDATE_PUBLIC_KEY']=pin;
    contents['RELEASE_MANIFEST.json']=JSON.stringify({name:'LuojianWorkspace',profile:'runtime',version,files});
    return contents;
  }
  const dataDir=join(root,'data'),initial={...files('1.25.0',{'public/retired.js':'old'}),'data/sentinel':'user content','lan.config.json':'lan'};
  for(const [path,value] of Object.entries(initial)){
    await mkdir(dirname(join(root,path)),{recursive:true});
    await writeFile(join(root,path),value);
  }
  async function bundle(version='1.26.0',extra={},edit=()=>{}){
    const payload=files(version,{'server/new.js':'new',...extra});edit(payload);
    const path=join(root,'update.zip'),handle=await open(path,'w');
    try{
      const zip=createZipWriter(handle);
      for(const [name,content] of Object.entries(payload))await zip.add('LuojianWorkspace/'+name,content);
      await zip.finish();
    }finally{await handle.close();}
    const bytes=await readFile(path);
    return Buffer.concat([magic,sign(null,signedDigest(bytes),privateKey),bytes]);
  }
  const read=name=>readFile(join(root,name),'utf8');
  const calls=[],runtime={clients:0,queued:0,uploads:0};
  const status=async()=>({state:'running',settings:{dataDir},runtime:{...runtime,version:JSON.parse(await read('package.json')).version}});
  const make=healthy=>createUpdater({root,dataDir,control:async action=>calls.push(action),status,healthy});
  return {root,make,read,bundle,runtime,calls};
}
test('signed upgrade, removal, recovery and application-only rollback preserve data and settings',async t=>{
  const {make,bundle,read,root,calls,runtime}=await fixture(t);
  const installed=make();
  const bytes=await bundle();
  assert.equal(await installed.install(bytes),'1.26.0');
  assert.deepEqual(calls,['Stop','Start']);
  await assert.rejects(read('public/retired.js'),{code:'ENOENT'});
  assert.equal(await read('server/new.js'),'new');
  assert.equal((await installed.info()).previous,'1.25.0');
  await assert.rejects(installed.install(bytes),/更高/);
  assert.equal(await installed.rollback(),'1.25.0');
  assert.equal(await read('public/retired.js'),'old');
  await assert.rejects(read('server/new.js'),{code:'ENOENT'});
  await installed.install(bytes);
  const base=join(root,'.luojian-maintenance');
  await rename(join(base,'previous'),join(base,'pending'));
  await writeFile(join(root,'server/index.js'),'partial');
  assert.equal((await make().info()).interrupted,true);
  runtime.uploads=1;
  await assert.rejects(make().rollback(),/在线/);
  runtime.uploads=0;
  await make().rollback();
  assert.equal(await read('server/index.js'),'v1.25.0');
  assert.equal(await read('data/sentinel'),'user content');
  assert.equal(await read('lan.config.json'),'lan');
});
test('failed version check restores previous files and starts the prior service',async t=>{
  const {make,bundle,read,calls}=await fixture(t);
  const updater=make(async version=>{if(version==='1.26.0')throw Error('bad health');});
  await assert.rejects(updater.install(await bundle()),/已恢复/);
  assert.equal(await read('server/index.js'),'v1.25.0');
  assert.deepEqual(calls,['Stop','Start','Stop','Start']);
  await assert.rejects(waitHealthy(async()=>({state:'running',runtime:{version:'1'}}),'2',1));
});
test('invalid signatures, checksums, protected destinations and active clients fail before stopping',async t=>{
  const {make,bundle,read,runtime,calls}=await fixture(t);
  const updater=make();
  const corrupted=await bundle();corrupted[73]^=1;
  await assert.rejects(updater.install(corrupted),/签名/);
  await assert.rejects(updater.install(await bundle('1.26.0',{},p=>{p['public/index.html']='bad';})),/清单/);
  await assert.rejects(updater.install(await bundle('1.26.0',{'data/sentinel':'overwrite'})));
  await assert.rejects(updater.install(await bundle('1.26.0',{'scripts/LuojianService.cs':'changed'})),/宿主/);
  for(const counter of ['clients','uploads','queued']){
    runtime[counter]=1;
    await assert.rejects(updater.install(await bundle()),/在线/);
    runtime[counter]=null;
    await assert.rejects(updater.install(await bundle()),/无法确认/);
    runtime[counter]=0;
  }
  assert.deepEqual(calls,[]);
  assert.equal(await read('data/sentinel'),'user content');
});

test('only explicit forced installation may disconnect clients, never bypass transfer, write or rollback guards',async t=>{
  const {make,bundle,runtime,calls,read}=await fixture(t);
  const updater=make(), bytes=await bundle();
  runtime.clients=4;
  await assert.rejects(updater.install(bytes,{force:'true'}),/在线/);
  for(const key of ['queued','uploads']){
    runtime[key]=1;
    await assert.rejects(updater.install(bytes,{force:true}),/上传或写入/);
    runtime[key]=0;
  }
  runtime.clients=null;
  await assert.rejects(updater.install(bytes,{force:true}),/无法确认/);
  runtime.clients=4;
  const broken=Buffer.from(bytes);broken[20]^=1;
  await assert.rejects(updater.install(broken,{force:true}),/签名/);
  assert.deepEqual(calls,[]);
  assert.equal(await updater.install(bytes,{force:true}),'1.26.0');
  assert.deepEqual(calls,['Stop','Start']);
  assert.equal(await read('data/sentinel'),'user content');
  await assert.rejects(updater.rollback(),/在线/);
  runtime.clients=0;
  assert.equal(await updater.rollback(),'1.25.0');
  runtime.clients=1;
  await assert.rejects(updater.install(bytes),/在线/);
});

test('rollback keeps compressed archives out of an incompatible service',async t=>{
  const {make,bundle,runtime,calls}=await fixture(t);
  const installed=make();
  await installed.install(await bundle('1.28.4'));
  runtime.needsDocumentArchive=true;
  await assert.rejects(installed.rollback(),/不支持文档归档/);
  assert.deepEqual(calls,['Stop','Start']);
});

test('rollback protects projects with AI write limits until they are removed',async t=>{
  const {make,bundle,runtime,calls}=await fixture(t);
  const installed=make();
  await installed.install(await bundle('1.28.22'));
  runtime.needsAiWriteLimits=true;
  await assert.rejects(installed.rollback(),/不支持 AI 标签与正文限制/);
  assert.deepEqual(calls,['Stop','Start']);
  runtime.needsAiWriteLimits=false;
  assert.equal(await installed.rollback(),'1.25.0');
});

test('manual rollback refuses incompatible WPS grants before stopping the current service',async t=>{
  const {make,bundle,runtime,calls}=await fixture(t);
  const installed=make();
  await installed.install(await bundle('1.26.6'));
  runtime.needsPagePermissions=true;
  await assert.rejects(installed.rollback(),/旧版不支持当前页面权限/);
  assert.deepEqual(calls,['Stop','Start']);
  assert.equal((await installed.info()).previous,'1.25.0');
});

test('picker upgrade preserves untracked legacy copies and distinguishes collisions, missing files and modified files',async t=>{
  const {root,make,bundle,read,calls}=await fixture(t);
  const oldPath='public/wps-access-picker.css';
  const nextPath='public/permissions/wps-access-picker.css';
  const updater=make();
  await writeFile(join(root,oldPath),'local copy');
  await assert.rejects(updater.install(await bundle('1.26.6',{[oldPath]:'new'}),{force:true}),/清单外.*public\/wps-access-picker\.css/);
  const next=await bundle('1.26.7',{[nextPath]:'new'});
  await rm(join(root,'public/index.html'));
  await assert.rejects(updater.install(next),/文件缺失.*1\.25\.0.*public\/index\.html/);
  await writeFile(join(root,'public/index.html'),'changed');
  await assert.rejects(updater.install(next),/清单不一致.*public\/index\.html/);
  assert.deepEqual(calls,[]);
  assert.equal(await read('public/index.html'),'changed');
  await writeFile(join(root,'public/index.html'),'content');
  assert.equal(await updater.install(next),'1.26.7');
  assert.equal(await read(nextPath),'new');
  assert.equal(await read(oldPath),'local copy');
  assert.equal(await updater.rollback(),'1.25.0');
  await assert.rejects(read(nextPath),{code:'ENOENT'});
  assert.equal(await read(oldPath),'local copy');
  assert.equal(await read('data/sentinel'),'user content');
});
