import test from 'node:test';
import assert from 'node:assert/strict';

const index = await import('../public/core/resource-index.js').catch(error => {
  if (error.code === 'ERR_MODULE_NOT_FOUND') return {};
  throw error;
});
const view = await import('../public/resource-library.js').catch(error => {
  if (error.code === 'ERR_MODULE_NOT_FOUND') return {};
  throw error;
});

function fixture() {
  return {
    id: 'project_a', name: '设计资料', updatedAt: '2026-11-05T01:00:00Z',
    documents: [
      { id: 'shared', name: '审批流程', mode: 'graph', source: 'flowchart LR\nA-->B', graph: {
        nodes: [{ id: 'a', label: '采购申请', x: 0, y: 0, width: 120, height: 60 }, { id: 'b', label: '预算复核', x: 200, y: 0, width: 120, height: 60 }],
        edges: [{ id: 'ab', source: 'a', target: 'b', label: '提交财务' }], groups: [{ id: 'g', label: '采购组', nodeIds: ['a'] }],
      } },
      { id: 'standalone', name: '时序参考', mode: 'text', source: 'sequenceDiagram\n甲->>乙: 核对库存', updatedAt: '2026-11-03T12:00:00Z' },
    ],
    pages: [
      { id: 'budget', title: '预算方案', parentId: null, archived: false, updatedAt: '2026-11-04T01:00:00Z', blocks: [
        { id: 'sheet', type: 'spreadsheet', caption: '年度费用', workbook: { activeSheet: 'costs', sheets: [
          { id: 'costs', name: '采购预算', rowCount: 60, columnCount: 20, cells: { A1: { value: '办公用品' }, B1: { value: 320 }, C1: { value: null, formula: '=SUM(B1:B9)' }, A2: { value: false } } },
        ] } },
        { id: 'flow_1', type: 'diagram', docId: 'shared', caption: '财务复核入口' },
        { id: 'inline', type: 'diagram', docId: 'removed', caption: '本页说明图', content: 'flowchart LR\n起点-->验收' },
      ] },
      { id: 'motion', title: '运动分析', parentId: 'budget', archived: false, updatedAt: '2026-11-05T00:00:00Z', blocks: [
        { id: 'flow_2', type: 'diagram', docId: 'shared', caption: '运动页引用' },
        { id: 'curve', type: 'plot', caption: '振幅研究', plot: { title: '阻尼曲线', mode: '2d', expressions: [
          { label: '阻尼振动', expression: 'exp(-t) * cos(a*t)', xExpression: '2*cos(t)', zExpression: 'sin(t)', color: '#26785b' },
        ], parameters: [{ name: 'a', value: 2 }] } },
        { id: 'simulation', type: 'webgl', caption: '轨道模拟', content: 'const orbitRadius = 12;\nfunction frame() {}' },
      ] },
      { id: 'trash', title: '旧版归档', archived: true, updatedAt: '2026-11-05T01:00:00Z', blocks: [
        { id: 'archived', type: 'webgl', content: 'hidden_archive_token' },
        { id: 'oldref', type: 'diagram', docId: 'shared', caption: '已删除引用' },
      ] },
    ],
    home: { title: '项目首页', modules: [
      { id: 'home_plot', type: 'content', title: '首页曲面', block: { id: 'home_surface', type: 'plot', plot: { title: '双曲面', mode: '3d', expressions: [{ expression: 'x^2-y^2' }] } } },
      { id: 'home_flow', type: 'content', title: '首页流程入口', block: { id: 'home_graph', type: 'diagram', docId: 'shared', caption: '首页审批' } },
      { id: 'home_code', type: 'content', title: '首页光照', block: { id: 'home_shader', type: 'webgl', content: 'const lightDirection = [1, 0, 0];' } },
      { id: 'home_links', type: 'graphs', title: '图表入口' },
    ] },
  };
}

function collect(project = fixture()) {
  assert.equal(typeof index.collectProjectResources, 'function');
  return index.collectProjectResources(project);
}

