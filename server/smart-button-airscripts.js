import { createBoundedCache } from '../public/core/bounded-cache.js';
import { resolveSmartAutomationDocument } from '../public/core/smart-document-automation-events.js';
import { canUseSmartAirScriptField, normalizeSmartAirScriptButtonAction, smartAirScriptSteps, smartButtonEnabled,
  SMART_AIR_SCRIPT_ARGUMENT_LIMIT, SMART_AIR_SCRIPT_ARGUMENT_NAME } from '../public/core/smart-document-button.js';
import { SMART_BUTTON_MESSAGE_REQUEST_PATTERN, SMART_BUTTON_MESSAGE_SOURCE_PATTERN } from './smart-button-messages.js';

const documentId = /^(?!(?:__proto__|prototype|constructor)$)[A-Za-z0-9_-]{1,64}$/u;
const remoteId = /^[A-Za-z0-9_-]{1,128}$/u;
const secret = /^[\x21-\x7e]{1,4096}$/u;
const receiptDuration = 300_000;
const maxArgumentBytes = 8192;
const maxResponseBytes = 512 * 1024;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);
const fail = (status, code, message) => Object.assign(Error(message), { status, code });
const invalid = () => fail(400, 'AIR_SCRIPT_INVALID', '脚本按钮的配置或请求无效');
const changed = () => fail(409, 'AIR_SCRIPT_CHANGED', '按钮配置或记录已改变，请确认后再运行');
const unknown = () => fail(502, 'AIR_SCRIPT_UNKNOWN', '脚本执行结果未知，请先在 WPS 中查看执行记录');
const unavailableArgument = () => fail(409, 'AIR_SCRIPT_ARGUMENT_UNAVAILABLE', '脚本参数或来源权限已变更，请检查按钮配置');
const oversizedArguments = () => fail(422, 'AIR_SCRIPT_ARGUMENT_TOO_LARGE', '脚本参数超过大小限制');
const oversizedResult = Symbol('oversized AirScript result');

export function configuredSmartButtonAirScripts(env = process.env) {
  if (env.WENSHU_WPS_AIRSCRIPT !== '1') return [];
  try {
    const entries = JSON.parse(env.WENSHU_WPS_AIRSCRIPT_REGISTRY ?? '[]');
    return entries.map(({ tokenEnv, ...entry }) => ({ ...entry,
      token:matches(tokenEnv, /^WENSHU_WPS_AIRSCRIPT_TOKEN_[A-Z0-9_]{1,64}$/u) ? env[tokenEnv] : undefined }));
  } catch { return []; }
}

function registry(entries) {
  const projects = new Map();
  if (!Array.isArray(entries) || entries.length > 100) return projects;
  for (const { projectId, companyId, id, label, fileId, scriptId, token, argv = {}, fieldArgs = [],
    resultArgs = [], shareResult = false, sheetName } of entries.filter(object)) {
    if (!matches(projectId, documentId) || !matches(id, documentId) || !matches(fileId, remoteId) || !matches(scriptId, remoteId)
        || !matches(companyId, remoteId) || companyId === '0'
        || !matches(token, secret) || typeof label !== 'string' || !label.trim() || label.length > 100
        || !object(argv) || Buffer.byteLength(JSON.stringify(argv)) > maxArgumentBytes
        || ![fieldArgs, resultArgs].every(list => Array.isArray(list) && list.length <= SMART_AIR_SCRIPT_ARGUMENT_LIMIT
          && new Set(list).size === list.length && list.every(name => matches(name, SMART_AIR_SCRIPT_ARGUMENT_NAME) && !Object.hasOwn(argv, name)))
        || new Set([...fieldArgs, ...resultArgs]).size > SMART_AIR_SCRIPT_ARGUMENT_LIMIT || typeof shareResult !== 'boolean'
        || sheetName !== undefined && (typeof sheetName !== 'string' || !sheetName.trim() || sheetName.length > 128)) continue;
    if (!projects.has(projectId)) projects.set(projectId, new Map());
    const scripts = projects.get(projectId);
    if (scripts.has(id)) throw Error('WPS AirScript 登记含重复工程脚本别名');
    scripts.set(id, { id, companyId, label:label.trim(), token, fileId, scriptId, argv:structuredClone(argv),
      fieldArgs:new Set(fieldArgs), resultArgs:new Set(resultArgs), shareResult, sheetName });
  }
  return projects;
}

