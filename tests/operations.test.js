import test from 'node:test';
import assert from 'node:assert/strict';
import {createProjectEditHistory} from '../public/edit-history.js';
import {defaultPlot} from '../public/core/plot.js';
import {prepareProjectImport} from '../public/wiki-import.js';

const implementation = await import('../public/core/operations.js').catch((error) => {
  if (error.code === 'ERR_MODULE_NOT_FOUND') return {};
  throw error;
});
const { applyOperations, validateProject } = implementation;
const available = typeof applyOperations === 'function' && typeof validateProject === 'function';
const behavior = (name, fn) => test(name, { skip: !available }, fn);

export function fixture() {
  return {
    id: 'P123456', name: '协作项目', revision: 0,
    createdAt: '2026-11-03T00:00:00.000Z', updatedAt: '2026-11-03T00:00:00.000Z',
    documents: [{ id: 'doc_1', name: '流程', mode: 'graph', source: '', graph: {
      direction: 'LR',
      nodes: [
        { id: 'n_a', label: '甲', x: 10, y: 20, width: 180, height: 72, shape: 'rounded', color: 'mint' },
        { id: 'n_b', label: '乙', x: 300, y: 20, width: 180, height: 72, shape: 'rect', color: 'blue' },
      ],
      edges: [{ id: 'e_1', source: 'n_a', target: 'n_b', label: '关系', direction: 'forward', style: 'solid' }],
      groups: [{ id: 'g_1', label: '一组', nodeIds: ['n_a', 'n_b'], color: 'mint' }],
    } }],
  };
}

test('shared project validator and operation reducer are available', () => {
  assert.equal(typeof applyOperations, 'function', 'the shared atomic operation reducer must exist');
  assert.equal(typeof validateProject, 'function', 'the import validator must exist');
});

behavior('independent entity patches merge without mutating the input or changing revision', () => {
  const original = fixture();
  const before = structuredClone(original);
  const first = applyOperations(original, [{ kind: 'node:update', docId: 'doc_1', id: 'n_a', patch: { label: '甲的新标题' } }]);
  const merged = applyOperations(first, [{ kind: 'node:update', docId: 'doc_1', id: 'n_b', patch: { color: 'amber' } }]);
  assert.equal(merged.documents[0].graph.nodes[0].label, '甲的新标题');
  assert.equal(merged.documents[0].graph.nodes[1].color, 'amber');
  assert.equal(merged.revision, 0);
  assert.deepEqual(original, before);
});

behavior('fixed pins survive project validation, node movement and JSON save/reload', () => {
  const original = fixture();
  Object.assign(original.documents[0].graph.edges[0], { sourcePort: 'top', targetPort: 'left' });
  const moved = applyOperations(original, [{ kind: 'nodes:move', docId: 'doc_1', positions: [
    { id: 'n_a', x: 500, y: -300 }, { id: 'n_b', x: -600, y: 800 },
  ] }]);
  const restored = validateProject(JSON.parse(JSON.stringify(moved)));
  assert.deepEqual(restored.documents[0].graph.edges[0], {
    id: 'e_1', source: 'n_a', target: 'n_b', label: '关系', direction: 'forward', style: 'solid',
    sourcePort: 'top', targetPort: 'left',
  });
  assert.deepEqual(restored.documents[0].graph.nodes.map(({ x, y }) => [x, y]), [[500, -300], [-600, 800]]);
  assert.deepEqual(original.documents[0].graph.nodes.map(({ x, y }) => [x, y]), [[10, 20], [300, 20]]);
});

behavior('edge additions and endpoint reconnection retain independent optional pins', () => {
  const added = applyOperations(fixture(), [{ kind: 'edge:add', docId: 'doc_1', edge: {
    id: 'e_2', source: 'n_a', target: 'n_b', label: '', direction: 'forward', style: 'solid', sourcePort: 'right', targetPort: 'bottom',
  } }]);
  assert.equal(added.documents[0].graph.edges[1].sourcePort, 'right');
  assert.equal(added.documents[0].graph.edges[1].targetPort, 'bottom');
  const reconnected = applyOperations(added, [{ kind: 'edge:update', docId: 'doc_1', id: 'e_2', patch: { source: 'n_b', sourcePort: 'top' } }]);
  assert.deepEqual(reconnected.documents[0].graph.edges[1], {
    id: 'e_2', source: 'n_b', target: 'n_b', label: '', direction: 'forward', style: 'solid', sourcePort: 'top', targetPort: 'bottom',
  });
  const automatic = applyOperations(reconnected, [{ kind: 'edge:update', docId: 'doc_1', id: 'e_2', patch: { targetPort: 'auto' } }]);
  assert.equal(automatic.documents[0].graph.edges[1].sourcePort, 'top');
  assert.equal(automatic.documents[0].graph.edges[1].targetPort, 'auto');
});

