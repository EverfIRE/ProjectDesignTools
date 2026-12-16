import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createBoundedCache } from '../public/core/bounded-cache.js';
import { normalizeSmartSignature } from '../public/core/smart-document-signature.js';
import { smartAutomationContactId } from '../public/core/smart-document-contact-actor.js';
import { accessMode } from './project-access.js';
import { mcpActor } from './mcp-login.js';
import { wpsOwner, wpsRole } from './wps-policy.js';
import { appendPublishedRecord, approvePublishedFormLinks, approvePublishedFormOutputs, describePublishedForm, formTarget,
  previewPublishedForm, publishedFormCloudSources, publishedFormLinkCandidates, reviewPublishedFormLinks, reviewPublishedFormOutputs } from './smart-form-publication.js';
import { isSmartFormId, normalizeSmartFormPublications, smartFormPublicationSettings, SMART_FORM_AUDIENCES, SMART_FORM_RECEIPT_LIMIT,
  SMART_FORM_SHARE_ID } from './smart-form-state.js';
import { readSmartFormUpload, SMART_FORM_UPLOAD_MAX_BYTES, SMART_FORM_UPLOAD_TYPE } from './smart-form-upload.js';
import { enqueue as enqueueRoom } from './queue.js';

const idPattern = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/u;
const requestIdPattern = /^[A-Za-z0-9_-]{1,128}$/u;
const digestPattern = /^[a-f0-9]{64}$/u;
const publicationKeys = ['paused', 'startsAt', 'endsAt', 'maxResponses', 'title', 'description', 'questionIds', 'requiredIds'];
const editablePublicationKeys = [...publicationKeys, 'outputFieldIds'];
const ticketPattern = /^Bearer (sft_[A-Za-z0-9_-]{43})$/u;
const browserPattern = /^[A-Za-z0-9_-]{43}$/u;
const ticketLifeMs = 2 * 60 * 60 * 1000;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sameTarget = (publication, target) => publication.resourceId === target.resourceId && publication.tableId === target.tableId
  && publication.viewId === target.viewId;
const wpsRecord = record => accessMode(record) === 'wps';
const active = (record, publication) => !!publication && publication.accessRevision === (record.accessRevision ?? 0);

function failure(status, code, message) {
  throw Object.assign(Error(message), { status, code });
}

function browserBinding(request, cookieName) {
  const prefix = `${cookieName}=`;
  const cookies = (request.headers.cookie ?? '').split(';').map(value => value.trim());
  const matches = cookies.filter(value => value.startsWith(prefix));
  if (matches.length !== 1) return undefined;
  const value = matches[0].slice(prefix.length);
  return browserPattern.test(value) ? value : undefined;
}

function notFound() {
  failure(404, 'FORM_NOT_FOUND', '表单不存在或不可用');
}

function invalidInput() {
  failure(400, 'INVALID_FORM_SETTINGS', '表单发布参数无效');
}

function checkedAdminInput(input) {
  const { action, resourceId, tableId, viewId } = input;
  const keys = ['action', 'resourceId', 'tableId', 'viewId'];
  if (action === 'publish' || action === 'disable') keys.push('expectedShareId', 'expectedSettingsRevision');
  if (action === 'publish') keys.push('audience', 'expectedOutputsConfigRevision', 'expectedLinksConfigRevision', ...editablePublicationKeys);
  if (!['status', 'ticket', 'publish', 'disable'].includes(action) || Object.keys(input).some(key => !keys.includes(key))
    || typeof resourceId !== 'string' || !idPattern.test(resourceId) || !isSmartFormId(tableId) || !isSmartFormId(viewId)
    || input.audience !== undefined && !SMART_FORM_AUDIENCES.includes(input.audience)
    || input.expectedOutputsConfigRevision !== undefined && (typeof input.expectedOutputsConfigRevision !== 'string' || !digestPattern.test(input.expectedOutputsConfigRevision))
    || input.expectedLinksConfigRevision !== undefined && (typeof input.expectedLinksConfigRevision !== 'string' || !digestPattern.test(input.expectedLinksConfigRevision))
    || input.expectedShareId != null && (typeof input.expectedShareId !== 'string' || !SMART_FORM_SHARE_ID.test(input.expectedShareId))
    || input.expectedSettingsRevision != null && (typeof input.expectedSettingsRevision !== 'string' || !digestPattern.test(input.expectedSettingsRevision))) invalidInput();
  return { resourceId, tableId, viewId };
}

