import test from 'node:test';
import assert from 'node:assert/strict';
import { renderSmartBody } from '../public/smart-document-render.js';

const fields = [
  { id: 'name', title: '任务', type: 'text' },
  { id: 'status', title: '状态', type: 'select', options: ['待办', '完成'] },
  { id: 'tags', title: '标签', type: 'multiSelect', options: ['北京，上海', '<内部>'] }
];
const document = {
  version: 1, activeTableId: 'table', tables: [{
    id: 'table', title: '项目', fields, records: [
      { id: 'row', values: { name: '第一条', status: '完成', tags: ['北京，上海', '<内部>'] } }
    ], views: ['grid', 'gallery'].map(type => ({ id: type, type, title: type, options: {} }))
  }]
};

test('grid, preview and cards paint selected options with matching per-option tones and escaped labels', () => {
  for (const context of [{ editable: true }, { preview: true }, { viewId: 'gallery' }]) {
    const { html } = renderSmartBody(document, { tableId: 'table', viewId: 'grid', ...context });
    assert.match(html, /class="sd-tag sd-option-0"[^>]*>北京，上海<\/span>/);
    assert.match(html, /class="sd-tag sd-option-1"[^>]*>&lt;内部&gt;<\/span>/);
    assert.match(html, /class="sd-tag sd-option-1"[^>]*>完成<\/span>/);
    assert.equal(html.includes('class="sd-choice-control"'), !!context.editable);
  }
});

test('a choice field configured as the card title displays its option chip', () => {
  const { html } = renderSmartBody(document, { viewId: 'gallery', options: { titleFieldId: 'status' } });
  assert.match(html, /class="sd-card-title"[^>]+><span class="sd-tag sd-option-1"[^>]+>完成<\/span><\/button>/);
});