behavior('all five pin choices validate without adding pins to legacy edges', () => {
  const legacy = validateProject(fixture()).documents[0].graph.edges[0];
  assert.equal(Object.hasOwn(legacy, 'sourcePort'), false);
  assert.equal(Object.hasOwn(legacy, 'targetPort'), false);
  for (const port of ['auto', 'top', 'right', 'bottom', 'left']) {
    const project = fixture();
    Object.assign(project.documents[0].graph.edges[0], { sourcePort: port, targetPort: port });
    const restored = validateProject(project).documents[0].graph.edges[0];
    assert.equal(restored.sourcePort, port);
    assert.equal(restored.targetPort, port);
  }
});

behavior('invalid explicit pins are rejected by imports, additions and atomic updates', () => {
  for (const key of ['sourcePort', 'targetPort']) {
    for (const value of ['north', 'TOP', '', null, undefined, false, 0, {}, '__proto__']) {
      const invalid = fixture();
      invalid.documents[0].graph.edges[0][key] = value;
      assert.throws(() => validateProject(invalid), `${key}=${String(value)} must not be imported`);
      assert.throws(() => applyOperations(fixture(), [{ kind: 'edge:add', docId: 'doc_1', edge: { ...invalid.documents[0].graph.edges[0], id: 'e_bad' } }]));
      const original = fixture();
      assert.throws(() => applyOperations(original, [
        { kind: 'node:update', docId: 'doc_1', id: 'n_a', patch: { label: '不能部分保存' } },
        { kind: 'edge:update', docId: 'doc_1', id: 'e_1', patch: { [key]: value } },
      ]));
      assert.equal(original.documents[0].graph.nodes[0].label, '甲');
    }
  }
});

behavior('an invalid operation makes an entire batch atomic', () => {
  const original = fixture();
  assert.throws(() => applyOperations(original, [
    { kind: 'node:update', docId: 'doc_1', id: 'n_a', patch: { label: '不能部分保存' } },
    { kind: 'edge:add', docId: 'doc_1', edge: { id: 'e_bad', source: 'n_a', target: 'missing', label: '', direction: 'forward', style: 'solid' } },
  ]));
  assert.equal(original.documents[0].graph.nodes[0].label, '甲');
  assert.equal(original.documents[0].graph.edges.length, 1);
});

behavior('node removal cascades edges and groups; stale updates cannot resurrect it', () => {
  const removed = applyOperations(fixture(), [{ kind: 'node:remove', docId: 'doc_1', id: 'n_a' }]);
  const result = applyOperations(removed, [
    { kind: 'node:update', docId: 'doc_1', id: 'n_a', patch: { x: 999 } },
    { kind: 'nodes:move', docId: 'doc_1', positions: [{ id: 'n_a', x: 10, y: 20 }, { id: 'n_b', x: 80, y: 90 }] },
    { kind: 'node:remove', docId: 'doc_1', id: 'n_a' },
  ]);
  assert.deepEqual(result.documents[0].graph.nodes.map(n => n.id), ['n_b']);
  assert.equal(result.documents[0].graph.nodes[0].x, 80);
  assert.deepEqual(result.documents[0].graph.edges, []);
  assert.deepEqual(result.documents[0].graph.groups[0].nodeIds, ['n_b']);
});

