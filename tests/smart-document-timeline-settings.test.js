import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSmartDocument, normalizeSmartViewOptions, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { createSmartEditorSession } from '../public/smart-document-editor-state.js';
import { configurationPanel } from '../public/smart-document-panels.js';
import { renderSmartBody } from '../public/smart-document-render.js';

const fixture = () => ({ version: 1, activeTableId: 't', tables: [{
  id: 't', title: '任务', fields: [{ id: 'title', title: '任务', type: 'text' },
    { id: 'start', title: '开始日期', type: 'date' }, { id: 'end', title: '结束日期', type: 'date' }],
  records: [{ id: 'r1', values: { title: '示例任务', start: '2026-11-01', end: '2026-11-08' } }],
  views: [{ id: 'gantt', title: '甘特图', type: 'gantt', options: {} },
    { id: 'calendar', title: '日历', type: 'calendar', options: { dateFieldId: 'start', endFieldId: 'end' } },
    { id: 'grid', title: '表格', type: 'grid', options: {} }],
}] });

test('timeline settings validate and round-trip as optional native view options', () => {
  assert.deepEqual(normalizeSmartViewOptions({}), {});
  const optionsSchema = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.views.items.properties.options.properties;
  assert.match('#009482', new RegExp(optionsSchema.timelineColor.pattern));
  assert.equal(optionsSchema.shadeWeekends.type, 'boolean');
  for (const timelineColor of ['#abc', 'red', '#009482;background:red', 123]) {
    assert.throws(() => normalizeSmartViewOptions({ timelineColor }), /颜色/);
  }
  assert.throws(() => normalizeSmartViewOptions({ shadeWeekends: 'true' }), /布尔/);
  const session = createSmartEditorSession({ document: fixture() });
  session.setViewOptions('t', 'gantt', { timelineColor: '#009482', shadeWeekends: true });
  const updated = normalizeSmartDocument(JSON.parse(JSON.stringify(session.getDocument())));
  assert.deepEqual(updated.tables[0].views[0].options, { timelineColor: '#009482', shadeWeekends: true });
  session.setViewOptions('t', 'gantt', { timelineColor: '', shadeWeekends: false });
  assert.deepEqual(session.getDocument().tables[0].views[0].options, { shadeWeekends: false });
});

test('existing view settings expose color for dates and weekend shading for Gantt', () => {
  const table = fixture().tables[0];
  const view = type => table.views.find(item => item.type === type);
  const settings = (type, options = {}) => configurationPanel('settings', { table, view: view(type), options, editable: true }).body;
  const gantt = settings('gantt', { timelineColor: '#009482', shadeWeekends: true });
  assert.match(gantt, /name="timelineColor"[^>]*value="#009482"/);
  assert.match(gantt, /name="shadeWeekends"[^>]*checked/);
  assert.match(settings('calendar'), /name="timelineColor"/);
  assert.doesNotMatch(settings('calendar'), /name="shadeWeekends"/);
  assert.doesNotMatch(settings('grid'), /name="timelineColor"|name="shadeWeekends"/);
});

test('Gantt and calendar render accessible timeline colors and keep default colors absent', () => {
  const doc = fixture();
  const gantt = renderSmartBody(doc, { viewId: 'gantt', ganttStart: '2026-11-01', options: { timelineColor: '#009482' } }).html;
  assert.match(gantt, /--sd-timeline-bg:#009482;--sd-timeline-ink:#000000/);
  const calendar = renderSmartBody(doc, { viewId: 'calendar', month: '2026-11', options: { timelineColor: '#102030' } }).html;
  assert.match(calendar, /--sd-timeline-bg:#102030;--sd-timeline-ink:#ffffff/);
  assert.doesNotMatch(renderSmartBody(doc, { viewId: 'calendar', month: '2026-11' }).html, /--sd-timeline-/);
});

test('Gantt shades real Saturdays and Sundays only when stored or requested in options', () => {
  const doc = fixture();
  const render = (options = {}) => renderSmartBody(doc, { viewId: 'gantt', ganttStart: '2026-11-01', options }).html;
  const shaded = render({ shadeWeekends: true });
  assert.match(shaded, /data-gantt-shade-weekends/);
  assert.match(shaded, /--sd-gantt-weekend-offset:-204px/);
  assert.match(shaded, /<span class="sd-gantt-weekend">11\/1<\/span><span>11\/2<\/span>/);
  assert.match(shaded, /<span class="sd-gantt-weekend">11\/7<\/span><span class="sd-gantt-weekend">11\/8<\/span>/);
  assert.doesNotMatch(render(), /data-gantt-shade-weekends|sd-gantt-weekend-/);
  assert.doesNotMatch(render({ shadeWeekends: false }), /data-gantt-shade-weekends|sd-gantt-weekend-/);
});
