import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSmartButtonSettings, normalizeSmartButtonSettings } from '../public/core/smart-document-button.js';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';

test('AirScript stores registered aliases and allows ordered script-only flows', () => {
  const action = { type:'runAirScript', scriptId:'sync_test' };
  const settings = { ...defaultSmartButtonSettings(), action };
  assert.deepEqual(normalizeSmartButtonSettings(settings).action, action);
  assert.throws(() => normalizeSmartButtonSettings({ ...settings, action:{ ...action, url:'https://example.invalid' } }), /脚本|按钮/u);
  const sequence = { type:'sequence', steps:[action, { ...action, scriptId:'second' }] };
  assert.deepEqual(normalizeSmartButtonSettings({ ...settings, action:sequence }).action, sequence);
  assert.throws(() => normalizeSmartButtonSettings({ ...settings, action:{ type:'sequence', steps:[action, { type:'updateRecord', fieldId:'total', value:1 }] } }), /脚本/u);
});

test('AirScript round-trips unique named bindings to saved fields and rejects inline values', () => {
  const action = { type:'runAirScript', scriptId:'sync_test', arguments:[{ name:'amount', fieldId:'amount_field' }] };
  const settings = { ...defaultSmartButtonSettings(), action };
  assert.deepEqual(normalizeSmartButtonSettings(settings).action, action);
  for (const argumentsValue of [[...action.arguments, { name:'amount', fieldId:'other' }],
    [{ name:'__proto__', fieldId:'other' }], [{ name:'amount', fieldId:'amount_field', value:9 }]]) {
    assert.throws(() => normalizeSmartButtonSettings({ ...settings, action:{ ...action, arguments:argumentsValue } }), /参数/u);
  }
});

test('AirScript bindings survive a rename and protect the selected field from incompatible changes', () => {
  const buttonSettings = { ...defaultSmartButtonSettings(), action:{ type:'runAirScript', scriptId:'sync',
    arguments:[{ name:'amount', fieldId:'quantity' }] } };
  const document = normalizeSmartDocument({ version:1, activeTableId:'tasks', tables:[{
    id:'tasks', title:'表格', fields:[{ id:'label', title:'名称', type:'text' }, { id:'quantity', title:'数量', type:'number' },
      { id:'script_button', title:'执行', type:'button', buttonSettings }], records:[], views:[{ id:'grid', type:'grid', title:'网格' }],
  }] });
  const renamed = applySmartDocumentOperations(document, [{ type:'field:update', tableId:'tasks', fieldId:'quantity', patch:{ title:'订单数' } }]);
  assert.deepEqual(renamed.tables[0].fields.at(-1).buttonSettings.action.arguments, [{ name:'amount', fieldId:'quantity' }]);
  assert.throws(() => applySmartDocumentOperations(document, [{ type:'field:remove', tableId:'tasks', fieldId:'quantity' }]), /参数须引用本表可用字段/u);
  assert.throws(() => applySmartDocumentOperations(document, [{ type:'field:update', tableId:'tasks', fieldId:'quantity', patch:{ type:'attachment' } }]), /参数须引用本表可用字段/u);
});

test('AirScript result bindings only accept earlier script steps and one source per parameter', () => {
  const first = { type:'runAirScript', scriptId:'first' };
  const second = { type:'runAirScript', scriptId:'second', arguments:[{ name:'payload', sourceStep:2 }] };
  const settings = action => ({ ...defaultSmartButtonSettings(), action });
  const flow = steps => settings({ type:'sequence', steps });
  assert.deepEqual(normalizeSmartButtonSettings(flow([first, second])).action.steps, [first, second]);
  for (const invalid of [settings(second), flow([second, first]), ...[1, 3, 99, 2.5].map(sourceStep => flow([
    first, { ...second, arguments:[{ name:'payload', sourceStep }] },
  ])), flow([first, { ...second, arguments:[{ name:'payload', sourceStep:2, fieldId:'amount' }] }])]) {
    assert.throws(() => normalizeSmartButtonSettings(invalid), /较早步骤/u);
  }
});