function settingsRevision(publication) {
  return hash([publication.shareId, ...publicationKeys.map(key => publication[key]),
    ...(publication.outputFieldIds === undefined ? [] : [publication.outputFieldIds, publication.outputBindingsRevision]),
    ...(publication.linkBindingsRevision === undefined ? [] : [publication.linkBindingsRevision])]);
}

function checkAdminRevision(input, publication) {
  if (input.expectedShareId !== undefined && input.expectedShareId !== (publication?.shareId ?? null)
    || input.expectedSettingsRevision !== undefined && input.expectedSettingsRevision !== (publication ? settingsRevision(publication) : null)) {
    failure(409, 'FORM_PUBLICATION_CHANGED', '表单发布设置已有变化，请重新打开设置');
  }
}

function checkedSubmission(input) {
  const { requestId, schemaRevision, values } = input;
  if (Object.keys(input).some(key => !['requestId', 'schemaRevision', 'values'].includes(key))
    || typeof requestId !== 'string' || !requestIdPattern.test(requestId)
    || typeof schemaRevision !== 'string' || !digestPattern.test(schemaRevision)
    || !values || typeof values !== 'object' || Array.isArray(values)
    || !Object.keys(values).every(isSmartFormId)) {
    failure(400, 'INVALID_FORM_SUBMISSION', '提交参数无效');
  }
  const sortedAnswers = Object.entries(values).sort(([left], [right]) => left.localeCompare(right, 'en')).map(([id, value]) => {
    if (value === null || typeof value === 'string' || Number.isFinite(value) || typeof value === 'boolean'
        || Array.isArray(value) && value.every(item => typeof item === 'string')) return [id, value];
    try { return [id, normalizeSmartSignature(value)]; }
    catch { failure(400, 'INVALID_FORM_SUBMISSION', '提交参数无效'); }
  });
  return { requestId, schemaRevision, values:Object.fromEntries(sortedAnswers), payload:hash([schemaRevision, sortedAnswers]) };
}

function checkedPreview(input) {
  const { schemaRevision, values, questionId } = input;
  if (Object.keys(input).some(key => !['schemaRevision', 'values', 'questionId'].includes(key))
    || typeof schemaRevision !== 'string' || !digestPattern.test(schemaRevision)
    || questionId !== undefined && !isSmartFormId(questionId)
    || !values || typeof values !== 'object' || Array.isArray(values) || !Object.keys(values).every(isSmartFormId)) {
    failure(400, 'INVALID_FORM_PREVIEW', '表单预览参数无效');
  }
  return { schemaRevision, values, questionId };
}

function checkTakingResponses(publication, now) {
  if (publication.paused) failure(409, 'FORM_PAUSED', '此表单已暂停收集');
  if (publication.startsAt && now < Date.parse(publication.startsAt)) failure(409, 'FORM_NOT_OPEN', '此表单尚未开始收集');
  if (publication.endsAt && now >= Date.parse(publication.endsAt)) failure(409, 'FORM_CLOSED', '此表单已结束收集');
  if (publication.receipts.length >= (publication.maxResponses ?? SMART_FORM_RECEIPT_LIMIT)) {
    failure(409, 'FORM_LIMIT_REACHED', '此表单已达到收集上限');
  }
}

export function removeMissingSmartFormTargets(record) {
  if (!record.smartFormPublications) return;
  const available = record.smartFormPublications.filter(publication => {
    try { return !!formTarget(record.project, publication); }
    catch (error) { if (error.code === 'FORM_NOT_FOUND') return false; throw error; }
  });
  if (available.length) record.smartFormPublications = available;
  else delete record.smartFormPublications;
}