behavior('documents, groups, edge fields, graph direction and project title apply together', () => {
  const original = fixture();
  const second = { id: 'doc_2', name: '其他', graph: { direction: 'TB', nodes: [], edges: [], groups: [] }, mode: 'text', source: 'sequenceDiagram\nA->>B: 你好' };
  const result = applyOperations(original, [
    { kind: 'project:rename', name: '新的项目' },
    { kind: 'doc:add', document: second },
    { kind: 'doc:update', docId: 'doc_2', patch: { name: '时序图', source: 'sequenceDiagram\nA->>B: 保留原文' } },
    { kind: 'group:update', docId: 'doc_1', id: 'g_1', patch: { label: '新组名', color: 'rose' } },
    { kind: 'edge:update', docId: 'doc_1', id: 'e_1', patch: { direction: 'both', style: 'dashed' } },
    { kind: 'graph:direction', docId: 'doc_1', direction: 'RL' },
  ]);
  assert.equal(result.name, '新的项目');
  assert.equal(result.documents[1].source, 'sequenceDiagram\nA->>B: 保留原文');
  assert.equal(result.documents[1].mode, 'text');
  assert.equal(result.documents[0].graph.groups[0].label, '新组名');
  assert.equal(result.documents[0].graph.edges[0].direction, 'both');
  assert.equal(result.documents[0].graph.direction, 'RL');
  assert.equal(applyOperations(result, [{ kind: 'doc:remove', docId: 'doc_2' }]).documents.length, 1);
  assert.throws(() => applyOperations(original, [{ kind: 'doc:remove', docId: 'doc_1' }]));
});

behavior('import validation strips unknown fields without accepting broken references or hostile IDs', () => {
  const original = fixture();
  original.password = 'must not propagate';
  original.documents[0].graph.nodes[0].onClick = 'arbitrary code';
  const clean = validateProject(original);
  assert.equal(clean.password, undefined);
  assert.equal(clean.documents[0].graph.nodes[0].onClick, undefined);
  original.documents[0].graph.edges[0].target = 'missing';
  assert.throws(() => validateProject(original));
  original.documents[0].graph.edges[0].target = 'n_b';
  original.documents[0].id = '../escape';
  assert.throws(() => validateProject(original));
});

behavior('invalid coordinates, prototype fields, immutable IDs, duplicates and graph limits are rejected', () => {
  for (const patch of [{ x: NaN }, { y: Infinity }, { width: -1 }, { id: 'overwrite' }, JSON.parse('{"__proto__":{"polluted":true}}')]) {
    assert.throws(() => applyOperations(fixture(), [{ kind: 'node:update', docId: 'doc_1', id: 'n_a', patch }]));
  }
  assert.throws(() => applyOperations(fixture(), [{ kind: 'node:add', docId: 'doc_1', node: fixture().documents[0].graph.nodes[0] }]));
  const overfull = fixture();
  overfull.documents[0].graph.nodes = Array.from({ length: 2001 }, (_, i) => ({ ...fixture().documents[0].graph.nodes[0], id: `n_${i}` }));
  overfull.documents[0].graph.edges = [];
  overfull.documents[0].graph.groups = [];
  assert.throws(() => validateProject(overfull), /2000|2,000/);
  assert.equal({}.polluted, undefined);
});

behavior('text-only documents preserve exact source and reject graphical mutation until explicitly converted', () => {
  const project = fixture();
  project.documents[0].mode = 'text';
  project.documents[0].source = 'sequenceDiagram\n    Alice->>Bob: <hello> & 你好\n';
  const normalized = validateProject(project);
  assert.equal(normalized.documents[0].source, project.documents[0].source);
  assert.throws(() => applyOperations(project, [{ kind: 'node:update', docId: 'doc_1', id: 'n_a', patch: { x: 0 } }]));
  const converted = applyOperations(project, [
    { kind: 'doc:update', docId: 'doc_1', patch: { mode: 'graph' } },
    { kind: 'graph:replace', docId: 'doc_1', graph: fixture().documents[0].graph },
  ]);
  assert.equal(converted.documents[0].mode, 'graph');
});

behavior('an empty local batch returns a validated independent copy for offline restore', () => {
  const original = fixture();
  const copy = applyOperations(original, []);
  const { home, ...restored } = copy;
  assert.deepEqual(restored, { ...original, pages: [] });
  assert.equal(home.version, 1);
  copy.documents[0].graph.nodes[0].label = '仅改变副本';
  assert.equal(original.documents[0].graph.nodes[0].label, '甲');
});

behavior('overlapping groups and coordinates outside the portable metadata range are rejected', () => {
  const original = fixture();
  original.documents[0].graph.groups.push({ id: 'g_2', label: '另一组', color: 'blue', nodeIds: ['n_b'] });
  assert.throws(() => validateProject(original), /分组|group/);
  assert.throws(() => applyOperations(fixture(), [{ kind: 'node:update', docId: 'doc_1', id: 'n_a', patch: { x: 100001 } }]));
});

