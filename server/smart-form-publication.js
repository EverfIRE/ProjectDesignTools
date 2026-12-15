import { createHash } from 'node:crypto';
import { applyOperations } from '../public/core/operations.js';
import { applySmartDocumentOperations, coerceSmartValue, SMART_DOCUMENT_LIMITS, SMART_RATING_MAXIMUM, validateSmartRecord } from '../public/core/smart-document.js';
import { formatSmartValue, projectSmartFormRelations } from '../public/core/smart-document-query.js';
import { publishedFormOutputBindings, SMART_FORM_OUTPUT_LIMIT } from '../public/core/smart-form-outputs.js';
import { smartAddressPresetDefault } from '../public/core/smart-document-address.js';
import { prepareSmartAttachmentWatermark } from '../public/core/smart-document-attachment-watermark.js';
import { loadManualCloudLink, manualLinkBindings, manualLinkRecords, publicLinkField, publicLinkRecords } from './smart-form-manual-links.js';

const questionTypes = new Set(['text', 'longText', 'number', 'email', 'date', 'time', 'checkbox', 'select', 'multiSelect', 'barcode', 'attachment', 'signature', 'rating']);
const choiceTypes = new Set(['select', 'multiSelect']);
const selectableQuestion = field => field && questionTypes.has(field.type) && !field.choiceReference
  && !(field.type === 'barcode' && field.barcodeScanOnly)
  && (!choiceTypes.has(field.type) || field.options?.length > 0);
const linkFilterInput = field => selectableQuestion(field) && field.type !== 'attachment';
const plainObject = value => value !== null && typeof value === 'object'
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function formFailure(status, code, message) {
  throw Object.assign(new Error(message), { status, code });
}

function invalidConfiguration() {
  formFailure(422, 'FORM_INVALID_CONFIG', '表单题目配置无法使用，请联系发布者');
}

function invalidAnswer(message = '填写内容未通过校验，请检查后重试') {
  formFailure(422, 'FORM_INVALID_ANSWER', message);
}

export function formTarget(project, { resourceId, tableId, viewId } = {}) {
  const resource = project.resources?.find(item => item.id === resourceId && item.type === 'smartTable');
  const table = resource?.smartTable.tables.find(item => item.id === tableId);
  const view = table?.views.find(item => item.id === viewId && item.type === 'form');
  if (!view) formFailure(404, 'FORM_NOT_FOUND', '表单不存在或不可用');
  return { project, resource, table, view };
}

function idSet(value) {
  if (!Array.isArray(value) || value.length > SMART_DOCUMENT_LIMITS.fields
      || value.some(id => typeof id !== 'string') || new Set(value).size !== value.length) invalidConfiguration();
  return new Set(value);
}

export function formQuestionSpec(target, { questionIds, requiredIds = [] } = {}, manualLinks = new Map()) {
  const { table, view } = target;
  const fields = new Map(table.fields.map(field => [field.id, field]));
  const hidden = new Set(view.options.hiddenFieldIds ?? []);
  let ids = questionIds;
  if (ids === undefined) {
    // Field order matches the editor's form view without projecting any records.
    ids = [...new Set([...(view.options.fieldOrder ?? []), ...fields.keys()])].filter(id => {
      const field = fields.get(id);
      return !hidden.has(id) && selectableQuestion(field) && !choiceTypes.has(field.type);
    });
  }
  const included = idSet(ids);
  const required = idSet(requiredIds);
  if (!included.size || [...required].some(id => !included.has(id))) invalidConfiguration();
  return ids.map(id => {
    const field = fields.get(id);
    const link = manualLinks.get(id);
    if (hidden.has(id) || !selectableQuestion(field) && !link) invalidConfiguration();
    const { title, type, description } = field;
    return { id, title, type, required: field.required === true || required.has(id),
      ...(link ? { multiple:field.recordLinkSettings.multiple !== false, inputIds:link.inputIds, sourceRevision:hash(link.approval) } : {}),
      ...(description ? { description } : {}),
      ...(choiceTypes.has(type) ? { options: [...(field.options ?? [])] } : {}),
      ...(type === 'attachment' ? { cameraOnly:field.attachmentSettings?.cameraOnly === true } : {}),
      ...(type === 'rating' ? { ratingMaximum:field.ratingMaximum ?? SMART_RATING_MAXIMUM } : {}),
      ...(type === 'date' ? {
        showTime: field.dateFormat?.showTime === true,
        ...(field.dateFormat?.markRestDays ? { markRestDays: true } : {}),
        ...(field.dateRange ? { dateRange: field.dateRange } : {}),
      } : {}),
      ...(type === 'time' ? {
        ...(field.timeFormat ? { timeFormat: field.timeFormat } : {}),
        ...(field.timeRange ? { timeRange: field.timeRange } : {}),
      } : {}) };
  });
}

