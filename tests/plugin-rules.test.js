import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePluginRuleTemplate, configureRule, stageRuleEvents, stageRuleTimers, setRuleJob, normalizePluginRuleState } from '../server/plugin-rules.js';

const event={id:'record',trigger:{kind:'project.changed'},actions:[{kind:'content',action:'page.update',args:{pageId:'page',patch:{summary:'校验完成'}}}]};
const timer={...event,id:'clock',trigger:{kind:'interval',minutes:1}};
const start=1710000000000;
const record={project:{id:'test',revision:3,pages:[{id:'page',title:'原页面'}]},accessRevision:0};

test('rules stage work from durable revisions and clock slots only once', () => {
  const state=configureRule(record,{pluginId:'example',ruleId:'record',enabled:true,template:event,version:'1.0.0',now:start});
  const base={...record,pluginRules:state}, next={...base,project:{...record.project,revision:4}};
  const staged=stageRuleEvents(base,next,{now:start,resolve:()=>({version:'1.0.0',template:event})});
  assert.equal(staged.jobs.length,1);
  assert.equal(stageRuleEvents(base,{...next,pluginRules:staged},{now:start,resolve:()=>({version:'1.0.0',template:event})}).jobs.length,1);
  assert.equal(stageRuleEvents(base,next,{now:start,origin:'plugin:example',resolve:()=>({version:'1.0.0',template:event})}).jobs.length,0);
  const clock={...record,pluginRules:configureRule(record,{pluginId:'example',ruleId:'clock',enabled:true,template:timer,version:'1.0.0',now:start})};
  const resolve=()=>({version:'1.0.0',template:timer});
  assert.equal(stageRuleTimers(clock,{now:start+59000,resolve}),undefined);
  const due=stageRuleTimers(clock,{now:start+60000,resolve});
  assert.equal(due.jobs.length,1);
  assert.equal(stageRuleTimers({...clock,pluginRules:due},{now:start+60000,resolve}),undefined);
  assert.throws(()=>normalizePluginRuleTemplate({...event,actions:[{kind:'content',action:'trash.empty',args:{}}]}),/规则/);
});

test('a full rule queue keeps its blocked slot and reports coalesced project events durably', () => {
  const configure = (input, template) => configureRule(input, {
    pluginId:'example',ruleId:template.id,enabled:true,template,version:'1.0.0',now:start,
  });
  const scheduled = {...record,pluginRules:configure(record,timer)};
  const base = {...scheduled,pluginRules:configure(scheduled,event)};
  const resolve = (pluginId,ruleId) => ({version:'1.0.0',template:ruleId === timer.id ? timer : event});
  for (let n=1;n<=128;n++) base.pluginRules=stageRuleTimers(base,{now:start+n*60000,resolve});
  const blockedAt = start+129*60000;
  base.pluginRules=stageRuleTimers(base,{now:blockedAt,resolve});
  assert.equal(base.pluginRules.jobs.length,128);
  assert.equal(base.pluginRules.rules[0].slot,Math.floor(blockedAt/60000)-1);
  const next = {...base,project:{...base.project,revision:4}};
  next.pluginRules=stageRuleEvents(base,next,{now:blockedAt,resolve});
  const latest = {...next,project:{...next.project,revision:5}};
  latest.pluginRules=stageRuleEvents(next,latest,{now:blockedAt,resolve});
  latest.pluginRules=normalizePluginRuleState(latest.pluginRules,0);
  assert.equal(latest.pluginRules.rules[1].deferredEvents,2);
  latest.pluginRules=setRuleJob(latest,latest.pluginRules.jobs[0].id,'done');
  latest.pluginRules=stageRuleTimers(latest,{now:blockedAt+60000,resolve});
  assert.ok(latest.pluginRules.jobs.some(job=>job.trigger === -Math.floor(blockedAt/60000)));
  latest.pluginRules=setRuleJob(latest,latest.pluginRules.jobs[0].id,'done');
  latest.pluginRules=stageRuleTimers(latest,{now:blockedAt+60000,resolve});
  assert.ok(latest.pluginRules.jobs.some(job=>job.trigger === 5 && job.coalescedEvents === 2));
});
