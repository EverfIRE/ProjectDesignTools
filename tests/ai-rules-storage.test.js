import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,realpath,readFile,writeFile,rm,readdir} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createStorage} from '../server/storage.js';
import {projectDirectory} from '../server/project-paths.js';
import {validateBackupDirectory} from '../server/restore.js';
import {extractBackupZip} from '../server/zip-reader.js';
import {validateProject} from '../public/core/operations.js';
import {createLocalProject} from '../public/wiki-demo.js';
import {normalizeAiRules,aiRulesFileText} from '../public/core/ai-rules.js';
import {prepareLocalBackup,readProjectBackup} from '../public/project-transfer.js';
import {createPortableZip,openPortableZip} from '../public/core/portable-archive.js';
import {fixtureLink} from './helpers/filesystem.js';

const rules=normalizeAiRules({version:1,instructions:'按模块组织，先写结论。',requiredPaths:['设计/交付'],intervalMinutes:1440,
  duplicateCheck:'block',duplicateTerms:[['角色绑定','骨骼绑定']],writeLimits:{maxTags:3,tagMode:'existing',blockedTerms:['暂未填写'],requirePaths:true}});
const makeProject=()=>validateProject({...createLocalProject(),id:'P_RULES',aiRules:rules});
async function directory(t){
  const root=await mkdtemp(path.join(await realpath(tmpdir()),'luojian-rules-data-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  return root;
}

test('rules backup mirrors are declared and validated against the canonical project even after rebuilding the manifest',async t=>{
  const root=await directory(t);
  const {blob}=await prepareLocalBackup({project:makeProject()});
  const zip=await openPortableZip(blob);
  const manifest=JSON.parse(await (await zip.read('manifest.json')).text());
  assert.equal(await (await zip.read('AI_RULES.json')).text(),aiRulesFileText(rules));
  assert.deepEqual((await readProjectBackup(blob)).project.aiRules,rules);
  const entries=await Promise.all(manifest.files.map(async({path})=>({path,blob:await zip.read(path)})));
  entries.find(item=>item.path==='AI_RULES.json').blob=new Blob([aiRulesFileText({...rules,instructions:'另一份配置'})]);
  const rebuilt=await createPortableZip(entries,{manifest:files=>({...manifest,files})});
  await assert.rejects(readProjectBackup(rebuilt.blob),/AI_RULES.json/);
  const file=path.join(root,'backup.zip'), folder=path.join(root,'unpacked');
  await writeFile(file,new Uint8Array(await rebuilt.blob.arrayBuffer()));
  await mkdir(folder);
  await extractBackupZip(file,folder);
  await assert.rejects(validateBackupDirectory(folder),/AI_RULES.json/);
});

for(const legacy of [false,true])test('server AI rules copy follows changes, restart, trash and restore ('+(legacy?'legacy':'directory')+')',async t=>{
  const root=await directory(t);
  const project=makeProject();
  const initial={version:1,project,accessMode:'open',accessRevision:0,password:null,readerPassword:null,appliedOperations:[],dedupeFloorRevision:0};
  if (legacy) await writeFile(path.join(root,project.id+'.json'),JSON.stringify(initial));
  let storage=await createStorage(root);
  t.after(()=>storage.close());
  if (!legacy) await storage.save(initial);
  const folder=projectDirectory(root,project.id),copy=path.join(folder,'AI_RULES.json');
  assert.equal(await readFile(copy,'utf8'),aiRulesFileText(rules));
  const previous=storage.records.get(project.id);
  const modified={...rules,instructions:'统一按专业存放'};
  const next={...previous,project:{...previous.project,revision:1,aiRules:modified}};
  await assert.rejects(storage.save(next,previous,{beforeCommit(){throw Error('permission changed');}}),/permission changed/);
  assert.equal(await readFile(copy,'utf8'),aiRulesFileText(rules));
  assert.ok(!(await readdir(folder)).some(name=>name.endsWith('.tmp')));
  await storage.save(next,previous);
  assert.equal(await readFile(copy,'utf8'),aiRulesFileText(modified));
  await storage.close();
  await writeFile(copy,aiRulesFileText(rules));
  storage=await createStorage(root);
  const current=storage.records.get(project.id);
  assert.deepEqual(current.project.aiRules,modified);
  assert.equal(await readFile(copy,'utf8'),aiRulesFileText(modified));
  const {trashId}=await storage.trashProject(current);
  await assert.rejects(readFile(copy),{code:'ENOENT'});
  const restored=await storage.restoreProject(storage.projectTrash.get(trashId));
  assert.equal(await readFile(copy,'utf8'),aiRulesFileText(modified));
  const removed=structuredClone(restored);
  delete removed.project.aiRules;
  removed.project.revision++;
  await storage.save(removed,restored);
  await assert.rejects(readFile(copy),{code:'ENOENT'});
  const unrelated=path.join(root,'unrelated.txt');
  await writeFile(unrelated,'unrelated');
  if(await fixtureLink(t,unrelated,copy)){
    await assert.rejects(storage.save({...restored,project:{...restored.project,revision:removed.project.revision+1}},removed),/AI_RULES.json/);
    assert.equal(await readFile(unrelated,'utf8'),'unrelated');
    assert.equal(storage.records.get(project.id).project.aiRules,undefined);
  }
});

test('server restarts retain cached audits separately from project data and discard malformed reports',async t=>{
  const {createHash}=await import('node:crypto');
  const {auditAiRules}=await import('../public/core/ai-audit.js');
  const root=await directory(t);
  const project=makeProject();
  const {createPage,createBlock}=await import('../public/core/wiki.js');
  project.pages=['p1','p2'].map(id=>createPage('角色绑定验收',{id,blocks:[createBlock('markdown',{content:'验收前逐个检查手指骨骼的旋转范围以及肩膀蒙皮变形。'})]}));
  const report={...auditAiRules(project,[],1000),signature:createHash('sha256').update(JSON.stringify(project.aiRules)).digest('hex')};
  assert.equal(report.total,2);
  assert.equal(report.issues[1].matchId,'p1');
  const record={version:1,project,aiRulesReport:report,accessMode:'open',accessRevision:0,password:null,readerPassword:null,appliedOperations:[],dedupeFloorRevision:0};
  let storage=await createStorage(root);
  t.after(()=>storage.close());
  await storage.save(record);
  const file=storage.recordPath(project.id);
  await storage.close();
  storage=await createStorage(root);
  const loaded=storage.records.get(project.id);
  assert.deepEqual(loaded.aiRulesReport,report);
  assert.equal(loaded.project.revision,0);
  assert.equal(loaded.project.aiRulesReport,undefined);
  await storage.close();
  const disk=JSON.parse(await readFile(file,'utf8'));
  disk.aiRulesReport.issues[0].kind='invalid';
  await writeFile(file,JSON.stringify(disk));
  storage=await createStorage(root);
  const recovered=storage.records.get(project.id);
  assert.equal(recovered.aiRulesReport,undefined);
  assert.deepEqual(recovered.project,project);
});