function publicationText(value, limit, required = false) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > limit || required && !value.trim()) invalidConfiguration();
  return value.trim();
}

function checkRecordRequirements(table, questions) {
  const selected = new Set(questions.map(question => question.id));
  const excluded = table.fields.filter(field => !selected.has(field.id));
  const values = {};
  for (const field of excluded) {
    // A default reciprocal link would update existing records through record:add.
    if (field.recordLinkSettings?.reciprocalFieldId && field.defaultValue?.length) invalidConfiguration();
    if (field.choiceReference || field.contactDefault === 'recordCreator' || field.dateDefault === 'recordCreated') continue;
    const defaultValue = field.defaultValue ?? (field.type === 'address' ? smartAddressPresetDefault(field.addressSettings) : null);
    if (defaultValue != null) values[field.id] = defaultValue;
  }
  const fields = excluded.filter(field => field.dateDefault !== 'recordCreated' && field.contactDefault !== 'recordCreator');
  if (validateSmartRecord({ ...table, records: [], fields }, values, { requireAll: true }).length) invalidConfiguration();
}

function selectOutputs(target, ids, questionIds) {
  if (!Array.isArray(ids) || ids.length > SMART_FORM_OUTPUT_LIMIT || new Set(ids).size !== ids.length) return null;
  if (!ids.length) return [];
  const candidates = publishedFormOutputBindings(target.resource.smartTable, target.table, target.view, questionIds, ids);
  const byId = new Map(candidates.map(binding => [binding.field.id, binding]));
  const selected = ids.map(id => byId.get(id));
  return selected.every(Boolean) ? selected : null;
}

function outputBindingsRevision(bindings) {
  return hash(bindings.map(binding => binding.approval));
}

function approvedOutputs(target, publication, questionIds) {
  if (!publication.outputBindingsRevision) return [];
  const candidates = selectOutputs(target, publication.outputFieldIds, questionIds);
  return candidates && outputBindingsRevision(candidates) === publication.outputBindingsRevision ? candidates : [];
}

export function reviewPublishedFormOutputs(target, publication) {
  const { resource, table, view } = target;
  const hidden = new Set(view.options.hiddenFieldIds ?? []);
  const questionIds = table.fields.filter(field => !hidden.has(field.id) && selectableQuestion(field)).map(field => field.id);
  const bindings = publishedFormOutputBindings(resource.smartTable, table, view, questionIds);
  return {
    ...(bindings.length ? {
      outputOptions:bindings.map(({ field, inputIds, target:source, valueField }) => ({
        id:field.id, title:field.title, type:field.type, inputIds, sourceTableTitle:source.title, sourceFieldTitle:valueField.title,
      })),
      outputsConfigRevision:outputBindingsRevision(bindings),
    } : {}),
    ...(publication?.outputBindingsRevision && !approvedOutputs(target, publication, publication.questionIds).length
      ? { outputsRequireApproval:true } : {}),
  };
}

export function approvePublishedFormOutputs(target, publication) {
  if (!publication.outputFieldIds?.length) return undefined;
  const questions = formQuestionSpec(target, publication, selectedManualLinks(target, publication));
  const outputs = selectOutputs(target, publication.outputFieldIds, questions.map(question => question.id));
  if (!outputs) invalidConfiguration();
  return outputBindingsRevision(outputs);
}

function selectedManualLinks(target, publication) {
  const selectedIds = new Set(publication.questionIds ?? []);
  if (!target.table.fields.some(field => field.type === 'recordLink' && selectedIds.has(field.id))) return new Map();
  const available = new Map(manualLinkBindings(target, linkFilterInput).map(binding => [binding.field.id, binding]));
  const selected = new Map();
  const fields = new Map(target.table.fields.map(field => [field.id, field]));
  for (const id of selectedIds) {
    if (fields.get(id)?.type !== 'recordLink') continue;
    const binding = available.get(id);
    if (!binding || binding.inputIds.some(input => !selectedIds.has(input))) invalidConfiguration();
    selected.set(id, binding);
  }
  return selected;
}

const linkBindingsRevision = links => hash([...links.values()].map(binding => binding.approval));

export function approvePublishedFormLinks(target, publication) {
  const links = selectedManualLinks(target, publication);
  return links.size ? linkBindingsRevision(links) : undefined;
}

