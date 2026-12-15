import test from 'node:test';
import assert from 'node:assert/strict';
import { createProjectCommitter } from '../server/project-commit.js';

const previous = {project:{id:'test',revision:4},appliedOperations:[],dedupeFloorRevision:0};
const now = 1800000000000;
class RequestError extends Error {
  constructor(status, code, message) { super(message); this.status=status; this.code=code; }
}

test('one project commit stages effects and history against the assigned revision', async () => {
  const room = {record:previous};
  const order = [];
  const core = createProjectCommitter({
    RequestError, historyLimit:2,
    checkTargets(next) { order.push('targets'); assert.equal(next.project.revision,5); },
    stageEffects(room, prior, next, time, origin) { order.push('effects'); assert.equal(origin,'plugin:example'); },
    storage:{async save(next, prior, options) {
      assert.equal(room.record,previous);
      assert.equal(prior,previous);
      options.beforeCommit();
      order.push('stored');
    }},
  });
  const project = {id:'test',revision:4,name:'New'};
  const next = core.prepare(room,project,{now,origin:'plugin:example',clientId:'plugin_rule',requestId:'job',
    recordChanges:saved=>({pluginRules:{savedRevision:saved.revision}})});
  await core.save(room,previous,next,{beforeCommit:()=>order.push('authorized')});
  assert.deepEqual(order,['targets','effects','authorized','stored']);
  assert.equal(room.record,next);
  assert.equal(next.pluginRules.savedRevision,5);
  assert.deepEqual(next.appliedOperations,[{clientId:'plugin_rule',opId:'job',revision:5}]);
});

test('a rename without durability confirmation cannot expose a new confirmed receipt', async () => {
  const room = {record:previous};
  const receipt = {grantId:'ai_grant',requestId:'ai_request',expiresAt:now};
  const next = {...previous,project:{id:'test',revision:5},aiReceipts:[receipt]};
  const core = createProjectCommitter({
    RequestError,historyLimit:2,
    storage:{async save() { throw Object.assign(new Error('directory sync'), {committed:true}); }},
  });
  await assert.rejects(core.save(room,previous,next),{code:'STORAGE_OUTCOME_UNKNOWN'});
  assert.equal(room.record,previous);
  assert.equal(room.storageError,true);
  assert.deepEqual(room.uncertainAiReceipts,[receipt]);
});
