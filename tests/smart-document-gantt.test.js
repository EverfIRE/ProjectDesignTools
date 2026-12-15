import test from 'node:test';
import assert from 'node:assert/strict';
import { renderSmartBody } from '../public/smart-document-render.js';
import { convertWpsViews } from '../public/core/wps-dbsheet-views.js';

const grouping = [
  { fieldId: 'stage', direction: 'asc' },
  { fieldId: 'owner', direction: 'asc' },
  { fieldId: 'category', direction: 'desc' },
];
const doc = () => ({ version: 1, activeTableId: 't', tables: [{ id: 't', title: '计划', fields: [
  { id: 'title', title: '任务', type: 'text' }, { id: 'stage', title: '阶段', type: 'text' },
  { id: 'owner', title: '负责人', type: 'contact' }, { id: 'category', title: '分类', type: 'text' },
  { id: 'start', title: '开始', type: 'date' }, { id: 'end', title: '结束', type: 'date' },
], records: [
  { id: 'a', values: { title: '检查模型', stage: '第二阶段', owner: [{ id: 'p1', name: '同事甲' }], category: '<稿件>', start: '2026-11-12', end: '2026-11-19' } },
  { id: 'b', values: { title: '核对视图', stage: '第二阶段', owner: [{ id: 'p1', name: '同事甲' }], category: '<稿件>', start: '2026-11-14', end: '2026-11-20' } },
  { id: 'c', values: { title: '整理素材', stage: '第三阶段', category: '准备' } },
], views: [{ id: 'gantt', title: '甘特', type: 'gantt', options: { groups: grouping } }] }] });

test('Gantt renders all three group levels, group counts and only one timeline row per record', () => {
  const { html } = renderSmartBody(doc(), { ganttStart: '2026-11-01' });
  for (const marker of [/data-gantt-group-depth="0"/, /data-gantt-group-depth="1"/, /data-gantt-group-depth="2"/]) assert.match(html, marker);
  assert.match(html, /&lt;稿件&gt;<\/span> <small>2<\/small>/);
  assert.equal((html.match(/class="sd-gantt-row"/g) ?? []).length, 3);
  assert.equal((html.match(/class="sd-gantt-bar"/g) ?? []).length, 2);
});

test('collapsing a Gantt group hides its records and leaves neighboring groups visible', () => {
  const document = doc();
  const { projection } = renderSmartBody(document);
  const index = projection.groups.findIndex(group => group.label === '第二阶段');
  const collapsed = new Set([`/${index}:${projection.groups[index].key}`]);
  const { html } = renderSmartBody(document, { collapsed });
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /检查模型|核对视图/);
  assert.match(html, /整理素材/);
  const ungrouped = renderSmartBody(document, { options: { groups: [] } }).html;
  assert.doesNotMatch(ungrouped, /data-group-toggle/);
  assert.equal((ungrouped.match(/class="sd-gantt-row"/g) ?? []).length, 3);
});

test('WPS Gantt view imports ordered grouping rules', () => {
  const warnings = [];
  const views = convertWpsViews([{
    id: 'G', name: '甘特', type: 'Gantt', group: { conditions: [
      { field: 'stage', is_ascending: true, unit: 'Text' },
      { field: 'owner', is_ascending: true, unit: 'Text' },
      { field: 'category', is_ascending: false, unit: 'Text' },
    ] },
  }], { fields: doc().tables[0].fields, fieldId: id => id, viewId: id => id, issue: message => warnings.push(message) });
  assert.deepEqual(views[0].options.groups, grouping);
  assert.ok(warnings.every(message => !message.includes('不显示分组')));
});

test('Gantt lead columns follow the view field order, visibility and width', () => {
  const document = doc();
  const view = document.tables[0].views[0];
  Object.assign(view.options, {
    titleFieldId: 'title', fieldOrder: ['title', 'owner'], hiddenFieldIds: ['stage', 'category', 'start', 'end'],
    columnWidths: { title: 245, owner: 130 },
  });
  const { html } = renderSmartBody(document, { ganttStart: '2026-11-01' });
  assert.deepEqual([...html.matchAll(/data-gantt-lead-field="([^"]+)"/g)].map(match => match[1]), ['title', 'owner']);
  assert.match(html, /--sd-gantt-lead-width:375px/);
  assert.match(html, /--sd-gantt-lead-columns:245px 130px/);
  assert.match(html, /<strong data-gantt-lead-field="title">任务<\/strong><strong data-gantt-lead-field="owner">负责人<\/strong>/);
  assert.match(html, /<button[^>]*data-record-id="a">检查模型<\/button><div[^>]*title="同事甲">/);
  assert.equal((html.match(/class="sd-gantt-bar"/g) ?? []).length, 2);
});