export function reviewPublishedFormLinks(target, publication) {
  const bindings = manualLinkBindings(target, linkFilterInput);
  const linkOptions = bindings.map(({ field, file, source, sourceView, columns, inputIds, cloudSource }) => cloudSource
    ? { id:field.id, cloudSource:true, inputIds } : {
    id:field.id, sourceTableTitle:source.title, sourceViewTitle:sourceView?.title,
    ...(field.recordLinkSettings.sourceResourceId ? { sourceFileTitle:file.name } : {}),
    columnTitles:columns.map(column => column.title), inputIds,
  });
  let linksRequireApproval = false;
  if (publication?.linkBindingsRevision) {
    try { linksRequireApproval = approvePublishedFormLinks(target, publication) !== publication.linkBindingsRevision; }
    catch (error) { if (error.code !== 'FORM_INVALID_CONFIG') throw error; linksRequireApproval = true; }
  }
  return { ...(bindings.length ? { linkOptions, linksConfigRevision:hash(bindings.map(binding => binding.approval)) } : {}),
    ...(linksRequireApproval ? { linksRequireApproval } : {}) };
}

function describeForm(target, publication) {
  const links = selectedManualLinks(target, publication);
  if (links.size && linkBindingsRevision(links) !== publication.linkBindingsRevision) {
    formFailure(409, 'FORM_LINKS_REQUIRE_APPROVAL', '关联题的来源设置已改变，请联系发布者重新确认');
  }
  const questions = formQuestionSpec(target, publication, links);
  checkRecordRequirements(target.table, questions);
  const title = publicationText(publication.title, SMART_DOCUMENT_LIMITS.title, true) ?? target.view.title;
  const description = publicationText(publication.description, SMART_DOCUMENT_LIMITS.text);
  const fields = new Map(target.table.fields.map(field => [field.id, field]));
  const inputRules = questions.map(({ id }) => {
    const { unique, maxLength, textLengthLimit, numericRange, dateRange, timeRange, attachmentSettings } = fields.get(id);
    return { unique, maxLength, textLengthLimit, numericRange, dateRange, timeRange, watermark:attachmentSettings?.watermark };
  });
  const approval = publication.outputBindingsRevision;
  const bindings = approvedOutputs(target, publication, questions.map(question => question.id));
  const outputs = bindings.map(({ field, inputIds }) => ({ id:field.id, title:field.title, type:field.type, inputIds }));
  const model = { title, ...(description ? { description } : {}), questions, ...(outputs.length ? { outputs } : {}) };
  const schemaRevision = hash([model, inputRules, ...(outputs.length ? [approval] : []),
    ...(links.size ? [publication.linkBindingsRevision] : [])]);
  return { descriptor:{ ...model, schemaRevision }, bindings, links };
}

export function describePublishedForm(target, publication = {}) {
  return describeForm(target, publication).descriptor;
}

function answerValue(question, field, raw) {
  const arrayAnswer = question.type === 'multiSelect' || question.type === 'recordLink';
  if (raw == null || typeof raw === 'string' && !raw.trim() || Array.isArray(raw) && !raw.length && arrayAnswer) {
    if (question.required) invalidAnswer(`请填写「${question.title}」`);
    return null;
  }
  const validType = question.type === 'checkbox' ? typeof raw === 'boolean'
    : arrayAnswer ? Array.isArray(raw) && raw.every(value => typeof value === 'string')
    : question.type === 'signature' ? plainObject(raw)
    : question.type === 'rating' ? Number.isInteger(raw)
    : question.type === 'number' ? typeof raw === 'string' || Number.isFinite(raw)
    : typeof raw === 'string';
  if (!validType) invalidAnswer(`「${question.title}」的填写格式无效`);
  if (question.type === 'recordLink' && (raw.length > (question.multiple ? SMART_DOCUMENT_LIMITS.options : 1)
      || new Set(raw).size !== raw.length)) invalidAnswer(`「${question.title}」的关联数量无效`);
  const value = question.type === 'time' && /^\d{2}:\d{2}$/u.test(raw) ? `${raw}:00` : raw;
  let result;
  try { result = coerceSmartValue(field, value); }
  catch { invalidAnswer(`「${question.title}」的填写内容无效`); }
  return result;
}

const boundedText = (value, length) => value.slice(0, length).toWellFormed();