behavior('an oversized batch is rejected locally before it can enter an endless WebSocket retry', () => {
  const replacement = { direction: 'LR', edges: [], groups: [], nodes: Array.from({ length: 2000 }, (_, index) => ({
    id: `n_${index}`, label: 'x'.repeat(1100), x: 0, y: 0, width: 180, height: 72, shape: 'rect', color: 'mint',
  })) };
  assert.throws(() => applyOperations(fixture(), [{ kind: 'graph:replace', docId: 'doc_1', graph: replacement }]), /2 MB/);
});

behavior('project media references retain query parameters and playback fragments through validation and edits', () => {
  const project = fixture();
  project.pages = [{ id: 'p_media', title: '媒体', createdAt: project.createdAt, updatedAt: project.updatedAt,
    blocks: [{ id: 'b_video', type: 'video', url: '/api/projects/P123456/assets/a_video' }] }];
  for (const suffix of ['#t=10,20', '?cache=3', '?cache=3#t=10,20']) {
    const url = `/api/projects/P123456/assets/a_video${suffix}`;
    project.pages[0].blocks[0].url = url;
    let validated;
    assert.doesNotThrow(() => { validated = validateProject(project); });
    assert.equal(validated.pages[0].blocks[0].url, url);
    const changed = applyOperations(validated, [{ kind: 'block:update', pageId: 'p_media', id: 'b_video', patch: { url } }]);
    assert.equal(changed.pages[0].blocks[0].url, url);
  }
});

behavior('media URL suffixes cannot hide malformed project paths or unsafe characters', () => {
  const project = fixture();
  project.pages = [{ id: 'p_media', title: '媒体', createdAt: project.createdAt, updatedAt: project.updatedAt,
    blocks: [{ id: 'b_video', type: 'video', url: '' }] }];
  for (const url of [
    '/api/projects/P123456/assets/a_video/extra#t=10',
    '/api/projects/P123456/assets/../secret?cache=3',
    '/api/projects/P123456/assets/a_video%2Fextra#t=10',
    '/api/projects/P123456/assets/?cache=3',
    '/api/projects/P123456/assets/a_video?unsafe=hello world',
    '/api/projects/P123456/assets/a_video#unsafe=\\escape',
    '/api/projects/P123456/assets/a_video?unsafe=\nvalue',
  ]) {
    project.pages[0].blocks[0].url = url;
    assert.throws(() => validateProject(project), `invalid media URL ${JSON.stringify(url)} must reject`);
  }
});

test('project history restores a saved resource without touching independent peer edits', () => {
  const history = createProjectEditHistory();
  const key = 'workspace:project';
  const add = [{kind:'resource:add',resource:{id:'plot_history',type:'plot',name:'函数初稿',plot:defaultPlot()}}];
  const original = applyOperations(fixture(), add);
  const edit = [{kind:'resource:update',resourceId:'plot_history',patch:{name:'函数新版'},expected:{name:'函数初稿'}}];
  const saved = applyOperations(original, edit);
  history.outcome({context:history.track(edit, original, saved, {}, key),status:'ack'});
  const peerEdit = applyOperations(saved,[{kind:'project:rename',name:'协作者的新工程名'}]);
  peerEdit.revision++;
  const undo = history.plan(peerEdit,false,key);
  assert.throws(()=>applyOperations({...peerEdit,revision:2},undo.ops),{code:'CONFLICT'});
  history.outcome({context:{historyTravelId:undo.id},status:'rejected'});
  assert.equal(history.canUndo(),true);

  const retry = history.plan(peerEdit,false,key);
  const restored = applyOperations(peerEdit,retry.ops);
  assert.equal(restored.name,'协作者的新工程名');
  assert.equal(restored.resources[0].name,'函数初稿');
  history.outcome({context:{historyTravelId:retry.id},status:'ack'});
  assert.equal(history.canRedo(),true);
  const redo=history.plan(restored,true,key);
  assert.equal(applyOperations(restored,redo.ops).resources[0].name,'函数新版');
});

test('project history keeps a collaborator’s newer edit to the same page and blocks a stale undo', () => {
  const history=createProjectEditHistory();
  const key='workspace:project';
  const original=applyOperations(fixture(),[{kind:'page:add',page:{id:'history_page',title:'第一页',createdAt:fixture().createdAt,updatedAt:fixture().updatedAt,blocks:[]}}]);
  const request=[{kind:'page:update',pageId:'history_page',patch:{title:'本机标题'}}];
  const edited=applyOperations(original,request);
  history.outcome({context:history.track(request,original,edited,{},key),status:'ack'});
  const peer=applyOperations(edited,[{kind:'page:update',pageId:'history_page',patch:{title:'其他成员的标题'}}]);
  assert.throws(()=>history.plan(peer,false,key),/保留最新版本/);
  assert.equal(peer.pages[0].title,'其他成员的标题');
});