export function createSmartFormRoutes({ activity,getRoom, bearerSession, sessionFor, requirePolicyManager, bodyJSON, json, rate, accessDirectory,
  commits, wps, readWpsSource, wpsSourceSignal, clock, publishMutation, media }) {
  const fillTickets = createBoundedCache({ maxEntries:4096, maxWeight:4096 });
  const bindingSecret = randomBytes(32);

  function enqueue(room, task) {
    return enqueueRoom(room, task, () => failure(429, 'RATE_LIMITED', '项目有较多待保存操作，请稍后重试'));
  }

  function checkStorage(room) {
    if (room.storageError) failure(503, 'STORAGE_ERROR', '项目存储尚未确认安全，请稍后重试');
  }

  async function save(room, next, request, beforeCommit, submission) {
    checkStorage(room);
    const saving=commits.save(room,room.record,next,{beforeCommit,message:'表单操作未确认保存，请稍后重试'});
    const writer = submission?.session ?? (submission && { nickname:submission.actor });
    activity?.track(saving,submission?'提交表单':'管理表单',next.project,request,writer,undefined,next.project.revision);
    await saving;
  }

  function adminStatus(record, publication, session, target) {
    const allowCompany = wpsRecord(record) && wps.available && record.wpsAccess.appId === wps.appId;
    const canManage = !session.mcpGrantId && session.role === 'editor' && (!wpsRecord(record) || wpsOwner(record.wpsAccess, session.wpsIdentity));
    const review = canManage && target
      ? { ...reviewPublishedFormOutputs(target, publication), ...reviewPublishedFormLinks(target, publication) }
      : {};
    if (!publication) return { active:false, canManage, allowCompany, ...review };
    const { shareId, audience, receipts, paused, startsAt, endsAt, maxResponses, title, description, questionIds, requiredIds, outputFieldIds } = publication;
    return { active:true, canManage, allowCompany, shareId, audience, paused, responses:receipts.length, ...review,
      settingsRevision:settingsRevision(publication),
      ...Object.fromEntries(Object.entries({ startsAt, endsAt, maxResponses, title, description, questionIds, requiredIds, outputFieldIds })
        .filter(([, value]) => value !== undefined)) };
  }

  async function admin(request, response, projectId) {
    if (request.method !== 'POST') failure(405, 'METHOD_NOT_ALLOWED', '此表单请求方法不受支持');
    const session = bearerSession(request, projectId);
    rate(`form-admin:${session.clientId}`, 60);
    const input = await bodyJSON(request, 256 * 1024);
    const targetIds = checkedAdminInput(input);
    const room = getRoom(projectId);
    const mutate = input.action === 'publish' || input.action === 'disable';
    if (mutate) requirePolicyManager(session);
    const result = await enqueue(room, async () => {
      sessionFor(session.token, projectId, session.clientId);
      const record = room.record;
      const target = formTarget(record.project, targetIds);
      const entries = record.smartFormPublications ?? [];
      const prior = entries.find(publication => sameTarget(publication, targetIds));
      const current = active(record, prior) ? prior : undefined;
      if (input.action === 'status') return adminStatus(record, current, session, target);
      if (input.action === 'ticket') {
        if (!current) notFound();
        const fillTicket = `sft_${randomBytes(32).toString('base64url')}`;
        const cookieName = `lw_smart_form_browser_${session.clientId}`;
        const binding = createHmac('sha256', bindingSecret).update(JSON.stringify([session.token, projectId, current.shareId])).digest('base64url');
        const expiresAt = Math.min(session.expiresAt, Date.now() + ticketLifeMs);
        const secure = request.socket.encrypted || request.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
        const maxAge = Math.max(1, Math.floor((expiresAt - Date.now()) / 1000));
        response.setHeader('Set-Cookie', `${cookieName}=${binding}; Path=/api/smart-forms/${projectId}/${current.shareId}; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure}`);
        fillTickets.set(fillTicket, { sessionToken:session.token, projectId, shareId:current.shareId,
          cookieName, binding, expiresAt });
        return { ...adminStatus(record, current, session), fillTicket };
      }
      requirePolicyManager(session);
      checkAdminRevision(input, current);
      const next = { ...record };
      const retained = entries.filter(item => item !== prior);
      if (input.action === 'disable') {
        if (!prior) return adminStatus(record, undefined, session, target);
        if (retained.length) next.smartFormPublications = retained;
        else delete next.smartFormPublications;
        await save(room, next, request, () => sessionFor(session.token, projectId, session.clientId));
        return adminStatus(next, undefined, session, target);
      }
      const audience = input.audience ?? current?.audience ?? 'project';
      if (audience === 'company' && !adminStatus(record, current, session).allowCompany) {
        failure(400, 'FORM_COMPANY_UNAVAILABLE', '企业成员填写仅适用于已配置 WPS 登录的项目');
      }
      const keepingShare = current?.audience === audience;
      const settingsInput = Object.fromEntries(publicationKeys.map(key =>
        [key, Object.hasOwn(input, key) ? input[key] ?? undefined : current?.[key]]));
      const explicitOutputs = Object.hasOwn(input, 'outputFieldIds');
      settingsInput.outputFieldIds = explicitOutputs ? input.outputFieldIds ?? undefined : keepingShare ? current.outputFieldIds : undefined;
      let settings;
      try { settings = smartFormPublicationSettings(settingsInput); }
      catch { invalidInput(); }
      const linkApproval = approvePublishedFormLinks(target, settings);
      if (linkApproval && (input.expectedLinksConfigRevision !== undefined
        ? input.expectedLinksConfigRevision !== reviewPublishedFormLinks(target).linksConfigRevision
        : !keepingShare || current.linkBindingsRevision !== linkApproval)) {
        failure(409, 'FORM_LINKS_REQUIRE_APPROVAL', '需要重新检查并确认关联题的候选来源');
      }
      const approval = explicitOutputs ? approvePublishedFormOutputs(target, settings) : keepingShare ? current.outputBindingsRevision : undefined;
      if (explicitOutputs && approval && (!input.expectedOutputsConfigRevision
        || input.expectedOutputsConfigRevision !== reviewPublishedFormOutputs(target).outputsConfigRevision)) {
        failure(409, 'FORM_OUTPUTS_CONFIG_CHANGED', '关联结果配置已改变，请重新打开表单分享设置后确认');
      }
      const approvedSettings = { ...settings, ...(approval === undefined ? {} : { outputBindingsRevision:approval }),
        ...(linkApproval === undefined ? {} : { linkBindingsRevision:linkApproval }) };
      const descriptor = describePublishedForm(target, approvedSettings);
      const publication = { ...targetIds, ...approvedSettings, shareId:keepingShare ? current.shareId : `sf_${randomBytes(24).toString('hex')}`,
        audience, accessRevision:record.accessRevision ?? 0, questionIds:descriptor.questions.map(question => question.id),
        receipts:keepingShare ? current.receipts : [] };
      try { next.smartFormPublications = normalizeSmartFormPublications([...retained, publication], publication.accessRevision); }
      catch { failure(409, 'FORM_STORAGE_LIMIT', '项目的表单发布数量或存储已达到上限'); }
      await save(room, next, request, () => sessionFor(session.token, projectId, session.clientId));
      return adminStatus(next, publication, session, target);
    });
    json(response, 200, result);
  }

  async function prepareGroupAccess(request,projectId,shareId) {
    if(request.headers.authorization||!accessDirectory||!wps.available)return;
    const principal=wps.current(request,false);
    if(!principal)return;
    let record;
    try{record=getRoom(projectId).record;}catch{return;}
    const publication=record.smartFormPublications?.find(item=>item.shareId===shareId);
    if(publication?.audience==='project'&&active(record,publication)&&record.wpsAccess?.groups?.length){
      await accessDirectory.prepare(record.wpsAccess,principal.identity);
    }
  }

  function authorizedForm(request, projectId, shareId) {
    let room;
    try { room = getRoom(projectId); } catch (error) { if (error.status === 404) notFound(); throw error; }
    const record = room.record;
    const publication = record.smartFormPublications?.find(item => item.shareId === shareId);
    if (!active(record, publication)) notFound();

    const browser = wps.available ? wps.current(request, false) : undefined;
    let session, identity, nickname, wpsSessionId = browser?.id;
    const authorization = request.headers.authorization;
    if (authorization) {
      const key = ticketPattern.exec(authorization)?.[1];
      const ticket = key && fillTickets.get(key);
      if (!ticket || ticket.expiresAt <= Date.now() || ticket.projectId !== projectId || ticket.shareId !== shareId
        || ticket.binding !== browserBinding(request, ticket.cookieName)) {
        failure(401, 'FORM_TICKET_REQUIRED', '填写授权失效，请从所属项目重新打开表单');
      }
      session = sessionFor(ticket.sessionToken, projectId);
      identity = session.wpsIdentity;
      nickname = session.nickname;
      if (session.mcpGrantId || (session.wpsSessionId && session.wpsSessionId !== browser?.id)) wpsSessionId = undefined;
    } else identity = browser?.identity;

    if (publication.audience === 'company' || publication.audience === 'project' && !authorization) {
      if (!wpsRecord(record)) failure(401, 'FORM_TICKET_REQUIRED', '请从所属项目打开表单');
      wps.assertPolicy(record.wpsAccess);
      if (!identity) failure(401, 'WPS_LOGIN_REQUIRED', '请先登录 WPS 账号');
      const allowed = publication.audience === 'company' ? identity.appId === record.wpsAccess.appId
        && identity.companyId === record.wpsAccess.owner.companyId : (accessDirectory?.role??wpsRole)(record.wpsAccess, identity);
      if (!allowed) failure(403, 'FORM_FORBIDDEN', '当前账号无权填写此表单');
    }
    const target = formTarget(record.project, publication);
    const actor = identity?.name?.trim().slice(0, 48) || nickname || '表单填写者';
    const actorContact = identity ? { id:smartAutomationContactId(identity), name:actor } : undefined;
    return { room, record, publication, target, actor, actorContact, wpsSessionId, session };
  }

  async function readCloudSources(live, requested, response) {
    if (!requested.size) return undefined;
    if (!readWpsSource || !wps.cloudRelationsAvailable) failure(503, 'FORM_WPS_SOURCE_UNAVAILABLE', '服务器暂时无法读取 WPS 关联来源');
    const loginRequired = () => failure(401, 'FORM_WPS_SOURCE_LOGIN', '请登录 WPS 后选择关联记录');
    const authorizeRequired = () => failure(401, 'FORM_WPS_SOURCE_AUTHORIZE', '请授权当前 WPS 账号读取关联来源');
    const id = live.wpsSessionId;
    if (!id) loginRequired();
    const grant = wps.cloudRelationGrant(id);
    if (!grant) authorizeRequired();
    const disconnected = new AbortController();
    const cancel = () => disconnected.abort();
    response.once('close', cancel);
    if (response.destroyed) cancel();
    const signal = wpsSourceSignal ? AbortSignal.any([disconnected.signal, wpsSourceSignal]) : disconnected.signal;
    function assertAccess(current) {
      if (signal.aborted || response.destroyed) failure(409, 'FORM_WPS_SOURCE_CHANGED', '关联读取已取消，请重新选择记录');
      if (current.wpsSessionId !== id || !wps.get(id)) loginRequired();
      if (wps.cloudRelationGrant(id) !== grant) authorizeRequired();
    }
    const files = new Map();
    try {
      for (const [sourceId, source] of requested) {
        assertAccess(live);
        rate(`form-wps-source:${id}`, 120);
        let result;
        try { result = await readWpsSource({ ...source, accessToken:grant.accessToken, signal }); }
        catch (error) {
          assertAccess(live);
          if (error.code === 'WPS_CLOUD_REAUTHORIZE') {
            wps.clearCloudRelationGrant(id, grant);
            authorizeRequired();
          }
          if (error.status === 403 || error.status === 404) failure(403, 'FORM_WPS_SOURCE_FORBIDDEN', '当前 WPS 账号无权读取此关联来源');
          failure(503, 'FORM_WPS_SOURCE_UNAVAILABLE', '暂时无法读取 WPS 关联来源，请重试');
        }
        assertAccess(live);
        if (!Array.isArray(result?.document?.tables)) failure(503, 'FORM_WPS_SOURCE_UNAVAILABLE', '暂时无法读取 WPS 关联来源，请重试');
        files.set(sourceId, result.document);
      }
      return { files, assertAccess };
    } finally { response.off('close', cancel); }
  }

  async function storeSubmission(request, response, projectId, shareId, room, input, stage) {
    const id = hash([shareId, input.requestId]);
    const initial = authorizedForm(request, projectId, shareId);
    let cloud;
    const cloudAnswer = initial.target.table.fields.some(field => field.recordLinkSettings?.wpsSource
      && input.values[field.id] != null);
    if (cloudAnswer && !initial.publication.receipts.some(item => item.id === id)) {
      checkTakingResponses(initial.publication, clock());
      cloud = await readCloudSources(initial, publishedFormCloudSources(initial.target, initial.publication, input), response);
    }
    return enqueue(room, async () => {
      const live = authorizedForm(request, projectId, shareId);
      const { record, publication:current } = live;
      const receipt = current.receipts.find(item => item.id === id);
      if (receipt) {
        if (receipt.payload !== input.payload) failure(409, 'IDEMPOTENCY_CONFLICT', '同一个填写请求不能提交不同内容');
        return;
      }
      checkStorage(room);
      const now = clock();
      checkTakingResponses(current, now);
      cloud?.assertAccess(live);
      const { project } = appendPublishedRecord(record.project, live.target, current, input,
        { actor:live.actor, actorContact:live.actorContact, now: new Date(now).toISOString(), uploadedFiles:stage?.files, cloudSources:cloud?.files });
      const clientId = 'smart_form', opId = `smart_form_${id}`;
      const publications = record.smartFormPublications.map(item => item === current
        ? { ...current, receipts:[...current.receipts, { id, payload:input.payload }] } : item);
      let smartFormPublications;
      try { smartFormPublications = normalizeSmartFormPublications(publications, record.accessRevision ?? 0); }
      catch { failure(409, 'FORM_STORAGE_LIMIT', '项目的表单收集已达到存储上限'); }
      const actor = live.session && mcpActor(live.session,request);
      const next = commits.prepare(room,project,{now,clientId,requestId:opId,actor,recordChanges:()=>({smartFormPublications})});
      const commit = () => save(room, next, request, () => {
        const latest = authorizedForm(request, projectId, shareId);
        cloud?.assertAccess(latest);
        if (latest.actor !== live.actor || latest.actorContact?.id !== live.actorContact?.id) {
          failure(401, 'FORM_IDENTITY_CHANGED', '填写身份已改变，请重新打开表单后提交');
        }
        checkTakingResponses(latest.publication, clock());
      },live);
      if (stage) {
        await media.commitFormUploads(projectId, stage, { shareId, id, payload:input.payload }, commit, () => { room.storageError = true; });
      } else await commit();
      publishMutation(room, record, opId, clientId);
    });
  }

  async function published(request, response, projectId, shareId, submit, allowLargeBody = () => 0) {
    if (request.method !== (submit ? 'POST' : 'GET')) failure(405, 'METHOD_NOT_ALLOWED', '此表单请求方法不受支持');
    await prepareGroupAccess(request,projectId,shareId);
    const { room, publication, target, session } = authorizedForm(request, projectId, shareId);
    if (session) activity?.visit(session, request);
    if (submit && session?.mcpGrantId && session.role !== 'editor') {
      failure(403, 'READ_ONLY', '此 MCP 授权仅可阅读，提交表单需要编辑权限。');
    }
    if (!submit) {
      checkTakingResponses(publication, clock());
      return json(response, 200, describePublishedForm(target, publication));
    }
    rate(`form-submit:${request.socket.remoteAddress}`, 60);
    if (request.headers['content-type'] === SMART_FORM_UPLOAD_TYPE) {
      allowLargeBody(SMART_FORM_UPLOAD_MAX_BYTES);
      await readSmartFormUpload(request, (raw, files, chunks, finish) => {
        const input = checkedSubmission(raw);
        const live = authorizedForm(request, projectId, shareId);
        const id = hash([shareId, input.requestId]);
        const retry = live.publication.receipts.some(receipt => receipt.id === id);
        if (!retry) {
          checkStorage(room);
          checkTakingResponses(live.publication, clock());
        }
        return media.formUploadFiles(projectId, files, chunks, finish, retry, stage => {
          input.payload = hash([input.payload, stage.files.map(({ questionId, captured, asset, digest }) =>
            [questionId, captured, asset.name, asset.mime, asset.size, digest])]);
          return storeSubmission(request, response, projectId, shareId, room, input, stage);
        });
      });
    } else {
      const input = checkedSubmission(await bodyJSON(request, 1024 * 1024));
      await storeSubmission(request, response, projectId, shareId, room, input);
    }
    return json(response, 200, { submitted:true });
  }

  async function preview(request, response, projectId, shareId) {
    if (request.method !== 'POST') failure(405, 'METHOD_NOT_ALLOWED', '此表单请求方法不受支持');
    await prepareGroupAccess(request,projectId,shareId);
    const initial = authorizedForm(request, projectId, shareId);
    checkTakingResponses(initial.publication, clock());
    rate(`form-preview:${request.socket.remoteAddress}`, 120);
    const input = checkedPreview(await bodyJSON(request, 1024 * 1024));
    const live = authorizedForm(request, projectId, shareId);
    const { target, publication } = live;
    const now = clock();
    checkTakingResponses(publication, now);
    if (input.questionId) {
      const question = target.table.fields.find(field => field.id === input.questionId);
      const cloud = question?.recordLinkSettings?.wpsSource
        ? await readCloudSources(live, publishedFormCloudSources(target, publication, input), response) : undefined;
      const current = cloud ? authorizedForm(request, projectId, shareId) : live;
      cloud?.assertAccess(current);
      const time = clock();
      checkTakingResponses(current.publication, time);
      return json(response, 200, { candidates:publishedFormLinkCandidates(current.target, current.publication, input,
        new Date(time).toISOString(), current.actor, current.actorContact, cloud?.files) });
    }
    return json(response, 200, previewPublishedForm(target, publication, input, now));
  }

  return { admin, published, preview, close:() => fillTickets.clear() };
}
