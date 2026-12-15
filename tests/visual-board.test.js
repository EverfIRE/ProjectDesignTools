import test from 'node:test';
import assert from 'node:assert/strict';
import {applyOperations, validateProject} from '../public/core/operations.js';
import {createPage} from '../public/core/wiki.js';
import {compactProject, createResource, resourcePayload} from '../public/core/resources.js';
import {createTypedPageOperations, resolveTypedPage} from '../public/core/typed-pages.js';
import {boardAssetIds, rewriteBoardAssetIds, createVisualBoard, normalizeVisualBoard, VISUAL_BOARD_LIMITS, VISUAL_BOARD_SCHEMA} from '../public/core/visual-board.js';
import {projectMediaIds} from '../public/core/embedded-media.js';
import {collectProjectResources, filterResources} from '../public/core/resource-index.js';
import {prepareProjectImport} from '../public/core/wiki-import.js';
import {checkBoardImport, exportStandaloneResource, parseStandaloneResourceFile} from '../public/core/resource-import.js';

const DATE = '2026-11-03T00:00:00.000Z';
const base = () => validateProject({id: 'PROJECT', name: '项目', revision: 1, createdAt: DATE, updatedAt: DATE,
  documents: [{id: 'd_old', name: '已有图', mode: 'graph', source: '', graph: {direction: 'LR', nodes: [], edges: [], groups: []}}], pages: []});
const frame = (id, patch = {}) => ({id, kind: 'frame', x: 0, y: 0, w: 400, h: 300, title: '框架', ...patch});
const note = (id, patch = {}) => ({id, kind: 'note', x: 10, y: 20, w: 200, h: 120, text: '便签', ...patch});
const stroke = (id, patch = {}) => ({id, kind: 'stroke', points: [[0, 0, 0.5], [100, 50]], color: '#3366cc', width: 2, ...patch});
const edge = (id, from, to) => ({id, kind: 'edge', from, to});
const asset = n => 'a_' + n.toString(16).padStart(32, '0');
const media = (id, patch = {}) => ({id, kind: 'media', x: -40, y: 20, w: 180, h: 120, assetId: asset(1), mime: 'image/gif', name: '动图.gif', ...patch});

test('board media uses project assets and requires a valid pair of sheet ID and tile index', () => {
  const schema = VISUAL_BOARD_SCHEMA.properties.elements.items.oneOf.find(type => type.properties.kind.const === 'media');
  const formats = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp', 'video/mp4', 'video/webm', 'video/ogg'];
  assert.deepEqual(schema.properties.mime.enum, formats);
  assert.deepEqual(schema.dependentRequired, {previewId: ['previewIndex'], previewIndex: ['previewId']});
  const elements = [frame('f'), ...formats.map((mime, i) => media(`m${i}`, {mime, parentId: 'f', previewId: asset(2), previewIndex: i * 9})),
    media('original'), edge('e', 'm0', 'original')];
  assert.deepEqual(createVisualBoard({elements}).elements, elements);
  for (const patch of [{assetId:'https://example.org/image.png'}, {assetId:'a_abc'}, {mime:'image/svg+xml'}, {mime:'audio/ogg'},
    {name:''}, {name:' '.repeat(12)}, {name:'x'.repeat(256)}, {name:17}, {previewId:asset(2)}, {previewIndex:1},
    {previewId:'invalid', previewIndex:1}, ...[-1, 64, 1.5, '1'].map(previewIndex => ({previewIndex, previewId:asset(2)}))]) {
    assert.throws(() => createVisualBoard({elements: [media('m', patch)]}), /board\.elements\[0\]\.(assetId|mime|name|previewId|previewIndex)/);
  }
  const [clean] = createVisualBoard({elements: [media('m', {url:'discard', dataURL:'discard'})]}).elements;
  assert.deepEqual(clean, media('m'));
});