function prepareArguments(script, table, row, scripts, bindings = []) {
  const argv = { ...script.argv };
  const resultBindings = [];
  for (const { name, fieldId, sourceStep } of bindings) {
    if (sourceStep !== undefined) {
      const sourceIndex = sourceStep - 2;
      if (!script.resultArgs.has(name) || !scripts[sourceIndex]?.shareResult) throw unavailableArgument();
      resultBindings.push({ name, sourceIndex });
      continue;
    }
    const field = table.fields.find(candidate => candidate.id === fieldId);
    if (!script.fieldArgs.has(name) || !canUseSmartAirScriptField(field)) throw unavailableArgument();
    argv[name] = row.values[fieldId] ?? null;
  }
  if (Buffer.byteLength(JSON.stringify(argv)) > maxArgumentBytes) throw oversizedArguments();
  return { script, argv, resultBindings };
}

function runtimeBody({ script, argv:staticArgs, resultBindings }, results) {
  const argv = { ...staticArgs };
  for (const { name, sourceIndex } of resultBindings) {
    const result = results.get(sourceIndex);
    if (result === oversizedResult) throw oversizedArguments();
    if (result === undefined) throw fail(422, 'AIR_SCRIPT_RESULT_UNAVAILABLE', '前面步骤未返回可用的文本');
    argv[name] = result;
  }
  if (Buffer.byteLength(JSON.stringify(argv)) > maxArgumentBytes) throw oversizedArguments();
  return JSON.stringify({ Context:{ argv, ...(script.sheetName === undefined ? {} : { sheet_name:script.sheetName }) } });
}

async function boundedResponse(response, signal) {
  const declared = response.headers.get('content-length');
  if (declared !== null && Number(declared) > maxResponseBytes) throw unknown();
  const reader = response.body?.getReader();
  if (!reader) throw unknown();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxResponseBytes) throw unknown();
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
  } finally { void reader.cancel().catch(() => {}); }
}

