import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePageLinks, parsePageLinks } from '../public/core/smart-document-page-link.js';
import { projectPageLinks } from '../public/core/project-navigation.js';
import { parseSmartInput } from '../public/core/smart-document-editor-state.js';
import { renderSmartBody } from '../public/smart-document-render.js';

test('关联页面值支持多选、页面 ID 和本工程链接，并拒绝外部链接', () => {
  assert.deepEqual(normalizePageLinks(['p1', 'p1', 'lj_page_2']), ['p1', 'lj_page_2']);
  assert.deepEqual(parsePageLinks('#/page/p1', { pages: [{ id: 'p1' }] }), ['p1']);
  assert.deepEqual(parsePageLinks('p1\n#/page/p2', { pages: [{ id: 'p1' }, { id: 'p2' }] }), ['p1', 'p2']);
  assert.throws(() => parsePageLinks('https://other.example/#/page/p1', { pages: [{ id: 'p1' }], origin: 'https://projectdoc.example' }), /只能关联当前工程/);
  assert.deepEqual(parseSmartInput({ type: 'pageLink', title: '页面' }, '["p1","p2"]'), ['p1', 'p2']);
});

test('当前工程页面列表保留层级路径并排除归档页面', () => {
  const pages = projectPageLinks({ pages: [
    { id: 'root', title: '首页', parentId: null },
    { id: 'child', title: '任务', parentId: 'root' },
    { id: 'archived', title: '旧页', parentId: null, archived: true },
  ] });
  assert.deepEqual(pages.map(page => [page.id, page.path, page.href]), [
    ['root', '首页', '#/page/root'], ['child', '首页 / 任务', '#/page/child'],
  ]);
});

test('页面链接携带当前本地或共享工程上下文，不回退到示例工程', () => {
  const project = { id: 'local_project', pages: [{ id: 'p', title: '目标', parentId: null }] };
  const local = projectPageLinks(project, { session: { isShared: false, project } });
  assert.equal(local[0].href, '/?local=local_project#/page/p');
  const shared = projectPageLinks({ id: 'shared_project', pages: [{ id: 'p', title: '目标', parentId: null }] }, {
    session: { isShared: true, project: { id: 'shared_project' }, room: { projectId: 'shared_project' } },
  });
  assert.equal(shared[0].href, '/?project=shared_project#/page/p');
});

test('关联页面在智能表格标签中显示标题和安全的同页入口', () => {
  const document = { version: 1, activeTableId: 't', tables: [{ id: 't', title: '任务', fields: [{ id: 'links', title: '相关页面', type: 'pageLink' }], records: [{ id: 'r', values: { links: ['p1', 'missing'] } }], views: [{ id: 'v', title: '表格', type: 'grid', options: {} }] }] };
  const { html } = renderSmartBody(document, { pageLinks: [{ id: 'p1', title: '方案', path: '首页 / 方案', href: '#/page/p1', available: true }] });
  assert.match(html, /data-page-id="p1"[^>]*href="#\/page\/p1"/);
  assert.match(html, /方案/);
  assert.match(html, /页面不可用/);
});

test('页面标题参与关联页面的搜索、排序和分组显示', async () => {
  const { projectSmartTable } = await import('../public/core/smart-document-query.js');
  const document = { version: 1, activeTableId: 't', tables: [{ id: 't', title: '任务', fields: [{ id: 'links', title: '相关页面', type: 'pageLink' }], records: [
    { id: 'a', values: { links: ['p1'] } }, { id: 'b', values: { links: ['p2'] } },
  ], views: [{ id: 'v', title: '表格', type: 'grid', options: { sorts: [{ fieldId: 'links', direction: 'asc' }] } }] }] };
  const options = { pageLinks: [{ id: 'p1', title: '研发' }, { id: 'p2', title: '设计' }] };
  assert.deepEqual(projectSmartTable(document, options).records.map(record => record.id), ['b', 'a']);
  assert.deepEqual(projectSmartTable(document, { ...options, search: '设计' }).records.map(record => record.id), ['b']);
});

test('字段设置入口显示关联页面并隐藏不适用的默认值设计', async () => {
  const { fieldPanel } = await import('../public/smart-document-field-settings.js');
  const html = fieldPanel(undefined, { tables: [], tableId: 't' }).body;
  assert.match(html, /data-choose-type="pageLink"/);
  assert.match(html, /data-page-link-note/);
});