test('shared preview sheets and originals are retained once and only asset fields are remapped', () => {
  const board = createVisualBoard({elements: [media('a', {previewId:asset(2), previewIndex:0}),
    media('b', {assetId:asset(3), previewId:asset(2), previewIndex:1}), media('c'), note('n', {text:asset(1)})]});
  const project = {resources: [createResource('visualBoard', {id:'r', board})]};
  assert.deepEqual([...boardAssetIds(project)], [asset(1), asset(2), asset(3)]);
  assert.deepEqual(projectMediaIds(project), new Set([asset(1), asset(2), asset(3)]));
  rewriteBoardAssetIds(project, new Map([[asset(1), asset(4)], [asset(2), asset(5)]]));
  const [a, b, c, n] = project.resources[0].board.elements;
  assert.deepEqual([a.assetId, b.assetId, c.assetId], [asset(4), asset(3), asset(4)]);
  assert.deepEqual([a.previewId, b.previewId, a.previewIndex, b.previewIndex], [asset(5), asset(5), 0, 1]);
  assert.equal(n.text, asset(1));
});

test('local standalone board JSON requires matching originals and WebP thumbnails', async () => {
  const entry = media('m', {previewId:asset(2), previewIndex:0});
  const resource = createResource('visualBoard', {board:createVisualBoard({elements:[entry]})});
  const records = [{id:entry.assetId, mime:entry.mime}, {id:entry.previewId, mime:'image/webp'}];
  const repository = {async listAssetMetadata(id) { assert.equal(id, 'local'); return records; }};
  await checkBoardImport(createResource('visualBoard'), null, 'local');
  await checkBoardImport(resource, repository, 'local');
  records[1].mime = 'image/jpeg';
  await assert.rejects(checkBoardImport(resource, repository, 'local'), /缩略图.*WebP.*ZIP/);
  records.pop();
  await assert.rejects(checkBoardImport(resource, repository, 'local'), /缺少.*缩略图.*ZIP/);
  records[0].mime = 'video/mp4';
  await assert.rejects(checkBoardImport(resource, repository, 'local'), /格式不一致.*ZIP/);
  records.pop();
  await assert.rejects(checkBoardImport(resource, repository, 'local'), /缺少白板媒体原件.*ZIP/);
});

test('media board project JSON remaps the page resource and indexes every filename with a bounded preview', () => {
  const elements = Array.from({length: 300}, (_, i) => media(`m${i}`, {assetId:asset(i), previewId:asset(400 + Math.floor(i/64)), previewIndex:i%64}));
  elements.push(media('last', {name:'分镜结尾.webm', mime:'video/webm', assetId:asset(301)}));
  const source = applyOperations(base(), createTypedPageOperations('board', '参考库', {board: createVisualBoard({elements})}, base()).operations);
  const imported = prepareProjectImport(source, base());
  assert.match(imported.warnings.join(' '), /白板媒体.*ZIP/);
  const project = applyOperations(base(), imported.ops);
  assert.notEqual(project.pages[0].resourceId, source.pages[0].resourceId);
  assert.equal(project.pages[0].resourceId, project.resources[0].id);
  assert.deepEqual(project.resources[0].board.elements, elements);
  const warnings = [];
  const copy = parseStandaloneResourceFile('参考库.json', exportStandaloneResource(project.resources[0]), {onWarning: warning => warnings.push(warning)});
  assert.deepEqual(copy.board.elements, elements);
  assert.match(warnings.join(' '), /媒体引用.*ZIP/);
  const [match] = filterResources(collectProjectResources(project), {query:'参考库 分镜结尾'});
  assert.equal(match.summary, '300 张图片 · 1 个视频');
  assert.equal(match.preview.elements.length, 24);
  assert.deepEqual(match.preview.elements[0], elements[0]);
});

