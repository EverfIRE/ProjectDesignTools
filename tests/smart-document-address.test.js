import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOperations, validateProject } from '../public/core/operations.js';
import { createPage } from '../public/core/wiki.js';
import { applySmartDocumentOperations as apply, coerceSmartValue, normalizeSmartDocument, validateSmartRecord } from '../public/core/smart-document.js';

const tableId = 'locations';
const address = (districts, detail) => ({ districts, ...(detail === undefined ? {} : { detail }) });
const settings = (level = 3, detailed = true, preset, usePreset = false) => ({ level, detailed, usePreset, ...(preset === undefined ? {} : { preset }) });
const oldAddress = address(['旧辖区', '旧市', '旧区', '原街道'], '旧地址  2 号');
const newAddress = address(['示例省', '示例市', '示例区'], '测试路 5 号');
const newRow = (id, value) => ({ id, values: { name: id, ...(value === undefined ? {} : { place: value }) } });
function fixture(config, records = []) {
  const field = { id: 'place', title: '寄送地址', type: 'address', ...(config === undefined ? {} : { addressSettings: config }) };
  return { version: 1, activeTableId: tableId, tables: [{ id: tableId, title: '地点', fields: [{ id: 'name', title: '名称', type: 'text' }, field],
    views: [{ id: 'all', title: '表格', type: 'grid' }], records }] };
}
const add = (id, value) => ({ type: 'record:add', tableId, record: newRow(id, value) });
const update = (recordId, values) => ({ type: 'record:update', tableId, recordId, values });
const configure = addressSettings => ({ type: 'field:update', tableId, fieldId: 'place', patch: { addressSettings } });

test('address normalization preserves historical districts and details under a different configuration', () => {
  const document = normalizeSmartDocument(fixture(undefined, [newRow('old', oldAddress)]));
  const table = document.tables[0];
  assert.deepEqual(table.fields[1].addressSettings, settings());
  assert.deepEqual(table.records[0].values.place, oldAddress);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(document))), document);
  assert.deepEqual(coerceSmartValue(table.fields[1], oldAddress), oldAddress);
  assert.throws(() => normalizeSmartDocument(fixture(settings(), [newRow('malformed', { ...newAddress, latitude: 1 })])), /地址/);
  for (const invalid of [settings(0), settings(6), settings(1, false, address(['省', '市']), true), settings(2, true, undefined, true)]) {
    assert.throws(() => normalizeSmartDocument(fixture(invalid)), /地址|地区|层级|详址/);
  }
});

test('address writes enforce level and detailed text while old cells survive field changes and atomic edits', () => {
  const document = apply(fixture(settings(), [newRow('old', oldAddress)]), [add('good', newAddress)]);
  const table = document.tables[0];
  assert.deepEqual(validateSmartRecord(table, { place: address(newAddress.districts) }).map(issue => issue.code), ['address']);
  assert.deepEqual(validateSmartRecord(table, table.records[0].values, { requireAll: true, checkAddressSettings: false }), []);
  assert.throws(() => apply(document, [add('invalid', address(newAddress.districts))]), /详细地址/);
  assert.throws(() => apply(document, [update('good', { name: '不会写入' }), update('old', { place: address(['单独地区'], '路') })]), /3 级/);
  assert.equal(table.records[1].values.name, 'good');
  const changed = apply(document, [configure(settings(2, false)), update('old', { name: '旧地址可继续用', place: oldAddress })]);
  assert.deepEqual(changed.tables[0].records.map(row => row.values.place), [oldAddress, newAddress]);
  assert.equal(changed.tables[0].records[0].values.name, '旧地址可继续用');
  assert.throws(() => apply(changed, [{ type: 'record:duplicate', tableId, recordId: 'old' }]), /2 级/);
  assert.throws(() => apply(changed, [{ type: 'table:duplicate', tableId }]), /2 级/);
  const converted = apply(changed, [{ type: 'field:update', tableId, fieldId: 'place', patch: { type: 'text' } }]);
  assert.equal(converted.tables[0].fields[1].addressSettings, undefined);
  assert.equal(converted.tables[0].records[0].values.place, '旧辖区旧市旧区原街道 旧地址  2 号');
});

test('address presets allow partial region prefixes and produce defaults only for complete regions without a detail requirement', () => {
  const preset = address(['示例省'], '保留原预设详址');
  const document = apply(fixture(settings(3, true, undefined, false), [newRow('historic', oldAddress)]), [configure(settings(3, true, preset, true)), add('blank')]);
  assert.deepEqual(document.tables[0].fields[1].addressSettings.preset, preset);
  assert.equal(document.tables[0].records[1].values.place, null);
  assert.deepEqual(apply(document, [add('match', newAddress)]).tables[0].records[2].values.place, newAddress);
  assert.throws(() => apply(document, [add('outside', address(['外省', '示例市', '示例区'], '某路'))]), /预设/);
  const complete = address(newAddress.districts, '预设原始内容');
  const defaults = apply(document, [configure(settings(3, false, complete, true)), add('auto')]);
  assert.deepEqual(defaults.tables[0].records[2].values.place, address(newAddress.districts));
  assert.deepEqual(defaults.tables[0].records[0].values.place, oldAddress);
  const disabled = apply(defaults, [configure({ usePreset: false }), add('optional')]);
  assert.deepEqual(disabled.tables[0].fields[1].addressSettings, settings(3, false, complete));
  assert.equal(disabled.tables[0].records[3].values.place, null);
  const shortened = apply(disabled, [configure({ level: 2 })]);
  assert.deepEqual(shortened.tables[0].fields[1].addressSettings, settings(2, false, complete));
  assert.throws(() => apply(shortened, [configure({ usePreset: true })]), /预设地区/);
});

test('existing shared smart tables validate replacement writes but accept unchanged historical addresses', () => {
  const imported = normalizeSmartDocument(fixture(settings(), [newRow('old', oldAddress)]));
  const date = '2026-01-01T00:00:00.000Z';
  const project = validateProject({ id: 'PROJECT', name: '地址测试', revision: 0,
    documents: [{ id: 'graph', name: '画布', mode: 'graph', source: '', graph: { direction: 'LR', nodes: [], edges: [], groups: [] } }],
    createdAt: date, updatedAt: date, pages: [createPage('示例页面', { id: 'page', createdAt: date })],
    resources: [{ type: 'smartTable', id: 'resource', name: '地址资料', smartTable: imported }] });
  const replace = smartTable => ({ kind: 'resource:update', resourceId: 'resource', expected: { smartTable: project.resources[0].smartTable }, patch: { smartTable } });
  const compatible = structuredClone(imported);
  compatible.tables[0].records[0].values.name = '历史记录已修改';
  const result = applyOperations(project, [replace(compatible)]);
  assert.deepEqual(result.resources[0].smartTable.tables[0].records[0].values.place, oldAddress);
  const incompatible = structuredClone(compatible);
  incompatible.tables[0].records[0].values.place = address(newAddress.districts);
  assert.throws(() => applyOperations(project, [replace(incompatible)]), /详细地址/);
});
