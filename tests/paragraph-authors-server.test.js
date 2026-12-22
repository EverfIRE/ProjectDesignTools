import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createApp} from '../server/app.js';
import {createDefaultHome} from '../public/core/home.js';
import {createPage,createBlock} from '../public/core/wiki.js';
import {createResource} from '../public/core/resources.js';
import {packPage} from '../public/core/document-archive.js';

const password = 'test-editor-password';
const key = 'block:body:content';
const article = id => createPage('正文', {id, summary:'自定摘要', updatedBy:'旧版署名',
  blocks:[createBlock('markdown',{id:'body',content:'上文\n\n下文'})]});

async function harness(t) {
  const dataDir = await mkdtemp(join(tmpdir(),'luojian-authors-'));
  const open = () => createApp({dataDir,host:'127.0.0.1',port:0,automationTickMs:0});
  let app = await open();
  t.after(async () => {
    await app.close();
    await rm(dataDir,{recursive:true,force:true});
  });
  async function request(path,token,body,status=200,{method,headers}={}) {
    const raw = Buffer.isBuffer(body);
    const response = await fetch('http://127.0.0.1:'+app.port+path, {
      method:method ?? (body === undefined ? 'GET' : 'POST'),
      headers:{
        ...(token && {Authorization:'Bearer '+token}),
        ...(body !== undefined && {'Content-Type':raw ? 'application/zip' : 'application/json'}),
        ...headers,
      },
      body:raw ? body : JSON.stringify(body),
    });
    if (response.status === 200 && path.endsWith('/export')) return Buffer.from(await response.arrayBuffer());
    const value = await response.json();
    assert.equal(response.status,status,JSON.stringify(value).slice(0,300));
    return value;
  }
  return {
    request,
    create: (fields={},route='/api/v1/projects') => request(route,null,{name:'联调',nickname:'创建人',password,...fields},201),
    join: (id,nickname) => request('/api/projects/'+id+'/join',null,{role:'editor',nickname,password}),
    async edit(session,revision,...ops) {
      const body = {expectedRevision:revision,requestId:'edit_'+revision,ops};
      return (await request('/api/v1/projects/'+session.project.id+'/operations',session.token,body)).project;
    },
    async restart() { await app.close(); app = await open(); },
  };
}

test('raw project creation cannot supply paragraph bylines or claim imported text, even in a compressed page', async t => {
  const h = await harness(t);
  const forged = {name:['伪造'],title:['伪造'],[key]:['伪造','伪造']};
  const home = {...createDefaultHome(),title:'旧首页',paragraphAuthors:forged};
  const documents = [{id:'d',mode:'graph',name:'原图',graph:{direction:'LR',nodes:[],edges:[],groups:[]},source:'',paragraphAuthors:forged}];
  const resources = [{...createResource('plot',{name:'原曲线'}),paragraphAuthors:forged}];
  const pages = [article('imported'),article('stored')];
  for (const page of pages) page.paragraphAuthors = forged;
  packPage(pages[1],'2026-01-12T00:00:00.000Z');
  for (const route of ['/api/projects','/api/v1/projects']) {
    const session = await h.create({home,documents,resources,pages},route);
    const p = session.project;
    assert.equal(p.pages[0].updatedBy,'旧版署名');
    assert.equal(p.pages[0].summary,'自定摘要');
    for (const entity of [p.home,...p.documents,...p.resources,...p.pages]) assert.equal(entity.paragraphAuthors,undefined);
    assert.equal(p.pages[1].vault.at,'2026-01-12T00:00:00.000Z');
    const restored = (await h.edit(session,0,{kind:'page:unstore',pageId:'stored'})).pages[1];
    assert.equal(restored.blocks[0].content,'上文\n\n下文');
    assert.equal(restored.paragraphAuthors,undefined);
    const changed = await h.edit(session,1,{kind:'block:update',pageId:'imported',id:'body',patch:{content:'上文\n\n修改下文'}});
    assert.deepEqual(changed.pages[0].paragraphAuthors,{[key]:['','创建人']});
  }
});

test('opening the built-in project does not make the visitor its author', async t => {
  const h = await harness(t);
  const {project} = await h.request('/api/workspace/demo',null,{key:'7'.repeat(64),nickname:'首次访问者'});
  assert.ok(project.pages.some(page => page.blocks.length));
  for (const entity of [project.home,...project.pages,...project.documents,...(project.resources ?? [])]) {
    assert.equal(entity.paragraphAuthors,undefined);
  }
});

