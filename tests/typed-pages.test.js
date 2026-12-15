import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOperations, validateProject } from '../public/core/operations.js';
import { createPage, createBlock } from '../public/core/wiki.js';
import { createHomeModule } from '../public/core/home.js';
import { createResource } from '../public/core/resources.js';
import { createTypedPageOperations, resolveTypedPage } from '../public/core/typed-pages.js';
import { collectProjectResources } from '../public/core/resource-index.js';

const DATE = '2026-11-03T00:00:00.000Z';
const base = () => validateProject({ id: 'PROJECT', name: '项目', revision: 1, createdAt: DATE, updatedAt: DATE,
  documents: [{ id: 'd_old', name: '已有图', mode: 'graph', source: '', graph: { direction: 'LR', nodes: [], edges: [], groups: [] } }], pages: [] });
const oldPage = (title, options = {}) => createPage(title, { createdAt: DATE, updatedAt: DATE, updatedBy: '原作者', ...options });

for (const kind of ['spreadsheet', 'smartTable']) test(`${kind} typed pages create their canonical source in one atomic batch and preserve metadata`, () => {
  const original = base();
  const { page, operations } = createTypedPageOperations(kind, '业务资料', { id: 'typed', order: 2, icon: '📋', summary: '摘要', createdAt: DATE, updatedAt: DATE }, original);
  assert.equal(operations.length, 2);
  assert.deepEqual(operations.map(item => item.kind), ['resource:add', 'page:add']);
  const saved = applyOperations(original, operations, { actor: '编辑者' });
  const typed = saved.pages[0];
  assert.equal(typed.kind, kind); assert.equal(typed.id, page.id); assert.deepEqual(typed.blocks, []);
  assert.equal(typed.summary, '摘要'); assert.equal(typed.order, 2); assert.equal(typed.updatedBy, '编辑者');
  const source = resolveTypedPage(saved, typed);
  assert.equal(source.kind, kind);
  assert.equal(source.resource.id, typed.resourceId);
  assert.equal(original.pages.length, 0); assert.equal(original.documents.length, 1);
  assert.deepEqual(validateProject(saved), saved);
  assert.throws(() => applyOperations(original, [...operations, { kind: 'page:add', page }]), /ID 已存在/);
  assert.equal(original.pages.length, 0); assert.equal(original.resources, undefined);
});

test('typed source reuse is validated and ordinary pages remain legacy compatible', () => {
  const project = base(); project.resources = [createResource('spreadsheet', { id: 'sheet' }), createResource('plot', { id: 'curve' })];
  assert.equal(resolveTypedPage(project, oldPage('旧页面')), null);
  assert.equal(resolveTypedPage(project, oldPage('普通页', { kind: 'document' })), null);
  const reused = createTypedPageOperations('spreadsheet', '复用页', { resourceId: 'sheet' }, project);
  assert.equal(reused.operations.length, 1); assert.equal(reused.page.resourceId, 'sheet');
  assert.throws(() => createTypedPageOperations('graph', '图页', { docId: 'd_old' }, project), /从资料创建/);
  assert.throws(() => createTypedPageOperations('spreadsheet', '错误', { resourceId: 'curve' }, project), /类型/);
  for (const invalid of [{ kind: 'unknown' }, { kind: 'spreadsheet', resourceId: 'absent' },
    { kind: 'graph', docId: 'absent' }, { kind: 'graph', docId: 'd_old', resourceId: 'sheet' },
    { kind: 'spreadsheet', resourceId: 'sheet', blocks: [createBlock('markdown')] }]) {
    assert.throws(() => validateProject({ ...project, pages: [oldPage('无效页', invalid)] }));
  }
});

test('archived typed pages keep canonical sources alive and reject block operations', () => {
  let project = base();
  project = applyOperations(project, createTypedPageOperations('spreadsheet', '表格', {id:'sheet'}, project).operations);
  project = applyOperations(project, [{kind:'page:add',page:oldPage('旧关系图',{id:'chart',kind:'graph',docId:'d_old'})}]);
  const sheet = project.pages[0], chart = project.pages[1];
  assert.throws(() => applyOperations(project, [{ kind: 'block:add', pageId: sheet.id, block: createBlock('markdown') }]), /专用页面|类型页面/);
  assert.throws(() => applyOperations(project, [{ kind: 'page:update', pageId: chart.id, patch: { docId: 'd_old' } }]), /不能修改字段/);
  project = applyOperations(project, project.pages.map(page => ({ kind: 'page:archive', pageId: page.id, archived: true })));
  assert.throws(() => applyOperations(project, [{ kind: 'resource:remove', resourceId: sheet.resourceId }]), /引用/);
  assert.throws(() => applyOperations(project, [{ kind: 'doc:remove', docId: chart.blocks[0].docId }]), /引用/);
});