test('redoing a page archive preserves a peer’s newly added subpage', () => {
  const history=createProjectEditHistory();
  const key='workspace:project';
  const seed=fixture();
  const makePage=(id,parentId=null)=>({id,parentId,title:id,createdAt:seed.createdAt,updatedAt:seed.updatedAt,blocks:[]});
  const original=applyOperations(seed,[{kind:'page:add',page:makePage('parent_page')}]);
  const archive=[{kind:'page:archive',pageId:'parent_page',archived:true}];
  const archived=applyOperations(original,archive);
  history.outcome({context:history.track(archive,original,archived,{},key),status:'ack'});
  const undo=history.plan(archived,false,key),restored=applyOperations(archived,undo.ops);
  history.outcome({context:{historyTravelId:undo.id},status:'ack'});
  const peer=applyOperations(restored,[{kind:'page:add',page:makePage('new_child','parent_page')}]);
  assert.throws(()=>history.plan(peer,true,key),{code:'CONFLICT'});
  assert.ok(peer.pages.every(page=>!page.archived));
});

test('group frame and its members move atomically and reject stale coordinates or membership',()=>{
 const start=applyOperations(fixture(),[]);
 const first=start.documents[0].graph;
 const from=first.nodes.map(({id,x,y})=>({id,x,y}));
 const frame={x:25,y:5,width:550,height:150};
 const move=[{kind:'group:update',docId:'doc_1',id:'g_1',patch:{frame},expected:{frame:null,nodeIds:['n_a','n_b']}},
  {kind:'nodes:move',docId:'doc_1',positions:from.map(item=>({...item,x:item.x+35,y:item.y+40})),expected:from}];
 const result=applyOperations(start,move).documents[0].graph;
 assert.deepEqual(result.groups[0].frame,frame);
 assert.deepEqual(result.nodes.map(({id,x,y})=>({id,x,y})),move[1].positions);
 const peer=applyOperations(start,[{kind:'node:update',docId:'doc_1',id:'n_a',patch:{x:111}}]);
 assert.throws(()=>applyOperations(peer,move),{code:'CONFLICT'});
 assert.equal(peer.documents[0].graph.groups[0].frame,undefined);
 const changedGroup=applyOperations(start,[{kind:'group:update',docId:'doc_1',id:'g_1',patch:{nodeIds:['n_b']}}]);
 assert.throws(()=>applyOperations(changedGroup,move),{code:'CONFLICT'});
});

test('importing a project remaps an alias to the imported target diagram',()=>{
 const seed=fixture();
 const target={...structuredClone(seed.documents[0]),id:'router_detail'};
 target.graph.nodes[0].nameRouter={kind:'anchor',name:'详情出口'};
 const source=structuredClone(seed);
 source.documents.push(target);
 source.documents[0].graph.nodes[0].nameRouter={kind:'alias',docId:target.id,nodeId:'n_a'};
 const {documents}=prepareProjectImport(source,seed);
 const [from,to]=documents;
 assert.notEqual(to.id,target.id);
 assert.deepEqual(from.graph.nodes[0].nameRouter,{kind:'alias',docId:to.id,nodeId:'n_a'});
 assert.equal(to.graph.nodes[0].nameRouter.name,'详情出口');
});

behavior('document and group renames guard only the current label and reject stale writes',()=>{
 const current=fixture();
 const ops=[{kind:'doc:update',docId:'doc_1',patch:{name:'流程二'},expected:{name:'流程'}},
  {kind:'group:update',docId:'doc_1',id:'g_1',patch:{label:'二组'},expected:{label:'一组'}}];
 const concurrent=applyOperations(current,[{kind:'group:update',docId:'doc_1',id:'g_1',patch:{color:'blue'}}]);
 const after=applyOperations(concurrent,ops);
 assert.equal(after.documents[0].graph.groups[0].color,'blue');
 for(const op of ops)assert.throws(()=>applyOperations(after,[op]),{code:'CONFLICT'});
 assert.equal(current.documents[0].name,'流程');
});
