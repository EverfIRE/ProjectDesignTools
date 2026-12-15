import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { resolveSmartAutomationDocument, smartAutomationDocumentOperations } from '../public/core/smart-document-automation-events.js';
import { resolveProjectSmartRelationSource } from '../public/core/smart-document-relation-sources.js';
import { smartButtonEnabled, smartButtonHasWpsMessage, smartButtonRequiresPhases } from '../public/core/smart-document-button.js';
import { smartAutomationContactId } from '../public/core/smart-document-contact-actor.js';
import { createSmartEditorSession, smartButtonBranchMayMatch } from '../public/core/smart-document-editor-state.js';
import { smartButtonWpsSources } from './smart-button-wps-sources.js';

const id = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/u;
const requestId = /^[A-Za-z0-9_-]{1,128}$/u;
const fields = ['requestId', 'expectedRevision', 'sourceId', 'tableId', 'fieldId', 'recordId'];
const maxDuration = 10 * 60 * 1000;
const receiptLifetime = 15 * 60 * 1000;
const active = job => ['starting', 'waiting', 'sending'].includes(job.status);
const keyOf = (session, request) => JSON.stringify([session.projectId, session.wpsIdentity
  ? smartAutomationContactId(session.wpsIdentity) : session.clientId, request]);
const response = job => ({
  requestId:job.input.requestId, status:job.status,
  ...(job.stepNumber === undefined ? {} : { stepNumber:job.stepNumber }),
  ...(job.waitingUntil === undefined ? {} : { waitingUntil:job.waitingUntil }),
  ...(job.error ? { error:job.error } : {}), ...(job.stopped ? { stopped:true } : {}), prompts:job.prompts,
});

