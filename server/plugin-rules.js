import {createHash} from 'node:crypto';
import {normalizeExtensionResource} from '../public/core/extension-resource.js';

const NAME = /^[a-z][a-z0-9_.-]{0,63}$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/;
const PAGE = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const JOB = /^[a-f0-9]{64}$/;
const MAX_RULES = 16;
const MAX_JOBS = 128;
const ACTIONS = new Set(['page.update','page.create','block.add','block.update','resource.update','smartTable.edit','spreadsheet.edit']);
const phases = new Set(['pending','sending','done','failed','unknown','cancelled','skipped']);
const object = value => value && Object.getPrototypeOf(value) === Object.prototype;
const matches = (pattern,value) => typeof value === 'string' && pattern.test(value);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const fail = () => { throw new Error('插件后台规则无效或超出容量'); };
const templateKey = (pluginId,ruleId) => `${pluginId}/${ruleId}`;

export function normalizePluginRuleTemplate(value) {
  if (!object(value) || !matches(NAME,value.id) || !object(value.trigger) ||
      !Array.isArray(value.actions) || !value.actions.length || value.actions.length > 8) fail();
  const {id,trigger,condition} = value;
  if (trigger.kind !== 'project.changed' && (trigger.kind !== 'interval' || !integer(trigger.minutes) || trigger.minutes < 1 || trigger.minutes > 1440)) fail();
  if (condition !== undefined && (!object(condition) || condition.kind !== 'page.title-contains' ||
      !matches(PAGE,condition.pageId) || typeof condition.text !== 'string' || !condition.text || condition.text.length > 160)) fail();
  const actions = value.actions.map(entry => {
    if (!object(entry)) fail();
    if (entry.kind === 'webhook' && matches(NAME,entry.connection)) return {kind:entry.kind,connection:entry.connection};
    if (entry.kind !== 'content' || !ACTIONS.has(entry.action) || !object(entry.args)) fail();
    const {data:args} = normalizeExtensionResource({pluginId:'rule',resourceType:'arguments',dataVersion:1,data:entry.args,assetIds:[]});
    if (Buffer.byteLength(JSON.stringify(args)) > 8192) fail();
    return {kind:entry.kind,action:entry.action,args};
  });
  if (actions.filter(action=>action.kind === 'webhook').length > 1) fail();
  return {id,trigger:trigger.kind === 'interval' ? {kind:trigger.kind,minutes:trigger.minutes} : {kind:trigger.kind},
    ...(condition ? {condition:{kind:condition.kind,pageId:condition.pageId,text:condition.text}} : {}), actions};
}

export function normalizePluginRuleState(value, accessRevision) {
  if (value === undefined) return undefined;
  if (!object(value) || !Array.isArray(value.rules) || value.rules.length > MAX_RULES ||
      !Array.isArray(value.jobs) || value.jobs.length > MAX_JOBS) fail();
  const keys = new Set(), jobs = new Set();
  const rules = value.rules.map(rule => {
    const {pluginId,ruleId,version,enabled,actor,access,slot,deferredSlot,deferredRevision,deferredEvents} = rule;
    const key = templateKey(pluginId,ruleId);
    if (!matches(NAME,pluginId) || !matches(NAME,ruleId) || !matches(VERSION,version) ||
        typeof enabled !== 'boolean' || typeof actor !== 'string' || actor.length > 48 ||
        !integer(access) || access > accessRevision || !integer(slot) || keys.has(key) ||
        (deferredSlot !== undefined && (!integer(deferredSlot) || deferredSlot <= slot)) ||
        ((deferredRevision === undefined) !== (deferredEvents === undefined)) ||
        (deferredRevision !== undefined && (!integer(deferredRevision) || !integer(deferredEvents) || !deferredEvents))) fail();
    keys.add(key);
    return {pluginId,ruleId,version,enabled,actor,access,slot,
      ...(deferredSlot === undefined ? {} : {deferredSlot}),
      ...(deferredRevision === undefined ? {} : {deferredRevision,deferredEvents})};
  });
  const cleanJobs = value.jobs.map(job => {
    const {id,pluginId,ruleId,version,trigger,phase,createdAt,revision,error,coalescedEvents} = job;
    if (!matches(JOB,id) || jobs.has(id) || !keys.has(templateKey(pluginId,ruleId)) ||
        !matches(VERSION,version) || !Number.isSafeInteger(trigger) || !phases.has(phase) || !integer(createdAt) ||
        (revision !== undefined && !integer(revision)) || (error !== undefined && (typeof error !== 'string' || error.length > 240)) ||
        (coalescedEvents !== undefined && (!integer(coalescedEvents) || !coalescedEvents))) fail();
    jobs.add(id);
    return {id,pluginId,ruleId,version,trigger,phase,createdAt,...(revision === undefined ? {} : {revision}),
      ...(error === undefined ? {} : {error}),...(coalescedEvents === undefined ? {} : {coalescedEvents})};
  });
  return {rules,jobs:cleanJobs};
}