test('normalizeVisualBoard accepts legal elements and strips unknown fields', () => {
  const board = normalizeVisualBoard({version: 1, elements: [
    frame('f1', {parentId: 'f0'}), frame('f0'), note('n1', {parentId: 'f1', extra: '剔除'}),
    stroke('s1', {parentId: 'f1'}), edge('e1', 'n1', 's1'),
  ]});
  assert.equal(board.version, 1);
  assert.equal(board.elements.length, 5);
  assert.deepEqual(board.elements[2], {id: 'n1', kind: 'note', x: 10, y: 20, w: 200, h: 120, text: '便签', parentId: 'f1'});
  assert.equal(board.elements[2].extra, undefined);
  assert.equal(board.elements[3].points[0][2], 0.5);
  // 平面点数组允许只有 [x, y]。
  assert.equal(board.elements[3].points[1].length, 2);
});

test('note color is optional, validates six-digit hex and is excluded from frames', () => {
  const schemas = VISUAL_BOARD_SCHEMA.properties.elements.items.oneOf;
  const schema = schemas.find(item => item.properties.kind.const === 'note');
  assert.equal(schema.required.includes('color'), false);
  const color = '#c6EFdd';
  const board = createVisualBoard({elements: [frame('f', {color}), note('old'), note('new', {color, parentId: 'f'})]});
  assert.deepEqual(board.elements, [frame('f'), note('old'), note('new', {color, parentId: 'f'})]);
  assert.match(color, new RegExp(schema.properties.color.pattern));
  for (const invalid of ['blue', '#fff', 'FFFFFF', '#aabbeecc', '#GGFFAA', null, 123456]) {
    assert.throws(() => createVisualBoard({elements: [note('n', {color: invalid})]}), /elements\[0\]\.color: .*#RRGGBB/);
  }
});

test('resource:update persists and clears note color without rewriting other notes', () => {
  const original = base();
  const board = createVisualBoard({elements: [note('n'), note('old', {text: '原有文字'})]});
  const {operations} = createTypedPageOperations('board', '白板', {board}, original);
  const initial = applyOperations(original, operations);
  const resourceId = initial.resources[0].id;
  const update = (project, expected, value) => applyOperations(project, [{
    kind: 'resource:update', resourceId, expected: {board: expected}, patch: {board: value},
  }]);
  const colored = structuredClone(board);
  colored.elements[0].color = '#B7D9FC';
  const saved = update(initial, board, colored);
  const reopened = validateProject(JSON.parse(JSON.stringify(compactProject(saved))));
  assert.deepEqual(reopened.resources[0].board, colored);
  assert.deepEqual(initial.resources[0].board, board);
  assert.deepEqual(update(reopened, colored, board).resources[0].board, board);
});

test('normalizeVisualBoard rejects malformed boards with Chinese field paths', () => {
  assert.throws(() => normalizeVisualBoard({version: 2, elements: []}), /版本/);
  assert.throws(() => normalizeVisualBoard({version: 1}), /元素必须是数组/);
  assert.throws(() => normalizeVisualBoard({version: 1, elements: [{id: 'x', kind: 'unknown'}]}), /元素类型不受支持/);
  assert.throws(() => normalizeVisualBoard({version: 1, elements: [note('n', {text: 'a'.repeat(4001)})]}), /便签文本.*4000/);
  assert.throws(() => normalizeVisualBoard({version: 1, elements: [note('n', {w: 39})]}), /40 到 10000/);
  assert.throws(() => normalizeVisualBoard({version: 1, elements: [note('n', {x: 1e9})]}), /有限数字|之间/);
  assert.throws(() => normalizeVisualBoard({version: 1, elements: [stroke('s', {points: []})]}), /至少一个点/);
  const many = Array.from({length: 2049}, (_, i) => [i, i]);
  assert.throws(() => normalizeVisualBoard({version: 1, elements: [stroke('s', {points: many})]}), /2048/);
  assert.throws(() => normalizeVisualBoard({version: 1, elements: [stroke('s', {color: 'blue'})]}), /#RRGGBB/);
  assert.throws(() => normalizeVisualBoard({version: 1, elements: [note('n'), note('n')]}), /ID 不能重复/);
  assert.throws(() => normalizeVisualBoard({version: 1, elements: [note('n', {parentId: 'f1'})]}), /上级框架.*不存在/);
  assert.throws(() => normalizeVisualBoard({version: 1, elements: [note('n', {parentId: 'n'})]}), /上级框架.*不存在|不是框架/);
  assert.throws(() => normalizeVisualBoard({version: 1, elements: [edge('e', 'n1', 'n2')]}), /不存在/);
});

test('parentId cycles are rejected', () => {
  assert.throws(() => normalizeVisualBoard({version: 1, elements: [
    frame('f1', {parentId: 'f2'}), frame('f2', {parentId: 'f1'}),
  ]}), /循环/);
});

test('createVisualBoard returns an empty normalized board', () => {
  const board = createVisualBoard();
  assert.deepEqual(board, {version: 1, elements: []});
  assert.throws(() => createVisualBoard({elements: [note('n', {text: 'x'.repeat(4001)})]}), /便签文本/);
});

test('visualBoard resources normalize, roundtrip and expose the board payload', () => {
  const resource = createResource('visualBoard', {id: 'board_r'});
  assert.equal(resource.type, 'visualBoard');
  assert.deepEqual(resource.board, {version: 1, elements: []});
  assert.equal(resource.name, '新建视觉白板');
  const payload = resourcePayload(resource);
  assert.deepEqual(Object.keys(payload), ['board']);
  const rich = createResource('visualBoard', {id: 'board_r2', name: '白板二', board: {version: 1, elements: [frame('f1'), note('n1', {parentId: 'f1'})]}});
  assert.equal(rich.board.elements.length, 2);
  assert.equal(resourcePayload(rich).board.elements[1].parentId, 'f1');
  assert.throws(() => createResource('visualBoard', {board: {version: 1, elements: [edge('e', 'a', 'b')]}}), /引用了不存在的元素/);
  const roundtrip = normalizeVisualBoard(JSON.parse(JSON.stringify(rich.board)));
  assert.deepEqual(roundtrip, rich.board);
});

test('board typed pages create [resource:add, page:add] and validate with compact and hydrate paths', () => {
  const original = base();
  const {page, operations} = createTypedPageOperations('board', '白板页', {id: 'typed', order: 2, createdAt: DATE, updatedAt: DATE}, original);
  assert.equal(operations.length, 2);
  assert.deepEqual(operations.map(item => item.kind), ['resource:add', 'page:add']);
  const saved = applyOperations(original, operations, {actor: '编辑者'});
  const typed = saved.pages[0];
  assert.equal(typed.kind, 'board');
  assert.equal(typed.id, page.id);
  assert.deepEqual(typed.blocks, []);
  assert.equal(typed.resourceId, saved.resources[0].id);
  assert.equal(saved.resources[0].type, 'visualBoard');
  assert.equal(saved.resources[0].name, '白板页');
  const source = resolveTypedPage(saved, typed);
  assert.equal(source.kind, 'board');
  assert.equal(source.resource.id, typed.resourceId);
  // board 页面无 blocks，compact 保留引用、hydrate 后 validateProject 仍通过。
  const compacted = compactProject(saved);
  assert.deepEqual(validateProject(compacted), saved);
  const hydrated = validateProject(compacted);
  assert.deepEqual(hydrated.pages[0].blocks, []);
  assert.equal(original.pages.length, 0);
  assert.equal(original.resources, undefined);
  // 类型不符：白板页面的 resourceId 必须指向 visualBoard 资料。
  const mismatch = base();
  mismatch.resources = [createResource('spreadsheet', {id: 'sheet'})];
  assert.throws(() => validateProject({...mismatch, pages: [createPage('错误', {id: 'p', kind: 'board', resourceId: 'sheet', createdAt: DATE, updatedAt: DATE})]}), /白板页面与资料类型不一致/);
  // 透传 options.board。
  const withBoard = createTypedPageOperations('board', '带画布', {board: {version: 1, elements: [frame('f1')]}}, base());
  assert.equal(withBoard.operations[0].resource.board.elements.length, 1);
  assert.throws(() => createTypedPageOperations('board', '坏画布', {board: {version: 1, elements: [note('n', {w: 10})]}}, base()), /40 到 10000/);
});

test('board typed pages with custom resources reuse an existing visualBoard resource', () => {
  const project = base();
  project.resources = [createResource('visualBoard', {id: 'vb'})];
  const reused = createTypedPageOperations('board', '复用页', {resourceId: 'vb'}, project);
  assert.equal(reused.operations.length, 1);
  assert.equal(reused.page.resourceId, 'vb');
  assert.throws(() => createTypedPageOperations('board', '错误', {resourceId: 'absent'}, project), /不存在/);
});

test('VISUAL_BOARD_LIMITS are frozen and enforced', () => {
  assert.equal(VISUAL_BOARD_LIMITS.elements, 20000);
  assert.equal(VISUAL_BOARD_LIMITS.strokePoints, 2048);
  assert.equal(VISUAL_BOARD_LIMITS.noteText, 4000);
  assert.equal(Object.isFrozen(VISUAL_BOARD_LIMITS), true);
  const elements = Array.from({length: 20001}, (_, index) => note(`n${index}`));
  assert.throws(() => normalizeVisualBoard({version: 1, elements}), /画布元素最多 20000/);
  assert.equal(normalizeVisualBoard({version: 1, elements: elements.slice(0, 20000)}).elements.length, 20000);
});

test('video links use approved player URLs, remain searchable and add no project attachments', async () => {
  const {parseBoardVideo} = await import('../public/core/board-video.js');
  const url = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&extra=0';
  assert.equal(parseBoardVideo(url).src,'https://player.bilibili.com/player.html?bvid=BV1xx411c7mD&autoplay=1&page=2');
  assert.equal(parseBoardVideo('https://player.bilibili.com/player.html?aid=42').src,
    'https://player.bilibili.com/player.html?aid=42&autoplay=1');
  assert.equal(parseBoardVideo('https://www.youtube.com/watch?v=12345678901&origin=untrusted').src,
    'https://www.youtube-nocookie.com/embed/12345678901?autoplay=1');
  assert.equal(parseBoardVideo('https://vimeo.com/12345').src,'https://player.vimeo.com/video/12345?autoplay=1');
  const direct = 'http://192.168.1.15:8088/video.MP4?key=ab%2Fcd#t=15';
  assert.equal(parseBoardVideo(direct).src,direct);
  const element = {id:'v',kind:'videoLink',x:0,y:20,w:400,h:225,url};
  for (const bad of ['javascript:alert(1)','file:///abc.mp4','https://user:pwd@example.org/abc.mp4',
      'https://youtu.be.evil.test/abcdefghijk','https://www.bilibili.com/video/BV1xx411c7mD/x',
      'https://www.youtube.com/watch?v=a%2F%2Fb','https://a.test/x.mp4\n','https://a.test/'+ 'b'.repeat(4096)+'.mp4']) {
    assert.throws(()=>createVisualBoard({elements:[{...element,url:bad}]}), /视频链接/);
  }
  const board = createVisualBoard({elements:[element]});
  const project = applyOperations(base(),createTypedPageOperations('board','视频案例',{board},base()).operations);
  const [match] = filterResources(collectProjectResources(project),{query:'bilibili'});
  assert.equal(match.summary,'1 个视频');
  assert.deepEqual(match.preview.elements,[element]);
  assert.deepEqual([...boardAssetIds(project)],[]);
  assert.deepEqual(parseStandaloneResourceFile('视频案例.json',exportStandaloneResource(project.resources[0])).board,board);
});