function publishedLinkInput(target, publication, input) {
  const { descriptor, links } = describeForm(target, publication);
  if (input.schemaRevision !== descriptor.schemaRevision) formFailure(409, 'FORM_SCHEMA_CHANGED', '表单题目已更新，请重新打开后填写');
  const binding = links.get(input.questionId);
  if (!binding || !plainObject(input.values) || Object.keys(input.values).some(id => !binding.inputIds.includes(id))) invalidAnswer();
  const fields = new Map(target.table.fields.map(field => [field.id, field]));
  const questions = new Map(descriptor.questions.map(question => [question.id, question]));
  const values = Object.fromEntries(Object.entries(input.values).map(([id, value]) =>
    [id, answerValue({ ...questions.get(id), required:false }, fields.get(id), value)]));
  return { binding, values };
}

export function publishedFormCloudSources(target, publication, input) {
  let bindings;
  if (input.questionId) bindings = [publishedLinkInput(target, publication, input).binding];
  else {
    const { descriptor, links } = describeForm(target, publication);
    if (input.schemaRevision !== descriptor.schemaRevision) formFailure(409, 'FORM_SCHEMA_CHANGED', '表单题目已更新，请重新打开后提交');
    if (Object.keys(input.values).some(id => !descriptor.questions.some(question => question.id === id && question.type !== 'attachment'))) {
      invalidAnswer('填写内容包含未发布的题目或无效的附件');
    }
    bindings = descriptor.questions.flatMap(question => {
      const binding = links.get(question.id);
      if (!binding?.cloudSource || !Object.hasOwn(input.values, question.id)) return [];
      return answerValue(question, binding.field, input.values[question.id])?.length ? [binding] : [];
    });
  }
  return new Map(bindings.filter(binding => binding.cloudSource)
    .map(({ field, cloudSource }) => [field.recordLinkSettings.sourceResourceId, cloudSource]));
}

function resolveManualLink(binding, cloudSources) {
  if (!binding.cloudSource) return binding;
  const resolved = loadManualCloudLink(binding, cloudSources);
  if (!resolved) formFailure(409, 'FORM_WPS_SOURCE_CHANGED', 'WPS 关联来源的表或视图已改变，请联系表单发布者');
  return resolved;
}

export function publishedFormLinkCandidates(target, publication, input, now, actor, actorContact, cloudSources) {
  const link = publishedLinkInput(target, publication, input);
  const binding = resolveManualLink(link.binding, cloudSources);
  const { values } = link;
  const records = manualLinkRecords(target.resource.smartTable, target.table, binding, values, { actor, actorContact, now });
  const projection = { fields:binding.columns.map(field => publicLinkField(field, records)), records:publicLinkRecords(binding, records) };
  if (Buffer.byteLength(JSON.stringify(projection)) > 4 * 1024 * 1024) {
    formFailure(422, 'FORM_LINKS_TOO_LARGE', '可选记录过多，请联系发布者缩小关联范围');
  }
  return projection;
}

function outputValue({ field, valueField }, projection) {
  if (field.type === 'recordLink') return projection.matches.slice(0, 20)
    .map(record => boundedText(formatSmartValue(valueField, record.values[valueField.id]).trim() || '未命名记录', 256));
  const value = projection.values[field.id];
  if (Array.isArray(value)) return value.length ? value.slice(0, 20)
    .map(item => boundedText(formatSmartValue(valueField, item), 256)) : null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  return typeof value === 'string' && value ? boundedText(formatSmartValue(field, value), 1024) : null;
}

export function previewPublishedForm(target, publication, input, now) {
  const { descriptor, bindings } = describeForm(target, publication);
  if (input.schemaRevision !== descriptor.schemaRevision) formFailure(409, 'FORM_SCHEMA_CHANGED', '表单题目已更新，请重新打开后填写');
  if (!plainObject(input.values)) invalidAnswer();
  const fields = new Map(target.table.fields.map(field => [field.id, field]));
  const allowed = new Set(bindings.flatMap(binding => binding.inputIds));
  const entries = Object.entries(input.values);
  if (entries.some(([id]) => !allowed.has(id))) invalidAnswer('填写内容包含未发布的匹配题目');
  const questions = new Map(descriptor.questions.map(question => [question.id, question]));
  const completed = entries.map(([id, raw]) => [id, answerValue({ ...questions.get(id), required:false }, fields.get(id), raw)])
    .filter(([, value]) => value != null);
  const values = Object.fromEntries(completed);
  if (validateSmartRecord({ ...target.table, records:[], fields:completed.map(([id]) => fields.get(id)) }, values).length) invalidAnswer();
  const outputs = Object.fromEntries(bindings.map(binding => [binding.field.id, null]));
  const groups = new Map();
  for (const binding of bindings) {
    if (!binding.inputIds.every(id => values[id] != null)) continue;
    if (!groups.has(binding.relation.id)) groups.set(binding.relation.id, []);
    groups.get(binding.relation.id).push(binding);
  }
  const projected = projectSmartFormRelations(target.resource.smartTable, target.table, groups, values, now);
  if (!projected) formFailure(422, 'FORM_PREVIEW_TOO_LARGE', '关联范围过大，暂时无法预览');
  for (const [id, result] of projected) for (const binding of groups.get(id)) outputs[binding.field.id] = outputValue(binding, result);
  return { outputs };
}

