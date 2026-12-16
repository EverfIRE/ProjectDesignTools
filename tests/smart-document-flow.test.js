import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, normalizeSmartDocument } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { flowLayout, flowLinkOperations, initialFlowOptions } from '../public/core/smart-document-flow.js';
import { flowSources } from '../public/smart-document-flow.js';

const link = (title, multiple = true) => ({ id: 'dep', title, type: 'recordLink', recordLinkSettings: { tableId:'t', multiple } });
const fixture = (fields = [], options = {}) => normalizeSmartDocument({ version:1, activeTableId:'t', tables:[{
  id:'t', title:'任务', fields:[{ id:'title', title:'任务名称', type:'text' }, ...fields],
  records:['a','b','c','d'].map(id => ({ id, values:{ title:id } })),
  views:[{ id:'grid', title:'表格', type:'grid' }, { id:'flow', title:'流程图', type:'flow', options }],
}] });
const context = document => ({ document, ...projectSmartTable(document, { viewId:'flow' }) });
const change = (document, ...args) => apply(document, flowLinkOperations(context(document), ...args));
const update = (document, recordId, ids) => apply(document, [{ type:'record:update', tableId:'t', recordId, values:{ dep:ids } }]);
const arrows = document => flowLayout(context(document)).edges.map(({ source, target }) => source + target);

test('flow uses the grid links in either direction, retaining additional and hidden dependencies', () => {
  const initial = fixture([link('前置任务')]);
  const doc = update(update(initial, 'c', ['a','b']), 'd', ['c']);
  const graph = flowLayout(context(doc));
  assert.deepEqual(arrows(doc), ['ac','bc','cd']);
  assert.equal(graph.positions.get('d').column, 2);
  const projection = projectSmartTable(doc, { viewId:'flow', options: { filters: [{fieldId:'title',operator:'ne',value:'b'}] } });
  assert.equal(flowLayout(projection).edges.length, 2);
  const removed = apply(doc, flowLinkOperations({ document:doc, ...projection }, 'a', 'c', true));
  assert.deepEqual(arrows(removed), ['bc','cd']);
  assert.throws(() => change(removed, 'd','b'), /循环/);
  const forward = change(fixture([link('后续任务')]), 'a','b');
  assert.deepEqual(forward.tables[0].records[0].values.dep, ['b']);
  assert.deepEqual(arrows(forward), ['ab']);
  assert.throws(() => change(forward, 'a', 'b'), /已存在/);
  assert.throws(() => change(forward, 'a', 'a'), /自身/);
  assert.throws(() => change(change(fixture([link('前置',false)]), 'a','b'), 'c','b'), /只允许/);
});

test('first connection adds a dedicated dependency column without reusing unrelated links', () => {
  const original = fixture([link('参考资料')]);
  assert.deepEqual(initialFlowOptions(original.tables[0]), {});
  const doc = change(original, 'a', 'd');
  const { field } = flowLayout(context(doc));
  assert.equal(field.title, '前置任务');
  assert.deepEqual(doc.tables[0].records[3].values[field.id], ['a']);
  assert.deepEqual(initialFlowOptions(doc.tables[0]), { flowFieldId:field.id, flowDirection:'predecessors' });
  const explicit = fixture([link('下一步')], { flowFieldId:'dep', flowDirection:'successors' });
  assert.deepEqual(arrows(update(explicit,'a',['d'])), ['ad']);
  const removed = apply(explicit,[{ type:'field:remove', tableId:'t', fieldId:'dep' }]);
  assert.equal(context(removed).view.options.flowFieldId, '');
});

test('a pre-existing cycle can be displayed and repaired without changing the other links', () => {
  const doc = update(update(fixture([link('依赖')]), 'a', ['b']), 'b', ['a']);
  assert.equal(flowLayout(context(doc)).cycle.size, 2);
  assert.deepEqual(arrows(change(doc,'a','b',true)), ['ba']);
});

test('flow component references survive copying, validate scope and disappear when their task is removed', () => {
  const item = { recordId:'a', pageId:'page', blockId:'image' };
  const initial = fixture([], { flowEmbeds:[item,{recordId:'b',resourceId:'shader'},{recordId:'c',homeModuleId:'home',blockId:'video'}] });
  const copy = apply(initial,[{type:'table:duplicate', tableId:'t'}]).tables[1];
  assert.equal(copy.views[1].options.flowEmbeds[0].recordId,copy.records[0].id);
  const doc = apply(initial,[{type:'record:remove',tableId:'t',recordId:'a'}]);
  assert.equal(context(doc).view.options.flowEmbeds.length,2);
  assert.throws(() => fixture([], {flowEmbeds:[item,item]}),/重复/);
  assert.throws(() => fixture([], {flowEmbeds:[{...item,recordId:'gone'}]}),/记录不存在/);
  assert.throws(() => fixture([], {flowEmbeds:[{...item,url:'https://invalid.example'}]}));
  assert.throws(() => fixture([], {flowDirection:'unknown'}));
  const sources = flowSources({pages:[{id:'page',archived:true,blocks:[{type:'image',id:'image'}]},
    {id:'other',blocks:[{id:'doc',type:'smartTable'},{id:'model',type:'model'}]}],
    resources:[{id:'shader',name:'镜头',type:'webgl',content:'sample'}]});
  assert.deepEqual([...sources.values()].map(s=>s.block.type), ['webgl','model']);
});