test('attachment replacement updates the file and resource editor without taking credit for table text', async t => {
  const h = await harness(t);
  const writer = await h.create();
  const projectPath = '/api/v1/projects/'+writer.project.id;
  const {asset} = await h.request(projectPath+'/assets?name=brief.txt',writer.token,Buffer.from('draft'),201,
    {headers:{'Content-Type':'text/plain'}});
  const smartTable = {version:1,activeTableId:'tasks',tables:[{
    id:'tasks', title:'任务',
    fields:[{id:'brief',title:'说明',type:'longText'},{id:'files',title:'交付',type:'attachment'}],
    records:[{id:'row',values:{brief:'第一段\n第二段',files:[{name:asset.name,url:asset.url,mime:asset.mime,size:asset.size}]}}],
    views:[{id:'grid',type:'grid',title:'表格'}],
  }]};
  const saved = await h.edit(writer,0,{kind:'resource:add',resource:createResource('smartTable',{name:'追踪表',smartTable})});
  const editor = await h.join(writer.project.id,'附件编辑');
  const bytes = Buffer.from('new version');
  const digest = createHash('sha256').update(bytes).digest('hex');
  await h.request(asset.url,editor.token,bytes,200,{method:'PUT',headers:{
    'Content-Type':'text/plain','X-Asset-Sha256':digest,'X-Expected-Revision':String(saved.revision),'Idempotency-Key':'replace_brief',
  }});
  const [record] = (await h.request(projectPath,writer.token)).project.resources;
  assert.equal(record.smartTable.tables[0].records[0].values.files[0].sha256,digest);
  assert.equal(record.updatedBy,'附件编辑');
  assert.deepEqual(record.paragraphAuthors,saved.resources[0].paragraphAuthors);
  assert.deepEqual(record.paragraphAuthors['table:tasks:row:brief'],['创建人','创建人']);
});

test('history restores stamp only the changed paragraphs with the authenticated editor', async t => {
  const h = await harness(t);
  const first = await h.create();
  const second = await h.join(first.project.id,'校订人');
  const initial = await h.edit(first,0,{kind:'page:add',page:article('p')});
  const revised = await h.edit(second,1,{kind:'block:update',pageId:'p',id:'body',patch:{content:'上文\n\n待回退'}});
  assert.deepEqual(revised.pages[0].paragraphAuthors[key],['创建人','校订人']);
  const manager = await h.join(first.project.id,'回退人');
  const value = {...initial.pages[0],paragraphAuthors:{[key]:['伪造','伪造']}};
  const restored = await h.edit(manager,2,{kind:'history:apply',expectedRevision:2,changes:{pages:[{id:'p',value}]}});
  assert.equal(restored.pages[0].blocks[0].content,'上文\n\n下文');
  assert.deepEqual(restored.pages[0].paragraphAuthors[key],['创建人','回退人']);
  assert.equal(restored.pages[0].paragraphAuthors.title[0],'创建人');
});

test('full ZIP migration, archive restoration and restart keep original editors without assigning the importer', async t => {
  const h = await harness(t);
  const first = await h.create({pages:[article('legacy')]});
  const second = await h.join(first.project.id,'校订人');
  const home = {...first.project.home,title:'共享首页'};
  await h.edit(first,0,
    {kind:'home:replace',expected:first.project.home,home},
    {kind:'page:add',page:article('main')},
    {kind:'page:add',page:article('stored')},
    {kind:'doc:update',docId:first.project.documents[0].id,patch:{name:'图名称'}},
    {kind:'resource:add',resource:createResource('plot',{name:'曲线'})});
  await h.edit(second,1,...['main','stored'].map(pageId=>({kind:'block:update',pageId,id:'body',patch:{content:'上文\n\n新下文'}})));
  await h.edit(first,2,{kind:'page:store',pageId:'stored'});
  const bytes = await h.request('/api/projects/'+first.project.id+'/export',first.token);
  const pending = await h.request('/api/project-imports',null,bytes,201);
  const imported = await h.request('/api/project-imports/'+pending.importId+'/commit',pending.token,
    {name:'已迁移',password,nickname:'导入人'},201);
  assert.notEqual(imported.project.id,first.project.id);
  await h.restart();
  const next = await h.join(imported.project.id,'恢复人');
  const p = await h.edit(next,0,{kind:'page:unstore',pageId:'stored'});
  assert.deepEqual(p.home.paragraphAuthors.title,['创建人']);
  assert.deepEqual(p.documents[0].paragraphAuthors.name,['创建人']);
  assert.deepEqual(p.resources[0].paragraphAuthors.name,['创建人']);
  assert.equal(p.pages.find(page=>page.id==='legacy').paragraphAuthors,undefined);
  for (const id of ['main','stored']) {
    const page = p.pages.find(item=>item.id===id);
    assert.equal(page.summary,'自定摘要');
    assert.deepEqual(page.paragraphAuthors[key],['创建人','校订人']);
  }
});