test('canonical edits attribute typed pages, including archived pages, without changing their blocks', () => {
  let project = base();
  project = applyOperations(project, createTypedPageOperations('spreadsheet', '表格', {id:'sheet'}, project).operations);
  const legacy=oldPage('旧关系图',{id:'chart',kind:'graph',docId:'d_old',summary:'原摘要',parentId:'sheet'});
  project=validateProject({...project,pages:[...project.pages,legacy]});
  const chart=project.pages[1];
  assert.equal(chart.kind,'document');
  assert.equal(chart.id,'chart');
  assert.equal(chart.summary,'原摘要');
  assert.equal(chart.parentId,'sheet');
  assert.equal(chart.updatedBy,'原作者');
  assert.equal(chart.updatedAt,DATE);
  assert.equal(chart.blocks[0].docId,'d_old');
  assert.deepEqual(validateProject(project),project);
  project.pages.forEach(page => { page.updatedAt = DATE; page.updatedBy = '原作者'; });
  project.pages[0].archived = true;
  const resource = project.resources[0];
  const changed = applyOperations(project, [
    { kind: 'resource:update', resourceId: resource.id, patch: { name: '改名' }, expected: { name: resource.name } },
    { kind: 'doc:update', docId: chart.blocks[0].docId, patch: { name: '改图名' } },
  ], { actor: '资料作者' });
  for (const page of changed.pages) { assert.equal(page.updatedBy, '资料作者'); assert.notEqual(page.updatedAt, DATE); assert.deepEqual(page.blocks, project.pages.find(item=>item.id===page.id).blocks); }
  const noops = applyOperations(project, [{ kind: 'doc:update', docId: chart.blocks[0].docId, patch: { name: project.documents[0].name } }], { actor: '无变化者' });
  assert.equal(noops.pages[1].updatedAt, DATE); assert.equal(noops.pages[1].updatedBy, '原作者');
});

test('resource index deduplicates typed sources and references and points at an active typed page', () => {
  let project = base();
  project = applyOperations(project, createTypedPageOperations('spreadsheet', '财务表页', { id: 'sheetpage' }, project).operations);
  const typed = project.pages[0];
  project.pages.unshift(oldPage('引用页面', { id: 'ordinary', blocks: [createBlock('spreadsheet', { resourceId: typed.resourceId })] }));
  project = applyOperations(validateProject(project), [{ kind: 'page:update', pageId: typed.id, patch: { title: '本年财务' } }]);
  const entries = collectProjectResources(project);
  const entry = entries.find(item => item.resourceId === typed.resourceId);
  assert.equal(entries.filter(item => item.resourceId === typed.resourceId).length, 1);
  assert.equal(entry.pageId, 'sheetpage'); assert.equal(entry.blockId, ''); assert.equal(entry.title, '本年财务');
  assert.equal(entry.locations.length, 2); assert.ok(entry.locations.some(source => source.pageKind === 'spreadsheet'));
  assert.match(entry.searchText, /财务表页/); assert.match(entry.searchText, /本年财务/);
  project = applyOperations(project, [{ kind: 'page:archive', pageId: typed.id, archived: true }]);
  const archivedEntry = collectProjectResources(project).find(item => item.resourceId === typed.resourceId);
  assert.equal(archivedEntry.pageId, 'ordinary'); assert.equal(archivedEntry.title, '财务表页');
});

test('layout dimensions allow every grid column and bounded instance heights with null reset', () => {
  let project = base();
  project.pages = [oldPage('布局', { id: 'layout', blocks: Array.from({ length: 12 }, (_, i) => createBlock('markdown', { id: `b_${i}`, span: i + 1, height: 32 + i })) })];
  project.home.modules.push(createHomeModule('content', { id: 'custom', span: 5, height: 2400, block: createBlock('markdown') }));
  project = validateProject(project);
  assert.deepEqual(project.pages[0].blocks.map(block => block.span), Array.from({ length: 12 }, (_, i) => i + 1));
  assert.equal(project.pages[0].blocks[0].height, 32); assert.equal(project.home.modules.at(-1).height, 2400);
  const reset = applyOperations(project, [{ kind: 'block:update', pageId: 'layout', id: 'b_0', patch: { height: null }, expected: { height: 32 } }]);
  assert.equal(Object.hasOwn(reset.pages[0].blocks[0], 'height'), false);
  const noops = applyOperations(reset, [{ kind: 'block:update', pageId: 'layout', id: 'b_0', patch: { height: null }, expected: { height: null } }], { actor: '无变化者' });
  assert.equal(noops.pages[0].updatedAt, reset.pages[0].updatedAt); assert.equal(noops.pages[0].updatedBy, reset.pages[0].updatedBy);
  for (const height of [31, 2401, 33.5, '40', false]) assert.throws(() => validateProject({ ...project, pages: [oldPage('坏布局', { blocks: [createBlock('markdown', { height })] })] }));
  for (const span of [0, 13, 1.5]) assert.throws(() => validateProject({ ...project, pages: [oldPage('坏布局', { blocks: [createBlock('markdown', { span })] })] }));
});

test('resize layout guard compares optional heights and keeps legacy order/width snapshots compatible',()=>{
 const initial=applyOperations(base(),[{kind:'page:add',page:createPage('布局',{id:'layout_page',blocks:[createBlock('markdown',{id:'first',span:7}),createBlock('markdown',{id:'second',span:5,height:200})]})}]);
 const expectedLayout=[{id:'first',span:7,height:null},{id:'second',span:5,height:200}];
 const resize={kind:'block:update',pageId:'layout_page',id:'first',patch:{span:6,height:300},expected:{span:7,height:null},expectedLayout};
 assert.equal(applyOperations(initial,[resize]).pages.at(-1).blocks[0].height,300);
 const changed=applyOperations(initial,[{kind:'block:update',pageId:'layout_page',id:'second',patch:{height:250},expected:{height:200}}]);
 assert.throws(()=>applyOperations(changed,[resize]),/排布/);
 assert.equal(changed.pages.at(-1).blocks[0].span,7);
 const legacy={...resize,expectedLayout:expectedLayout.map(({id,span})=>({id,span}))};
 assert.equal(applyOperations(changed,[legacy]).pages.at(-1).blocks[0].height,300);
});