function newJob(rule, projectId, trigger, now) {
  const {pluginId,ruleId,version} = rule;
  const id = createHash('sha256').update(JSON.stringify([projectId,pluginId,ruleId,version,trigger])).digest('hex');
  return {id,pluginId,ruleId,version,trigger,phase:'pending',createdAt:now};
}

function enqueue(state, job) {
  if (state.jobs.some(item => item.id === job.id)) return true;
  if (state.jobs.length === MAX_JOBS) {
    const remove = state.jobs.findIndex(item => item.phase !== 'pending' && item.phase !== 'sending');
    if (remove === -1) return false;
    state.jobs.splice(remove,1);
  }
  state.jobs.push(job);
  return true;
}

function active(record, rule, resolve) {
  const live = rule.enabled && rule.access === (record.accessRevision ?? 0) && resolve(rule.pluginId,rule.ruleId);
  return live?.version === rule.version ? live.template : null;
}

export function configureRule(record,{pluginId,ruleId,enabled,template,version,actor='',now}) {
  const state=structuredClone(record.pluginRules ?? {rules:[],jobs:[]});
  const index=state.rules.findIndex(item => item.pluginId === pluginId && item.ruleId === ruleId);
  const slot=template.trigger.kind === 'interval' ? Math.floor(now/(template.trigger.minutes*60000)) : 0;
  const rule={pluginId,ruleId,version,enabled,actor,access:record.accessRevision ?? 0,slot};
  if (index === -1) state.rules.push(rule);
  else state.rules[index]=rule;
  if (!enabled) for (const job of state.jobs) {
    if (job.pluginId === pluginId && job.ruleId === ruleId && job.phase === 'pending') job.phase='cancelled';
  }
  return normalizePluginRuleState(state,rule.access);
}

export function stageRuleEvents(previous,next,{now,resolve,origin}) {
  const state=next.pluginRules && structuredClone(next.pluginRules);
  if (!state || previous.project.revision === next.project.revision || origin?.startsWith('plugin:')) return state;
  for (const rule of state.rules) {
    if (active(next,rule,resolve)?.trigger.kind !== 'project.changed') continue;
    const revision = next.project.revision;
    if (rule.deferredRevision === undefined && enqueue(state,newJob(rule,next.project.id,revision,now))) continue;
    if (rule.deferredRevision !== revision) rule.deferredEvents = (rule.deferredEvents ?? 0) + 1;
    rule.deferredRevision = revision;
  }
  return state;
}

export function stageRuleTimers(record,{now,resolve}) {
  if (!record.pluginRules?.rules.length) return undefined;
  const state=structuredClone(record.pluginRules);
  let changed=false;
  // Drain already recorded work before admitting a newer clock slot.
  const ordered = [...state.rules].sort((left,right) =>
    Number(right.deferredSlot !== undefined || right.deferredRevision !== undefined) -
    Number(left.deferredSlot !== undefined || left.deferredRevision !== undefined));
  for (const rule of ordered) {
    const template=active(record,rule,resolve);
    if (template?.trigger.kind === 'project.changed' && rule.deferredRevision !== undefined) {
      const job = {...newJob(rule,record.project.id,rule.deferredRevision,now),coalescedEvents:rule.deferredEvents};
      if (enqueue(state,job)) {
        delete rule.deferredRevision;
        delete rule.deferredEvents;
        changed=true;
      }
      continue;
    }
    if (template?.trigger.kind !== 'interval') continue;
    const slot=rule.deferredSlot ?? Math.floor(now/(template.trigger.minutes*60000));
    if (slot <= rule.slot) continue;
    if (!enqueue(state,newJob(rule,record.project.id,-slot,now))) {
      if (rule.deferredSlot === undefined) {
        rule.deferredSlot=slot;
        changed=true;
      }
      continue;
    }
    rule.slot=slot;
    delete rule.deferredSlot;
    changed=true;
  }
  return changed ? state : undefined;
}

export function ruleForJob(record,job,resolve) {
  const rule=record.pluginRules?.rules.find(item=>item.pluginId===job.pluginId&&item.ruleId===job.ruleId);
  if (!rule || rule.version !== job.version) return null;
  const template=active(record,rule,resolve);
  return template ? {rule,template} : null;
}

export function setRuleJob(record,id,phase,extra={}) {
  const state=structuredClone(record.pluginRules);
  const job=state.jobs.find(item=>item.id===id);
  if (!job) fail();
  Object.assign(job,{phase,...extra});
  return state;
}

export function configuredPluginConnections(value=process.env.WENSHU_PLUGIN_CONNECTIONS) {
  const parsed=typeof value === 'string' && value.length ? JSON.parse(value) : value || {};
  if (!object(parsed) || Object.keys(parsed).length > 32) fail();
  const connections=new Map();
  for (const [id,source] of Object.entries(parsed)) {
    if (!matches(NAME,id) || typeof source !== 'string' || source.length > 512) fail();
    const url=new URL(source);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) fail();
    connections.set(id,url);
  }
  return connections;
}
