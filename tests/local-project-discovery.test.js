import test from 'node:test';
import assert from 'node:assert/strict';
import {scanLocalProjects} from '../public/local-project-folders.js';

function manifest(projectId, overrides = {}) {
  return { format:'wenshu-local-folder', version:2, projectId, name:'同名',
    generation:'g_'+'1'.repeat(32), projectSha256:'a'.repeat(64), assets:[], recordVersion:1, ...overrides };
}
function dir(name, data, children = [], access = 'granted') {
  return {
    kind:'directory', name, reads:[], visits:0,
    async isSameEntry(other) { return this === other; },
    async queryPermission({mode}) { assert.equal(mode,'read'); return access; },
    async requestPermission() { assert.fail('background discovery must never prompt'); },
    async getFileHandle(file, options) {
      this.reads.push([file,options]);
      if (!data) throw new DOMException('missing','NotFoundError');
      return {getFile:async()=>new Blob([JSON.stringify(data)])};
    },
    async *values() {
      this.visits++;
      yield* children;
    },
  };
}
const roots = (...dirs) => dirs.map((handle,i) => ({id:String(i),handle}));

test('searches the selected folder and descendants, skips project contents and groups copies by ID',async()=>{
  const first=dir('一',manifest('A',{version:1})), copy=dir('备份',manifest('A'));
  const other=dir('二',manifest('B')), deps=dir('node_modules',undefined,[dir('依赖',manifest('D'))]);
  const group=dir('分类',{name:'unrelated'},[other,copy]);
  const result=await scanLocalProjects(roots(dir('项目',undefined,[first,group,deps]),group,first));
  assert.deepEqual(result.projects.map(p=>p.id).sort(),['A','B']);
  assert.deepEqual(result.projects.find(p=>p.id==='A').locations.map(l=>l.path).sort(),['项目/一','项目/分类/备份']);
  assert.equal(result.projects.find(p=>p.id==='B').locations.length,1);
  assert.equal(deps.reads.length,0);
  for (const folder of [first,copy,other]) {
    assert.equal(folder.visits,0);
    assert.ok(folder.reads.length>0);
    for (const read of folder.reads) assert.deepEqual(read,['manifest.json',undefined]);
  }
});

test('excludes prior imports by original ID and directory identity without filtering by project name',async()=>{
  const moved=dir('原目录',manifest('changed')), copy=dir('拷贝',manifest('original')), other=dir('不同',manifest('new'));
  const known=[{ids:new Set(['browser','original']),binding:{handle:moved}}];
  const result=await scanLocalProjects(roots(moved,copy,other),{known});
  assert.deepEqual(result.projects.map(p=>p.id),['new']);
});

test('permission, missing roots and damaged manifests do not hide other search results',async()=>{
  const gone=dir('gone'), expired=dir('prompt',manifest('secret'),[],'prompt');
  gone.values=async function*(){ throw new DOMException('missing','NotFoundError'); };
  const broken=dir('bad',manifest('broken',{projectSha256:'xx'}));
  const good=dir('ok',manifest('good'));
  const {projects,reports}=await scanLocalProjects(roots(expired,gone,dir('group',undefined,[broken,good])));
  assert.equal(expired.reads.length,0);
  assert.deepEqual(reports.map(item=>item.state),['permission','missing','ok']);
  assert.equal(reports[2].invalid,1);
  assert.deepEqual(projects.map(item=>item.id),['good']);
});

test('bounds directory and entry enumeration, and stops when the workspace is replaced',async()=>{
  const children=Array.from({length:8},(_,i)=>dir(String(i),manifest('p'+i)));
  const root=dir('root',undefined,children);
  const limited=await scanLocalProjects(roots(root),{maxDirectories:3});
  assert.equal(limited.projects.length,2);
  assert.equal(limited.reports[0].limited,true);
  const few=await scanLocalProjects(roots(root),{maxEntries:2});
  assert.equal(few.projects.length,2);
  assert.equal(few.reports[0].limited,true);
  let current=true;
  const stop=dir('stop');
  stop.values=async function*(){current=false; yield children[7]; assert.fail('enumeration should stop');};
  await scanLocalProjects(roots(stop),{isCurrent:()=>current});
  assert.equal(children[7].reads.length,0);
});