test('rich text in a smart table is searchable and appears as plain preview text', () => {
  const project = { id: 'project_a', resources: [{ id: 'notes', name: '记录', type: 'smartTable', smartTable: {
    tables: [{ id: 't', title: '测试', fields: [{ id: 'body', title: '内容', type: 'richText' }], records: [{ values: {
      body: { format: 'wenshu-rich-text', nodes: [{ tag: 'strong', children: ['季度会议纪要'] }] },
    } }] }],
  } }] };
  const records = collect(project);
  assert.deepEqual(records[0].preview.rows, [['季度会议纪要']]);
  assert.equal(index.filterResources(records, { query: '季度会议' })[0]?.resourceId, 'notes');
});

test('resource index collects every supported source while shared documents appear once', () => {
  const records = collect();
  assert.equal(records.length, 8);
  assert.equal(records.filter(record => record.docId === 'shared').length, 1);
  const graph = records.find(record => record.docId === 'shared');
  assert.equal(graph.kind, 'graph');
  assert.equal(graph.id, 'doc:shared');
  assert.deepEqual(graph.locations.map(location => [location.pageId, location.blockId, location.homeModuleId]), [
    ['budget', 'flow_1', ''], ['motion', 'flow_2', ''], ['', 'home_graph', 'home_flow'],
  ]);
  assert.equal(graph.updatedAt, '2026-11-05T00:00:00Z');
  assert.equal(records.find(record => record.docId === 'standalone').pageId, '');
  assert.equal(records.find(record => record.blockId === 'inline').docId, '', 'missing document references remain independently openable inline diagrams');
  assert.equal(records.some(record => record.pageId === 'trash'), false);
  for (const record of records) {
    for (const key of ['id', 'kind', 'title', 'projectId', 'pageId', 'blockId', 'docId', 'homeModuleId']) assert.equal(typeof record[key], 'string', key);
    assert.equal(record.projectId, 'project_a');
  }
});

test('homepage content has its own stable location and indexing never changes saved data', () => {
  const project = fixture(), before = structuredClone(project), first = collect(project);
  const home = first.find(record => record.homeModuleId === 'home_plot');
  assert.equal(home.pageId, '');
  assert.equal(home.blockId, 'home_surface');
  assert.equal(home.title, '双曲面');
  assert.match(home.location, /项目首页/);
  assert.deepEqual(project, before);
  project.pages.reverse(); project.pages[2].blocks.reverse(); project.home.modules.reverse();
  assert.deepEqual(collect(project).map(record => record.id).sort(), first.map(record => record.id).sort());
  first.find(record => record.docId === 'shared').preview.nodes[0].label = '只改索引';
  assert.equal(project.documents[0].graph.nodes[0].label, '采购申请');
});

test('resource search finds names, all source locations, cell values and formulas, expressions, labels and code', () => {
  const records = collect();
  assert.equal(typeof index.filterResources, 'function');
  for (const [query, expectedId] of [
    ['年度费用', 'page:budget:sheet'], ['SUM(B1:B9)', 'page:budget:sheet'], ['false', 'page:budget:sheet'],
    ['预算复核', 'doc:shared'], ['运动页引用', 'doc:shared'], ['首页审批', 'doc:shared'], ['核对库存', 'doc:standalone'],
    ['EXP(-T)', 'page:motion:curve'], ['2*cos(t)', 'page:motion:curve'], ['orbitRadius', 'page:motion:simulation'],
    ['lightDirection', 'home:home_code:home_shader'], ['预算方案 运动分析 轨道', 'page:motion:simulation'],
  ]) assert.ok(index.filterResources(records, { query }).some(record => record.id === expectedId), query);
  assert.equal(index.filterResources(records, { query: 'hidden_archive_token' }).length, 0);
  assert.equal(index.filterResources(records, { query: '轨道 阻尼' }).length, 0, 'all query terms must match the same resource');
});

