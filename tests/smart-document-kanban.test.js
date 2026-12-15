import test from 'node:test';
import assert from 'node:assert/strict';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { configurationPanel } from '../public/smart-document-panels.js';
import { renderSmartBody } from '../public/smart-document-render.js';
import { convertWpsViews } from '../public/core/wps-dbsheet-views.js';

const owner = { id: 'owner', title: '负责人', type: 'contact' };
const status = { id: 'status', title: '状态', type: 'select', options: ['进行中', '待开始'] };
const first = { id: 'acct"01', name: '同名 <组>', avatarUrl: 'https://example.com/avatar.png' };
const second = { id: 'acct02', name: '同名 <组>' };
const noName = { id: 'acct03' };
const fixture = () => ({ version: 1, activeTableId: 't', tables: [{ id: 't', title: '任务', fields: [
  { id: 'title', title: '任务', type: 'text' }, status, owner,
], records: [
  { id: 'pair', values: { title: '联办', status: '进行中', owner: [first, second] } },
  { id: 'solo', values: { title: '独办', status: '待开始', owner: [second] } },
  { id: 'unnamed_contact', values: { title: '无姓名成员', owner: [noName] } },
  { id: 'unset', values: { title: '待分配' } },
], views: [
  { id: 'board', title: '看板', type: 'kanban', options: { groupFieldId: 'owner', titleFieldId: 'title' } },
  { id: 'select_board', title: '状态看板', type: 'kanban', options: { groupFieldId: 'status' } },
] }] });

test('contact columns use account IDs, duplicate multi-member cards and leave the total unique', () => {
  const doc = fixture();
  const result = projectSmartTable(doc);
  assert.equal(result.filteredCount, 4);
  assert.equal(result.totalCount, 4);
  assert.deepEqual(result.groups.find(group => group.value === first.id).records.map(record => record.id), ['pair']);
  assert.deepEqual(result.groups.find(group => group.value === second.id).records.map(record => record.id), ['pair', 'solo']);
  assert.equal(result.groups.find(group => group.value === noName.id).label, noName.id);
  assert.deepEqual(result.groups.at(-1).records.map(record => record.id), ['unset']);
  assert.equal(result.groups.at(-1).label, '未分组');
  const filtered = projectSmartTable(doc, { search: '独办' });
  assert.equal(filtered.filteredCount, 1);
  assert.deepEqual(filtered.groups.map(group => [group.value, group.count]), [[second.id, 1], [null, 0]]);
});

test('contact lane markup escapes labels, preserves record detail links and has no implicit move targets or avatar loads', () => {
  const { html } = renderSmartBody(fixture(), { viewId: 'board', editable: true });
  assert.match(html, /data-smart-kanban/);
  assert.match(html, /data-kanban-member="acct&quot;01"/);
  assert.match(html, /同名 &lt;组&gt;/);
  assert.match(html, /data-kanban-member=""/);
  assert.equal((html.match(/data-card-record="pair"/g) ?? []).length, 2);
  assert.equal((html.match(/data-action="record-detail" data-record-id="pair"/g) ?? []).length, 2);
  assert.doesNotMatch(html, /draggable="true"|data-drop-field|avatar\.png/);
});

test('single-select board retains ordered options, adding records and drag targets', () => {
  const { html } = renderSmartBody(fixture(), { viewId: 'select_board', editable: true });
  assert.deepEqual([...html.matchAll(/data-drop-value="([^"]*)"/g)].map(match => match[1]), ['进行中', '待开始', '']);
  assert.match(html, /data-card-record="pair" draggable="true"/);
  assert.match(html, /data-default-field="status" data-default-value="进行中"/);
});

test('view settings can choose and retain a contact grouping field', () => {
  const table = fixture().tables[0], view = table.views[0];
  const { body } = configurationPanel('settings', { table, view, options: view.options, editable: true });
  const groupControl = /<select name="groupFieldId">(.*?)<\/select>/.exec(body)?.[1];
  assert.match(groupControl, /<option value="owner" selected>负责人<\/option>/);
  assert.match(groupControl, /<option value="status">状态<\/option>/);
});

test('an imported WPS Kanban can group by a contact field', () => {
  const [view] = convertWpsViews([{
    id: 'K', name: '看板', type: 'Kanban', group: { conditions: [{ field: 'owner', is_ascending: false, unit: 'Text' }] },
  }], { fields: [owner], fieldId: id => id, viewId: id => id, issue: assert.fail });
  assert.equal(view.options.groupFieldId, 'owner');
  assert.deepEqual(view.options.groups, [{ fieldId: 'owner', direction: 'desc' }]);
});

test('same names remain distinguishable across cells, groups and kanban lanes without changing the projected names', () => {
  const doc = fixture(), table = doc.tables[0];
  const people = ['wps:' + 'a'.repeat(64), 'wps:' + 'b'.repeat(64), 'local_contact_123456', 'imported'].map(id => ({id,name:'同名'}));
  table.fields.push({id:'creator',type:'createdBy',title:'创建人'}, {id:'editor',type:'updatedBy',title:'修改人'});
  table.records = people.map((person,index) => ({id:'r' + index,values:{owner:[person]},createdBy:person,updatedBy:'同名'}));
  table.views.push({id:'grid',title:'表格',type:'grid',options:{groups:[{fieldId:'creator',direction:'asc'}]}});
  for (const editable of [true,false]) {
    const { html,projection } = renderSmartBody(doc,{ viewId:'grid',editable });
    assert.deepEqual(projection.groups.map(group => group.label),Array(4).fill('同名'));
    assert.deepEqual(projection.records.map(record => record.values.owner[0]), people);
    for (const code of ['aaaaaa','bbbbbb','123456','imported']) {
      assert.match(html, new RegExp('data-group-toggle="[^"]+"[^>]*>[^<]*同名 · ' + code));
      assert.ok(html.split('同名 · ' + code).length >= 4);
    }
    assert.match(html,/同名 · 文字署名/);
  }
  const {html} = renderSmartBody(doc,{viewId:'board'});
  for (const code of ['aaaaaa','bbbbbb','123456','imported']) {
    assert.match(html,new RegExp('sd-color-dot"></span>同名 · ' + code + '<small>'));
  }
});
