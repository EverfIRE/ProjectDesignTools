import test from 'node:test';
import assert from 'node:assert/strict';
import { renderSmartBody } from '../public/smart-document-render.js';
import { normalizeSmartDocument, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';

test('November calendar renders a mapped title and inclusive date range across the month boundary', () => {
  const doc = { version: 1, activeTableId: 't', tables: [{ id: 't', title: '任务', fields: [
    { id: 'hiddenLabel', title: '备注', type: 'text' }, { id: 'task', title: '任务', type: 'text' },
    { id: 'otherDate', title: '记录日期', type: 'date' }, { id: 'start', title: '开始日期', type: 'date' }, { id: 'end', title: '结束日期', type: 'date' },
  ], records: [
    { id: 'edge', values: { hiddenLabel: '不在日历显示', task: '跨月工作', otherDate: '2026-11-12', start: '2026-10-31', end: '2026-11-02' } },
    { id: 'single', values: { task: '同日任务', start: '2026-11-02', end: '2026-11-02' } },
    { id: 'unknown_end', values: { task: '仅设开始', start: '2026-11-30' } },
    { id: 'undated', values: { task: '无日期记录', end: '2026-11-07' } },
  ], views: [{ id: 'cal', title: '日历', type: 'calendar', options: {
    titleFieldId: 'task', dateFieldId: 'start', endFieldId: 'end', hiddenFieldIds: ['hiddenLabel', 'otherDate'],
  } }] }] };
  const { html, projection } = renderSmartBody(doc, { month: '2026-11' });
  const dates = [...html.matchAll(/data-calendar-date="([^"]+)">([^]*?)<\/div>/g)];
  const daysFor = id => dates.filter(match => match[2].includes(`data-record-id="${id}"`)).map(match => match[1]);
  assert.equal(dates.length, 42);
  assert.equal(dates[0][1], '2026-10-26');
  assert.equal(dates.at(-1)[1], '2026-12-06');
  assert.deepEqual(projection.fields.map(field => field.id), ['task', 'start', 'end']);
  assert.deepEqual(daysFor('edge'), ['2026-10-31', '2026-11-01', '2026-11-02']);
  assert.deepEqual(daysFor('single'), ['2026-11-02']);
  assert.deepEqual(daysFor('unknown_end'), ['2026-11-30']);
  assert.deepEqual(daysFor('undated'), []);
  assert.match(html, /跨月工作/);
  assert.doesNotMatch(html, /不在日历显示/);
});

test('week bars clip inclusive ranges per week and pack overlapping records on distinct rows', () => {
  const doc = { version: 1, activeTableId: 't', tables: [{ id: 't', title: '任务', fields: [
    { id: 'task', title: '任务', type: 'text' }, { id: 'start', title: '开始日期', type: 'date' }, { id: 'end', title: '结束日期', type: 'date' },
  ], records: [
    { id: 'span', values: { task: '<示例>', start: '2026-10-31', end: '2026-11-03' } },
    { id: 'overlap', values: { task: '重叠任务', start: '2026-11-02', end: '2026-11-04' } },
    { id: 'next', values: { task: '单日任务', start: '2026-11-04' } },
    { id: 'reversed', values: { task: '无有效区间', start: '2026-11-08', end: '2026-11-07' } },
  ], views: [{ id: 'cal', title: '日历', type: 'calendar', options: {
    calendarLayout: 'weekBars', titleFieldId: 'task', dateFieldId: 'start', endFieldId: 'end', timelineColor: '#009482',
  } }] }] };
  const schema = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.views.items.properties.options.properties;
  assert.deepEqual(schema.calendarLayout.enum, ['weekBars']);
  const normalized = normalizeSmartDocument(doc);
  assert.equal(normalized.tables[0].views[0].options.calendarLayout, 'weekBars');
  assert.throws(() => normalizeSmartDocument({ ...doc, tables: [{ ...doc.tables[0], views: [{ ...doc.tables[0].views[0], options: { calendarLayout: 'unsupported' } }] }] }), /日历布局/);
  const { html } = renderSmartBody(normalized, { month: '2026-11', editable: true });
  const dates = [...html.matchAll(/data-calendar-date="([^"]+)"/g)].map(match => match[1]);
  assert.equal(dates.length, 42);
  assert.equal(dates[0], '2026-10-26');
  assert.equal(dates.at(-1), '2026-12-06');
  assert.equal([...html.matchAll(/data-calendar-week="/g)].length, 6);
  const bars = [...html.matchAll(/data-calendar-week-bar[^>]*data-calendar-start="([^"]+)" data-calendar-end="([^"]+)" data-calendar-lane="(\d+)"[^>]*data-record-id="([^"]+)"/g)].map(match => match.slice(1, 5));
  assert.deepEqual(bars, [
    ['2026-10-31', '2026-11-01', '1', 'span'], ['2026-11-02', '2026-11-03', '1', 'span'],
    ['2026-11-02', '2026-11-04', '2', 'overlap'], ['2026-11-04', '2026-11-04', '1', 'next'],
  ]);
  assert.match(html, /--sd-timeline-bg:#009482/);
  assert.match(html, /data-action="record-detail" data-record-id="span">&lt;示例&gt;/);
  assert.match(html, /data-action="add-record"[^>]*data-default-value="2026-11-01"/);
  assert.doesNotMatch(renderSmartBody(normalized, { month: '2026-11', options: { calendarLayout: '' } }).html, /data-calendar-week-bar/);
});
