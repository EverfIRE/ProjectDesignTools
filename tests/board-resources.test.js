import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {collectProjectResources} from '../public/core/resource-index.js';
import {createResource} from '../public/core/resources.js';
import {createTypedPageOperations} from '../public/core/typed-pages.js';
import {listChildren} from '../public/core/wiki.js';
import {resolveResource, resourceURL, prepareResourceEmbedding} from '../public/resource-actions.js';
import {readInitialAction, initialActionReadiness} from '../public/resource-intent.js';
import {exportStandaloneResource, parseStandaloneResourceFile} from '../public/resource-import.js';
import {renderWikiTopbar} from '../public/wiki-frame.js';

function fixture() {
  const resource = createResource('visualBoard', {id: 'vb', name: '原白板', board: {version: 1,
    elements: [{id: 'n', kind: 'note', x: 0, y: 10, w: 160, h: 120, text: '会议纪要'}]}});
  const project = {id: 'project', pages: [], resources: [resource]};
  const addPage = id => {
    const {page, operations} = createTypedPageOperations('board', '会议白板', {
      id, resourceId: resource.id, icon: '⬡', summary: '保留摘要', tags: ['会议'],
    }, project);
    assert.deepEqual(operations.map(op => op.kind), ['page:add']);
    project.pages.push(page);
    return page;
  };
  return {resource, project, addPage, record: () => collectProjectResources(project)[0]};
}

test('export and import preserve the board as a new resource, never a silent blank board', () => {
  const {resource} = fixture();
  resource.board.elements[0].color = '#aabbcc';
  const file = exportStandaloneResource(resource);
  const fresh = parseStandaloneResourceFile('test.wenshu-resource.json', file);
  assert.deepEqual(fresh.board, resource.board);
  assert.equal(fresh.name, resource.name);
  assert.notEqual(fresh.id, resource.id);
  const broken = JSON.parse(file);
  delete broken.resource.board;
  assert.throws(() => parseStandaloneResourceFile('test.json', JSON.stringify(broken)), /缺少画布/);
});

test('standalone boards open on their resource route and cannot be inserted as ordinary blocks', () => {
  const {project, resource, record} = fixture();
  const entry = record();
  assert.equal(entry.kind, 'visualBoard');
  assert.equal(resolveResource(project, entry).resource, resource);
  assert.equal(resourceURL({project}, entry), '/?local=project#/resource/resource%3Avb');
  assert.throws(() => prepareResourceEmbedding(project, entry), /新建白板页面/);
  assert.throws(() => resolveResource({...project, id: 'other'}, entry), /工程已改变/);
});

test('board URLs use a matching live page, fall back to another reference, then the resource', () => {
  const {project, addPage, record} = fixture();
  const first = addPage('first'), second = addPage('second');
  const session = {project, isShared: true, room: {projectId: project.id}};
  const entry = record();
  assert.equal(resourceURL(session, entry), '/?project=project#/page/first');
  assert.equal(resolveResource(project, {...entry, pageId: 'second'}).page, second);
  first.archived = true;
  assert.equal(resourceURL(session, entry), '/?project=project#/page/second');
  second.archived = true;
  assert.equal(resourceURL(session, entry), '/?project=project#/resource/resource%3Avb');
  project.resources = [];
  assert.throws(() => resourceURL(session, entry), /不存在/);
});

test('board page and resource creation intents wait for the intended editable session', () => {
  for (const action of ['new-board-page', 'new-visualBoard']) {
    const intent = readInitialAction(new URLSearchParams({action, project: 'P'}));
    assert.equal(intent.action, action);
    const session = {isShared: true, room: {projectId: 'P'}, ready: true, project: {id: 'P'}};
    assert.equal(initialActionReadiness(intent, {...session, role: 'reader'}), 'authenticate');
    assert.equal(initialActionReadiness(intent, {...session, role: 'editor', writable: true}), 'ready');
  }
});

test('board top bar presents page options and real access without document edit tabs', () => {
  const {project, addPage} = fixture();
  const page = addPage('board_one');
  const top = renderWikiTopbar(project, {pageId: page.id, route: 'page', shared: true, role: 'reader'});
  assert.match(top, /data-page-menu="board_one"/);
  assert.match(top, /只读访问/);
  assert.doesNotMatch(top, /data-mode="read"|data-action="edit-page"/);
});

// Exercise the same page actions as the sidebar, without opening a browser or writing a file.
const wiki = readFileSync(new URL('../public/wiki.js', import.meta.url), 'utf8');
const pageActions = wiki.slice(wiki.indexOf('function boardPageSource('), wiki.indexOf('async function exportPrototypePage('));
function menu(project, controller) {
  const result = {errors: [], downloads: []};
  const scope = {
    project: () => project, typedPageController: controller, canExport: () => true, editable: () => true,
    listChildren, createTypedPageOperations, exportStandaloneResource, fileName: name => name,
    toast: message => result.errors.push(message), downloadFile: (name, body) => result.downloads.push({name, body}),
    commit: ops => { result.ops = ops; return true; }, navigatePage: id => { result.target = id; },
  };
  vm.runInNewContext(pageActions, scope);
  return {...scope, result};
}

test('board duplicate gets an independent resource and preserves user metadata', () => {
  const {project, addPage, resource} = fixture();
  const page = addPage('first'), {duplicateBoardPage, result} = menu(project);
  duplicateBoardPage(page);
  assert.deepEqual(result.errors, []);
  const [{resource: copy}, {page: duplicate}] = result.ops;
  assert.notEqual(copy.id, resource.id);
  assert.deepEqual(copy.board, resource.board);
  assert.notEqual(copy.board.elements[0], resource.board.elements[0]);
  assert.equal(duplicate.resourceId, copy.id);
  assert.equal(result.target, duplicate.id);
  assert.equal(duplicate.summary, page.summary);
  assert.deepEqual(duplicate.tags, page.tags);
});

test('board export uses current drafts, guards copies during saves and rechecks sidebar targets', () => {
  const {project, addPage, resource} = fixture();
  const page = addPage('first');
  let exported = 0;
  const active = menu(project, {kind: 'board', resourceId: resource.id, sameSession: () => true,
    isDirty: () => true, exportJSON: () => exported++});
  active.exportPage(page);
  assert.equal(exported, 1);
  active.duplicateBoardPage(page);
  assert.equal(active.result.ops, undefined);
  assert.match(active.result.errors[0], /保存/);
  const sidebar = menu(project);
  sidebar.exportPage(page);
  assert.deepEqual(JSON.parse(sidebar.result.downloads[0].body).resource.board, resource.board);
  project.pages = [{...page, resourceId: 'changed'}];
  sidebar.exportPage(page);
  sidebar.duplicateBoardPage(page);
  assert.equal(sidebar.result.downloads.length, 1);
  assert.equal(sidebar.result.ops, undefined);
  assert.equal(sidebar.result.errors.length, 2);
});