export function createSmartButtonDelays({ mutate, readProject, readWpsSources, checkWpsMessages, sendWpsMessage, RequestError, signal }) {
  const jobs = new Map();

  async function preparePhase(job, session, resume) {
    const { input } = job;
    const project = readProject(session);
    if (!resume && project.revision !== input.expectedRevision) return { project };
    const document = resolveSmartAutomationDocument(project, input.sourceId);
    const table = document?.tables.find(item => item.id === input.tableId);
    const button = table?.fields.find(item => item.id === input.fieldId && item.type === 'button');
    if (!button || !smartButtonEnabled(button.buttonSettings) || !smartButtonRequiresPhases(button.buttonSettings)
      || (!resume && !table.records.some(record => record.id === input.recordId))) return { project };
    if (job.buttonSettings && !isDeepStrictEqual(job.buttonSettings, button.buttonSettings)) {
      throw new RequestError(409, 'BUTTON_CONFIGURATION_CHANGED', '等待期间按钮配置已改变，流程已停止');
    }
    if (smartButtonHasWpsMessage(button.buttonSettings.action)) checkWpsMessages(session, resume ? undefined : job.digest);
    const branchMayMatch = job.branchMayMatch ?? smartButtonBranchMayMatch(table, input.recordId);
    let sources;
    try { sources = smartButtonWpsSources(project, document, table.id, button, branchMayMatch); }
    catch (error) { throw new RequestError(400, 'INVALID_OPERATION', error.message); }
    if (!sources.size) return { project, branchMayMatch };
    const readSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.max(0, job.deadline - Date.now()))]);
    return { ...await readWpsSources(session, sources, readSignal), project, branchMayMatch };
  }

  async function runPhase(job, session, resume, attempt = 0) {
    signal.throwIfAborted();
    const { input, digest } = job;
    if (Date.now() >= job.deadline) throw new RequestError(409, 'BUTTON_TIMEOUT', '流程已达到 10 分钟运行上限');
    const prepared = await preparePhase(job, session, resume);
    const prompts = [];
    let phase;
    const result = await mutate(session, {
      requestId:`smart_delay_${digest}_${job.phase}`, expectedRevision:input.expectedRevision,
      action:'internal.smartButtonDelay', args:input,
    }, { resume, beforeCommit:prepared.assertAccess, compile(project) {
      signal.throwIfAborted();
      if (Date.now() >= job.deadline) throw new RequestError(409, 'BUTTON_TIMEOUT', '流程已达到 10 分钟运行上限');
      if (prepared.project !== project) throw new RequestError(409, 'BUTTON_PHASE_STALE', '项目已更新，请重试按钮流程');
      prepared.assertAccess?.();
      const document = resolveSmartAutomationDocument(project, input.sourceId);
      if (!document) throw new RequestError(409, 'BUTTON_SOURCE_CHANGED', '按钮所在的智能表格已不可用');
      job.project = project;
      job.wpsSources = prepared.files;
      job.phasePrompts = prompts;
      if (!job.cursor) {
        job.branchMayMatch = prepared.branchMayMatch;
        const actorContact = session.wpsIdentity && { id:smartAutomationContactId(session.wpsIdentity), name:session.nickname };
        const editor = createSmartEditorSession({ document, actor:session.nickname, actorContact,
          resolveRelationSource: id => resolveProjectSmartRelationSource(job.project, id),
          resolveWpsRelationSource: id => job.wpsSources?.get(id) });
        job.buttonSettings = document.tables.find(table => table.id === input.tableId)?.fields.find(field => field.id === input.fieldId)?.buttonSettings;
        job.cursor = editor.prepareDelayedButton(input.tableId, input.recordId, input.fieldId, {
          onPrompt: prompt => job.phasePrompts.push(prompt),
          onFind: result => { if (result.stopped && result.stopScope !== 'branch') job.stopped = true; },
        });
      }
      phase = job.cursor.next(document);
      const next = phase.done ? phase.value : phase.value.document;
      return { ops:isDeepStrictEqual(document, next) ? [] : smartAutomationDocumentOperations(project, input.sourceId, document, next) };
    } }).finally(() => { delete job.project; delete job.wpsSources; delete job.phasePrompts; }).catch(error => {
      if (resume && attempt < 2 && error.code === 'BUTTON_PHASE_STALE') return null;
      throw error;
    });
    if (!result) return runPhase(job, session, resume, attempt + 1);
    job.phase++;
    if (result.deduplicated) throw new RequestError(409, 'BUTTON_RUN_ALREADY_COMMITTED', '此按钮请求已执行过，请检查表格');
    job.prompts.push(...prompts);
    if (phase.done) {
      job.status = 'completed';
      job.finishedAt = Date.now();
      delete job.waitingUntil;
      delete job.stepNumber;
      return;
    }
    job.stepNumber = phase.value.stepNumber;
    if (phase.value.seconds === undefined) {
      job.status = 'sending';
      delete job.waitingUntil;
      job.message = { number:job.stepNumber, revision:result.revision, wpsSources:prepared.files,
        assertAccess:prepared.assertAccess,
        signal:AbortSignal.any([signal, AbortSignal.timeout(Math.max(0, job.deadline - Date.now()))]) };
      return;
    }
    job.status = 'waiting';
    job.waitingUntil = Math.min(job.deadline, Date.now() + phase.value.seconds * 1000);
  }

  function fail(job, error) {
    job.status = 'failed';
    job.finishedAt = Date.now();
    job.error = error.status && (error.status < 500 || /^WPS_(?:MESSAGE|CARD)_/u.test(error.code))
      ? error.message : '流程未能继续，请检查项目后重试';
    delete job.waitingUntil;
    delete job.message;
  }

  async function finish(job, session) {
    try {
      while (job.status === 'waiting' || job.status === 'sending') {
        if (job.status === 'waiting') {
          await wait(Math.max(0, job.waitingUntil - Date.now()), undefined, { signal, ref:false });
        } else {
          await sendWpsMessage(session, job.input, job.message, job.messageStarted ? undefined : job.digest);
          job.messageStarted = true;
          delete job.message;
        }
        await runPhase(job, session, true);
      }
    } catch (error) { fail(job, error); }
    finally {
      job.cursor?.return();
      delete job.cursor;
      delete job.branchMayMatch;
    }
  }

  return {
    async start(session, input) {
      if (!input || Object.keys(input).length !== fields.length || fields.some(field => !Object.hasOwn(input, field))
          || typeof input.requestId !== 'string' || !requestId.test(input.requestId)
          || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0
          || typeof input.sourceId !== 'string' || input.sourceId.length > 150
          || ['tableId', 'fieldId', 'recordId'].some(field => typeof input[field] !== 'string' || !id.test(input[field]))) {
        throw new RequestError(400, 'INVALID_BUTTON_RUN', '按钮流程请求无效');
      }
      const key = keyOf(session, input.requestId), existing = jobs.get(key);
      if (existing) {
        if (!isDeepStrictEqual(existing.input, input)) throw new RequestError(409, 'IDEMPOTENCY_CONFLICT', '此请求 ID 已用于其他按钮执行');
        await existing.started;
        return response(existing);
      }
      const now = Date.now();
      for (const [key, job] of jobs) if (job.finishedAt && now - job.finishedAt > receiptLifetime) jobs.delete(key);
      const pending = [...jobs.values()].filter(active);
      if (jobs.size >= 2048 || pending.length >= 128 || pending.filter(job => job.projectId === session.projectId).length >= 16) {
        throw new RequestError(429, 'BUTTON_RUN_LIMIT', '等待执行的按钮流程较多，请稍后重试');
      }
      const job = { input, projectId:session.projectId, digest:createHash('sha256').update(key).digest('hex'), phase:0,
        status:'starting', deadline:now + maxDuration, prompts:[] };
      job.started = runPhase(job, session, false);
      jobs.set(key, job);
      try { await job.started; }
      catch (error) { fail(job, error); throw error; }
      finally { void finish(job, session); }
      return response(job);
    },
    status(session, request) {
      const job = jobs.get(keyOf(session, request));
      if (!job || (job.finishedAt && Date.now() - job.finishedAt > receiptLifetime)) {
        throw new RequestError(404, 'BUTTON_RUN_NOT_FOUND', '找不到此按钮运行记录');
      }
      return response(job);
    },
  };
}