test('resource categories and deterministic sorting work without rearranging the source list', () => {
  const records = collect(), ids = records.map(record => record.id);
  assert.deepEqual(index.filterResources(records, { category: 'table' }).map(record => record.id), ['page:budget:sheet']);
  assert.equal(index.filterResources(records, { category: 'plot' }).length, 2);
  const input = [
    { id: 'c', kind: 'plot', title: 'Beta', updatedAt: '', searchText: 'beta' },
    { id: 'a', kind: 'graph', title: 'Alpha 10', updatedAt: '2026-11-01T00:00:00Z', searchText: 'alpha 10' },
    { id: 'b', kind: 'spreadsheet', title: 'Alpha 2', updatedAt: '2026-11-03T00:00:00Z', searchText: 'alpha 2' },
  ];
  assert.deepEqual(index.filterResources(input, { sort: 'name' }).map(record => record.id), ['b', 'a', 'c']);
  assert.deepEqual(index.filterResources(input, { sort: 'recent' }).map(record => record.id), ['b', 'a', 'c']);
  assert.deepEqual(index.filterResources(input, { sort: 'type' }).map(record => record.kind), ['spreadsheet', 'graph', 'plot']);
  assert.deepEqual(records.map(record => record.id), ids);
});

test('previews stay bounded while search still covers late spreadsheet cells and large source tails', () => {
  const project = fixture(), sheet = project.pages[0].blocks[0].workbook.sheets[0];
  for (let row = 1; row <= 5000; row++) sheet.cells[`D${row}`] = { value: row === 5000 ? 'late_cell_token' : `数值 ${row}` };
  project.pages[1].blocks[2].content = 'const x = 1;\n'.repeat(12000) + 'last_source_token';
  const records = collect(project);
  assert.ok(JSON.stringify(records.find(record => record.kind === 'spreadsheet').preview).length < 5000);
  assert.ok(JSON.stringify(records.find(record => record.blockId === 'simulation').preview).length < 5000);
  assert.equal(index.filterResources(records, { query: 'late_cell_token' })[0].id, 'page:budget:sheet');
  assert.equal(index.filterResources(records, { query: 'last_source_token' })[0].id, 'page:motion:simulation');
});

test('partial snapshots and cyclic page ancestry are handled without inventing resources or dates', () => {
  assert.deepEqual(collect(null), []);
  assert.deepEqual(collect({}), []);
  const project = fixture(); project.pages[0].parentId = 'motion'; delete project.pages[0].updatedAt;
  assert.equal(collect(project).find(record => record.blockId === 'sheet').updatedAt, '');
  assert.equal(collect(project).length, 8);
});

function render(records, options = {}) {
  assert.equal(typeof view.renderResourceLibrary, 'function');
  return view.renderResourceLibrary(records, options);
}

test('visual boards have one searchable record with all live typed pages and a bounded, detached preview', () => {
  const elements = [
    {id: 'f', kind: 'frame', x: -20, y: -30, w: 600, h: 420, title: '待确认'},
    {id: 'n', kind: 'note', x: 10, y: 60, w: 200, h: 140, text: '报价', color: '#c8f1db'},
    {id: 's', kind: 'stroke', width: 3, color: '#336699', points: Array.from({length: 2048}, (_, i) => [i, i / 2])},
    {id: 'e', kind: 'edge', from: 'f', to: 'n'},
    ...Array.from({length: 200}, (_, i) => ({id: `n${i}`, kind: 'note', x: i, y: 40, w: 220, h: 160, text: i === 199 ? '尾项' : '便签'})),
  ];
  const project = {id: 'p', resources: [{id: 'b', type: 'visualBoard', name: '归档编号', board: {version: 1, elements}}], pages: [
    {id: 'archived', title: '过期资料', kind: 'board', resourceId: 'b', archived: true},
    {id: 'root', title: '研讨会'},
    {id: 'primary', title: '方案', kind: 'board', resourceId: 'b', parentId: 'root', tags: ['立项']},
    {id: 'secondary', title: '会议室', kind: 'board', resourceId: 'b', summary: '讨论结果'},
  ]};
  const before = structuredClone(project);
  const records = collect(project);
  assert.equal(records.length, 1);
  const [record] = records;
  assert.deepEqual(index.collectProjectResources(project, {targetId: 'resource:b'}), records);
  assert.equal(record.kind, 'visualBoard');
  assert.equal(record.title, '方案');
  assert.equal(record.pageId, 'primary');
  assert.equal(record.location, '研讨会 / 方案');
  assert.deepEqual(record.locations.map(item => [item.pageId, item.pageKind]), [['primary', 'board'], ['secondary', 'board']]);
  assert.equal(index.filterResources(records, {category: 'visualBoard', query: '归档编号 会议室 立项 讨论结果 待确认 报价 尾项'}).length, 1);
  assert.equal(index.filterResources(records, {query: '过期资料'}).length, 0);
  assert.match(record.summary, /201 张便签.*1 个分组.*1 条连线.*1 条笔画/);
  assert.equal(record.preview.type, 'visualBoard');
  assert.ok(record.preview.elements.length < 100);
  const stroke = record.preview.elements.find(item => item.kind === 'stroke');
  assert.ok(stroke.points.length < 100);
  assert.deepEqual(stroke.points.at(-1), [2047, 1023.5]);
  stroke.points[0][0] = 999;
  assert.deepEqual(project, before);
  const html = render(records, {canInsert: true, canDrag: true});
  assert.match(html, /data-kind="visualBoard" draggable="false"/);
  assert.match(html, /data-resource-board="resource:b"/);
  assert.match(html, /另 1 处引用/);
  assert.doesNotMatch(html, /尚未填写代码|data-resource-insert=/);
});