export function createSmartButtonAirScripts({ entries, fetchImpl = globalThis.fetch, signal, rate }) {
  const projects = registry(entries);
  const receipts = createBoundedCache({ maxEntries:2000, maxWeight:2000 });
  const pending = new Map();

  function list(projectId, companyId) {
    return [...(projects.get(projectId)?.values() ?? [])].filter(script => script.companyId === companyId)
      .map(({ id, label, fieldArgs, resultArgs, shareResult }) => ({ id, label, ...(fieldArgs.size ? { fieldArgs:[...fieldArgs] } : {}),
        ...(resultArgs.size ? { resultArgs:[...resultArgs] } : {}), ...(shareResult ? { shareResult:true } : {}) }));
  }

  async function execute(projectId, companyId, actorId, input, getLiveProject) {
    const keys = ['sourceId','tableId','fieldId','recordId','expectedAction','requestId','expectedRevision'];
    if (!object(input) || Object.keys(input).length !== keys.length || !keys.every(key => Object.hasOwn(input, key))
        || !matches(input.sourceId, SMART_BUTTON_MESSAGE_SOURCE_PATTERN) || !matches(input.requestId, SMART_BUTTON_MESSAGE_REQUEST_PATTERN)
        || ![input.tableId,input.fieldId,input.recordId].every(id => matches(id, documentId))
        || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw invalid();
    let expected;
    try { expected = normalizeSmartAirScriptButtonAction(input.expectedAction); }
    catch { throw invalid(); }
    const steps = smartAirScriptSteps(expected);
    const key = JSON.stringify([projectId, actorId, input.requestId]);
    const payload = JSON.stringify([input.sourceId, input.tableId, input.fieldId, input.recordId, input.expectedRevision, expected]);
    const previous = pending.get(key) ?? receipts.get(key);
    if (previous && previous.expiresAt > Date.now()) {
      if (previous.payload !== payload) throw changed();
      if (previous.result) return previous.result;
      if (previous.error) throw previous.error;
      return previous.promise;
    }
    rate(`airscript-project:${projectId}`, 30);
    if (pending.size >= 16) throw fail(429, 'AIR_SCRIPT_BUSY', '正在运行的脚本较多，请稍后重试');
    const getSavedProject = () => {
      const project = getLiveProject();
      if (project.revision !== input.expectedRevision) throw changed();
      return project;
    };
    const liveProject = getSavedProject();
    const document = resolveSmartAutomationDocument(liveProject, input.sourceId);
    const table = document?.tables.find(candidate => candidate.id === input.tableId);
    const field = table?.fields.find(candidate => candidate.id === input.fieldId && candidate.type === 'button');
    const row = table?.records.find(record => record.id === input.recordId);
    if (!smartButtonEnabled(field?.buttonSettings) || JSON.stringify(field.buttonSettings.action) !== JSON.stringify(expected) || !row) throw changed();
    const scripts = steps.map(step => {
      const script = projects.get(projectId)?.get(step.scriptId);
      if (script?.companyId !== companyId) throw fail(403, 'AIR_SCRIPT_UNAVAILABLE', '此工程没有登记该 AirScript 脚本');
      return script;
    });
    const plan = steps.map((step, index) => prepareArguments(scripts[index], table, row, scripts, step.arguments));
    const requiredResults = new Set(plan.flatMap(step => step.resultBindings.map(binding => binding.sourceIndex)));

    async function invoke(script, body, requestSignal, needsResult) {
      try {
        requestSignal.throwIfAborted();
        const endpoint = `https://www.kdocs.cn/api/v3/ide/file/${script.fileId}/script/${script.scriptId}/sync_task`;
        const response = await fetchImpl(endpoint, { method:'POST', headers:{ 'Content-Type':'application/json', 'AirScript-Token':script.token },
          body, signal:requestSignal, redirect:'error', cache:'no-store' });
        try {
          if (response.status >= 400 && response.status < 500) throw fail(502, 'AIR_SCRIPT_REJECTED', 'WPS 拒绝执行脚本，请检查脚本令牌和文档权限');
          if (!response.ok || response.redirected) throw unknown();
          const result = await boundedResponse(response, requestSignal);
          if (result?.status !== 'finished') throw unknown();
          if (result.error || result.error_details) throw fail(502, 'AIR_SCRIPT_FAILED', 'WPS 脚本返回错误，请在 WPS 中查看执行记录');
          if (!Object.hasOwn(result, 'data') || !object(result.data)) throw unknown();
          if (!needsResult || typeof result.data.result !== 'string' || result.data.result === '[Undefined]') return;
          return Buffer.byteLength(result.data.result) > maxArgumentBytes ? oversizedResult : result.data.result;
        } finally {
          if (!response.bodyUsed) void response.body?.cancel().catch(() => {});
        }
      } catch (error) {
        if (['AIR_SCRIPT_REJECTED','AIR_SCRIPT_FAILED','AIR_SCRIPT_UNKNOWN'].includes(error.code)) throw error;
        throw unknown();
      }
    }

    async function runPlan() {
      const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
      const results = new Map();
      let completed = 0;
      for (const step of plan) {
        try {
          getSavedProject();
          if (requestSignal.aborted) throw fail(503, 'AIR_SCRIPT_STOPPED', '执行窗口已结束');
          const result = await invoke(step.script, runtimeBody(step, results), requestSignal, requiredResults.has(completed));
          if (result !== undefined) results.set(completed, result);
          completed++;
        } catch (error) {
          if (plan.length === 1) throw error;
          const reasons = ['AIR_SCRIPT_CHANGED','AIR_SCRIPT_STOPPED','AIR_SCRIPT_REJECTED','AIR_SCRIPT_FAILED','AIR_SCRIPT_UNKNOWN',
            'AIR_SCRIPT_RESULT_UNAVAILABLE','AIR_SCRIPT_ARGUMENT_TOO_LARGE'];
          const reason = reasons.includes(error.code) ? error.code : 'AIR_SCRIPT_STOPPED';
          return { executed:false, completed, total:plan.length, reason };
        }
      }
      return plan.length === 1 ? { executed:true } : { executed:true, completed, total:plan.length };
    }

    const receipt = { payload, expiresAt:Date.now()+receiptDuration };
    receipt.promise = runPlan().then(result => { receipt.result = result; return result; }, error => { receipt.error = error; throw error; })
      .finally(() => { pending.delete(key); receipts.set(key, receipt); });
    pending.set(key, receipt);
    return receipt.promise;
  }

  return { list, execute };
}