export function appendPublishedRecord(project, target, publication, input, { actor, actorContact, now, recordId, uploadedFiles = [], cloudSources } = {}) {
  const liveTarget = formTarget(project, { resourceId: target.resource.id, tableId: target.table.id, viewId: target.view.id });
  const { resource, table } = liveTarget;
  const { descriptor:{ questions, schemaRevision }, links } = describeForm(liveTarget, publication);
  if (input?.schemaRevision !== schemaRevision) formFailure(409, 'FORM_SCHEMA_CHANGED', '表单题目已更新，请重新打开后提交');
  if (!plainObject(input.values)) invalidAnswer();
  const questionById = new Map(questions.map(question => [question.id, question]));
  if (Object.keys(input.values).some(id => !questionById.has(id) || questionById.get(id).type === 'attachment')) {
    invalidAnswer('填写内容包含未发布的题目或无效的附件');
  }
  const attachments = new Map();
  for (const { questionId, captured, asset } of uploadedFiles) {
    const question = questionById.get(questionId);
    if (question?.type !== 'attachment') invalidAnswer('填写内容包含未发布的附件题');
    if (question.cameraOnly && asset.mime.startsWith('image/') && (!captured || asset.mime !== 'image/jpeg')) {
      invalidAnswer(`「${question.title}」的图片须通过移动端拍摄上传`);
    }
    if (!attachments.has(questionId)) attachments.set(questionId, []);
    const { id, ...file } = asset;
    attachments.get(questionId).push(file);
  }
  const fieldById = new Map(table.fields.map(field => [field.id, field]));
  const values = Object.fromEntries(questions.flatMap(question => {
    if (question.type === 'attachment') {
      const files = attachments.get(question.id);
      if (question.required && !files?.length) invalidAnswer(`请填写「${question.title}」`);
      return files ? [[question.id, files]] : [];
    }
    if (!question.required && question.type !== 'recordLink' && !Object.hasOwn(input.values, question.id)) return [];
    return [[question.id, answerValue(question, fieldById.get(question.id), input.values[question.id])]];
  }));
  if (validateSmartRecord({ ...table, fields: questions.map(question => fieldById.get(question.id)) }, values).length) invalidAnswer();
  for (const [id, link] of links) {
    if (!values[id]?.length) continue;
    const binding = resolveManualLink(link, cloudSources);
    const records = manualLinkRecords(resource.smartTable, table, binding, values, { actor, actorContact, now });
    const available = new Set(records.map(record => record.id));
    const title = binding.field.title;
    if (values[id].some(recordId => !available.has(recordId))) invalidAnswer(`「${title}」的关联记录已不可选，请重新选择`);
  }

  let document;
  try {
    for (const [id, files] of attachments) {
      if (!files.some(file => file.mime.startsWith('image/'))) continue;
      const watermark = prepareSmartAttachmentWatermark(resource.smartTable, table, fieldById.get(id), {
        rawValues:values, actor, actorContact, now,
      });
      if (watermark) values[id] = files.map(watermark);
    }
    document = applySmartDocumentOperations(resource.smartTable, [{ type: 'record:add', tableId: table.id,
      record: { ...(recordId === undefined ? {} : { id: recordId }), values } }], { actor, actorContact, now });
  } catch {
    invalidAnswer();
  }
  const updated = document.tables.find(item => item.id === table.id);
  const record = updated.records.at(-1);
  if (validateSmartRecord(updated, record.values, { recordId: record.id, requireAll: true }).length) invalidConfiguration();
  let next;
  try {
    next = applyOperations(project, [{ kind: 'resource:update', resourceId: resource.id,
      patch: { smartTable: document }, expected: { smartTable: resource.smartTable } }], {actor,compact:true});
  } catch {
    formFailure(409, 'FORM_WRITE_UNAVAILABLE', '表单当前无法保存，请联系发布者');
  }
  return { project: next, recordId: record.id };
}