test('empty standalone visual boards display their original title without invented references or code', () => {
  const records = collect({resources: [{id: 'b', name: '计划', type: 'visualBoard', board: {version: 1, elements: []}}]});
  assert.equal(records[0].title, '计划');
  assert.deepEqual(records[0].locations, []);
  assert.equal(records[0].summary, '暂无元素');
  assert.doesNotMatch(render(records), /尚未填写代码|data-resource-board=/);
});

test('library rendering exposes accessible search, classification, view and sort controls', () => {
  const html = render(collect(), { projectName: '设计资料' });
  assert.match(html, /type="search"/);
  assert.match(html, /aria-label="搜索资料"/);
  for (const category of ['all', 'spreadsheet', 'graph', 'plot', 'webgl']) assert.ok(html.includes(`data-resource-category="${category}"`));
  for (const layout of ['list', 'grid', 'grouped']) assert.ok(html.includes(`data-resource-view="${layout}"`));
  assert.match(html, /data-resource-sort/);
  assert.match(html, /<span>渲染预览<\/span>/);
  assert.match(html, /role="status"/);
  assert.match(html, /预算方案/);
  assert.doesNotMatch(html, /data-resource-insert=/);
  assert.match(render(collect(), { canInsert: true }), /data-resource-insert=/);
});

test('library previews escape authored text and never mount executable documents', () => {
  const project = fixture();
  project.pages[1].blocks[2].caption = '<img src=x onerror=alert(1)>';
  project.pages[1].blocks[2].content = '<script>throw new Error("executed")</script>\n<iframe src="bad">';
  project.documents[0].name = '" onclick="alert(2)';
  const html = render(collect(project), { state: { view: 'grid' } });
  assert.match(html, /&lt;img/);
  assert.match(html, /&lt;script/);
  assert.doesNotMatch(html, /<script\b|<iframe\b|<img\b| onclick="alert|webgl-runtime|<canvas\b/);
});

test('large libraries render a bounded page and subsequent pages keep the correct records', () => {
  const base = collect()[0];
  const records = Array.from({ length: 137 }, (_, index) => ({ ...base, id: `item_${index}`, title: `Resource ${String(index).padStart(3, '0')}` }));
  const first = render(records, { state: { sort: 'name' }, pageSize: 20 });
  assert.equal((first.match(/data-resource-item=/g) || []).length, 20);
  assert.ok(first.includes('Resource 000'));
  assert.ok(!first.includes('Resource 020'));
  assert.match(first, /data-resource-page="next"/);
  const last = render(records, { state: { sort: 'name', page: 7 }, pageSize: 20 });
  assert.equal((last.match(/data-resource-item=/g) || []).length, 17);
  assert.ok(last.includes('Resource 136'));
  assert.ok(!last.includes('Resource 119'));
});

test('empty and filtered library states reflect actual content and preserve the query', () => {
  assert.match(render([]), /暂无资料/);
  const filtered = render(collect(), { state: { query: '不存在的词', category: 'webgl', view: 'grouped' } });
  assert.match(filtered, /未找到匹配资料/);
  assert.match(filtered, /value="不存在的词"/);
  assert.match(filtered, /data-resource-action="clear"/);
  const grouped = render(collect(), { state: { view: 'grouped' } });
  assert.equal((grouped.match(/data-resource-group=/g) || []).length, 4);
});
