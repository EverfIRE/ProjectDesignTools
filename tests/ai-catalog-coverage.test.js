import test from 'node:test';
import assert from 'node:assert/strict';
import {getActionCatalog} from '../server/automation-actions.js';
import {aiActions, validateAiAction} from '../server/ai-action-policy.js';

// New actions must be classified explicitly before they are delegated. The native
// session and OAuth edit grant have intentionally different capabilities.
test('each native command is either exposed to delegated editors or has an explicit boundary',()=>{
  const reserved=[
    'project.rename', // administration
    'page.archive','page.restore','page.purge','trash.empty', // archived pages are out of scope
    'resource.remove','block.remove','home.module.remove','document.remove','node.remove','edge.remove',
    'home.replace','graph.replace','graph.template','import.json', // bulk replacement or transfer
  ];
  const native=new Map(getActionCatalog().map(entry=>[entry.name,entry]));
  assert.deepEqual([...native.keys()].sort(),[...aiActions.keys(),...reserved].sort());
  const batchNames=entry=>entry.parameters.properties.steps.items.properties.action.enum;
  const nativeSteps=batchNames(native.get('project.batch'));
  assert.deepEqual(batchNames(aiActions.get('project.batch')).slice().sort(),nativeSteps.filter(action=>aiActions.has(action)).sort());
  for(const [name,{parameters}] of aiActions) {
    const source=native.get(name).parameters;
    assert.equal(parameters.additionalProperties,false,name);
    for(const key of Object.keys(parameters.properties)) assert.ok(source.properties[key],name+'.'+key);
    for(const key of source.required) assert.ok(parameters.required.includes(key),name+'.'+key);
  }
  for(const name of reserved){
    assert.throws(()=>validateAiAction({},name,{}),{code:'AI_ACTION_FORBIDDEN'});
    assert.throws(()=>validateAiAction({},'project.batch',{steps:[{action:name,args:{}}]}),{code:'AI_ACTION_FORBIDDEN'});
  }
});
