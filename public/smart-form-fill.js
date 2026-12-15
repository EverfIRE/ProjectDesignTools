import { openWpsCloudRelations, openWpsLogin } from './wps-login.js';
import { bindPublishedBarcodeControls, publishedBarcodeControl } from './smart-form-barcode.js';
import { makeSmartFormSubmission, publishedAttachmentControl } from './smart-form-attachment.js';
import { SMART_FORM_OUTPUT_LIMIT } from './core/smart-form-outputs.js';
import { isSmartAttachmentMobile } from './smart-attachment-camera.js';
import { bindSmartSignatureControls, smartSignaturePreview } from './smart-document-signature-controls.js';
import { bindSmartRatingControls, smartRatingStarsMarkup, writeSmartRating } from './smart-document-rating.js';
import { SMART_RATING_MAXIMUM, SMART_TIME_FORMATS, smartDateParts } from './core/smart-document.js';
import { normalizeSmartTemporalRange, smartTemporalRangeError } from './core/smart-document-temporal-range.js';
import { controlValue, inputMarkup } from './smart-document-render.js';
import { bindSmartDatePicker } from './smart-document-date-picker.js';
import { bindSmartTimePicker } from './smart-document-time-picker.js';
import { publishedRecordLinkControl } from './smart-form-record-link.js';

const questionTypes = new Set(['text', 'longText', 'number', 'email', 'date', 'time', 'checkbox', 'select', 'multiSelect', 'barcode', 'attachment', 'signature', 'rating', 'recordLink']);
const outputTypes = new Set(['recordLink', 'lookup', 'statistic']);
const projectPattern = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/u;
const fieldPattern = /^[A-Za-z0-9_-]{1,64}$/u;
const sharePattern = /^sf_[A-Za-z0-9_-]+$/u;
const ticketPattern = /^sft_[A-Za-z0-9_-]+$/u;

function readTarget(fragment) {
  const [projectId, shareId, ticket, extra] = fragment.slice(1).split('/');
  if (extra !== undefined || !projectPattern.test(projectId) || !sharePattern.test(shareId || '') || ticket !== undefined && !ticketPattern.test(ticket)) return null;
  return { path: `/api/smart-forms/${projectId}/${shareId}`, ticket };
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function makeRequestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `formreq_${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

async function request(target, signal, action = '', body) {
  const headers = { Accept: 'application/json', 'Cache-Control': 'no-store' };
  if (target.ticket) headers.Authorization = `Bearer ${target.ticket}`;
  if (body) headers['Content-Type'] = body instanceof Blob ? body.type : 'application/json';
  const response = await fetch(`${target.path}${action}`, {
    method: body ? 'POST' : 'GET', body, headers, cache: 'no-store', mode: 'same-origin', credentials: 'same-origin', redirect: 'error', signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = typeof data?.error === 'object' && data.error ? data.error : data;
    const message = typeof error?.message === 'string' ? error.message
      : typeof data?.error === 'string' ? data.error : '暂时无法访问表单，请重试。';
    throw Object.assign(new Error(message), { status: response.status, code: error?.code });
  }
  if (!data) throw new Error('服务尚未确认操作结果。');
  return data;
}

function validSchema(schema) {
  if (typeof schema.title !== 'string' || !/^[a-f0-9]{64}$/u.test(schema.schemaRevision)
    || !Array.isArray(schema.questions) || !schema.questions.length || schema.questions.length > 100) return false;
  const ids = new Set();
  for (const question of schema.questions) {
    if (!question || typeof question.id !== 'string' || !fieldPattern.test(question.id) || ids.has(question.id)
      || typeof question.title !== 'string' || typeof question.required !== 'boolean' || !questionTypes.has(question.type)) return false;
    if (['select', 'multiSelect'].includes(question.type) && (!Array.isArray(question.options) || !question.options.every(option => typeof option === 'string'))) return false;
    if (question.type === 'attachment' && typeof question.cameraOnly !== 'boolean') return false;
    if (question.type === 'rating' && (!Number.isInteger(question.ratingMaximum)
      || question.ratingMaximum < 1 || question.ratingMaximum > SMART_RATING_MAXIMUM)) return false;
    if (question.type === 'recordLink' && (typeof question.multiple !== 'boolean' || !/^[a-f0-9]{64}$/u.test(question.sourceRevision)
      || !Array.isArray(question.inputIds) || new Set(question.inputIds).size !== question.inputIds.length
      || !question.inputIds.every(id => schema.questions.some(input => input?.id === id && input.type !== 'recordLink')))) return false;
    if (question.type === 'date' && (question.showTime !== undefined && typeof question.showTime !== 'boolean'
      || question.markRestDays !== undefined && typeof question.markRestDays !== 'boolean')) return false;
    if (question.type === 'time' && question.timeFormat !== undefined && !SMART_TIME_FORMATS.includes(question.timeFormat)) return false;
    try {
      if (question.type === 'date' && question.dateRange !== undefined) normalizeSmartTemporalRange('date', question.dateRange);
      if (question.type === 'time' && question.timeRange !== undefined) normalizeSmartTemporalRange('time', question.timeRange);
    } catch { return false; }
    ids.add(question.id);
  }
  if (schema.outputs !== undefined) {
    if (!Array.isArray(schema.outputs) || schema.outputs.length > SMART_FORM_OUTPUT_LIMIT) return false;
    const seen = new Set(ids);
    for (const output of schema.outputs) {
      if (!output || typeof output.id !== 'string' || !fieldPattern.test(output.id) || seen.has(output.id)
        || typeof output.title !== 'string' || !outputTypes.has(output.type) || !Array.isArray(output.inputIds)
        || !output.inputIds.length || new Set(output.inputIds).size !== output.inputIds.length
        || !output.inputIds.every(id => ids.has(id))) return false;
      seen.add(output.id);
    }
  }
  return true;
}

function fieldLabel(question, index, grouped) {
  const label = element(grouped ? 'legend' : 'label', 'sf-label', question.title);
  if (!grouped) label.htmlFor = `question-${index}`;
  if (question.required) {
    const mark = element('span', 'sf-required', '*');
    mark.setAttribute('aria-hidden', 'true');
    label.append(mark);
  }
  return label;
}

function describeControl(control, descriptionId) {
  if (descriptionId) control.setAttribute('aria-describedby', descriptionId);
  return control;
}

function groupedChoices(question, descriptionId) {
  const { type, id, required } = question;
  const list = element('div', 'sf-choice-list');
  const radio = type === 'checkbox';
  const options = radio ? [['是', 'true'], ['否', 'false']] : question.options.map(option => [option, option]);
  const controls = options.map(([label, value]) => {
    const item = element('label', 'sf-choice');
    const input = describeControl(element('input'), descriptionId);
    input.type = radio ? 'radio' : 'checkbox';
    input.name = id;
    input.value = value;
    input.required = radio && required;
    item.append(input, element('span', '', label));
    list.append(item);
    return input;
  });
  if (!radio && required && controls.length) {
    const validate = () => controls[0].setCustomValidity(controls.some(input => input.checked) ? '' : '请至少选择一项。');
    list.addEventListener('change', validate);
    validate();
  }
  return {
    element: list,
    read: () => {
      const chosen = controls.filter(input => input.checked).map(input => input.value);
      return radio ? (chosen.length ? chosen[0] === 'true' : undefined) : (chosen.length ? chosen : undefined);
    },
    write(value) {
      const chosen = radio ? [String(value)] : value;
      controls.forEach(input => { input.checked = chosen.includes(input.value); });
      list.dispatchEvent(new Event('change'));
    },
  };
}

function singleControl(question, index, descriptionId) {
  const { type, id, required } = question;
  const multiline = type === 'longText' || type === 'barcode';
  const control = describeControl(element(multiline ? 'textarea' : type === 'select' ? 'select' : 'input', 'sf-control'), descriptionId);
  control.name = id;
  control.id = `question-${index}`;
  control.required = required;
  if (type === 'barcode') return publishedBarcodeControl(question, control);
  if (type === 'select') {
    control.append(new Option('请选择', ''), ...question.options.map(option => new Option(option, option)));
  } else if (type === 'longText') {
    control.rows = 3;
    control.maxLength = question.maxLength || 32767;
  } else {
    control.type = type;
    if (['text', 'email'].includes(type)) control.maxLength = question.maxLength || 32767;
    if (type === 'number') control.step = 'any';
  }
  return {
    element: control,
    read() {
      if (!control.value) return undefined;
      if (type === 'number') return control.valueAsNumber;
      return control.value;
    },
    write(value) { control.value = String(value); },
  };
}

function temporalControl(question, index, descriptionId) {
  const { id, type, showTime, markRestDays, timeFormat, dateRange, timeRange } = question;
  const field = { type, title: question.title, dateFormat: { showTime, markRestDays }, timeFormat };
  const container = element('div', 'sf-temporal');
  container.innerHTML = inputMarkup(field, '');
  const input = container.querySelector('input');
  input.name = id;
  input.id = `question-${index}`;
  input.className = 'sf-control';
  input.required = question.required;
  if (type === 'time' || showTime) input.step = '1';
  const error = element('p', 'sf-temporal-error');
  error.id = `range-error-${index}`;
  error.setAttribute('role', 'alert');
  error.hidden = true;
  container.append(error);
  input.setAttribute('aria-describedby', [descriptionId, error.id].filter(Boolean).join(' '));
  const range = type === 'date' ? dateRange : timeRange;
  function read() {
    const value = controlValue(input);
    if (!value) return undefined;
    return (type === 'time' && value.length === 5 || showTime && value.length === 16) ? `${value}:00` : value;
  }
  function updateRange() {
    const message = smartTemporalRangeError(type, range, read());
    input.setCustomValidity(message);
    if (error.textContent !== message) error.textContent = message;
    error.hidden = !message;
  }
  input.addEventListener('input', updateRange);
  input.addEventListener('change', updateRange);
  return {
    element: container, read,
    write(value) {
      const date = type === 'date' ? smartDateParts(value) : null;
      input.value = date && !showTime ? date.day : String(value);
      if (date?.time) input.dataset.storedDateValue = value;
      else delete input.dataset.storedDateValue;
      updateRange();
    },
    previewValid: () => input.validity.valid,
  };
}

function signatureControl(question, descriptionId) {
  const mobile = isSmartAttachmentMobile(window) || /Android/i.test(navigator.userAgent)
    || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  const container = describeControl(element('div'), descriptionId);
  container.dataset.formSignature = question.id;
  container.tabIndex = -1;
  const cell = element('div', 'sd-signature-cell');
  cell.dataset.smartSignature = '';
  const input = element('input');
  input.type = 'hidden';
  input.dataset.signatureValue = '';
  const preview = element('span');
  preview.dataset.signaturePreview = '';
  cell.append(input, preview);
  container.append(cell);
  if (!mobile) container.append(element('p', '', '请在移动端填写签名。'));
  const binding = bindSmartSignatureControls(container, {
    canEdit: () => mobile && container.isConnected && !form.hidden && !questions.disabled,
    onError: error => showStatus(error.message, true),
  });
  function write(value) {
    input.value = value ? JSON.stringify(value) : '';
    preview.innerHTML = smartSignaturePreview(value, mobile);
  }
  write(null);
  return {
    element:container, write, read: () => input.value ? JSON.parse(input.value) : undefined,
    focus: () => (preview.querySelector('[data-signature-open]') ?? container).focus(),
    cancel:binding.close, dispose:binding.destroy,
  };
}

function ratingControl(question, descriptionId) {
  const container = element('div', 'sf-rating');
  container.dataset.formRating = question.id;
  const control = describeControl(element('div', 'sd-rating'), descriptionId);
  control.dataset.ratingControl = '';
  control.setAttribute('role', 'group');
  control.setAttribute('aria-label', question.title);
  control.setAttribute('aria-description', '未评分');
  const input = element('input');
  input.type = 'hidden';
  input.dataset.ratingValue = '';
  control.append(input);
  control.insertAdjacentHTML('beforeend', smartRatingStarsMarkup(question.ratingMaximum, ''));
  const status = element('output', 'sf-rating-score');
  const clear = element('button', '', '清除评分');
  clear.type = 'button';
  clear.dataset.formRatingClear = '';
  container.append(control, status, clear);
  const canEdit = () => !form.hidden && !questions.disabled;
  const focus = () => control.querySelector('[data-rating-star][tabindex="0"]').focus();
  const sync = () => {
    status.textContent = control.getAttribute('aria-description');
    clear.hidden = input.value === '';
  };
  control.addEventListener('input', sync);
  clear.addEventListener('click', () => { if (canEdit()) { writeSmartRating(control, ''); focus(); } });
  sync();
  return {
    element:container, focus, dispose:bindSmartRatingControls(control, { canEdit }),
    read: () => input.value === '' ? undefined : Number(input.value),
    write(value) { writeSmartRating(control, value, { notify:false }); sync(); },
  };
}

function buildQuestion(question, index) {
  const grouped = ['checkbox', 'multiSelect'].includes(question.type);
  const attachment = question.type === 'attachment';
  const signature = question.type === 'signature';
  const rating = question.type === 'rating';
  const recordLink = question.type === 'recordLink';
  const needsLegend = grouped || attachment || signature || rating || recordLink;
  const row = element(needsLegend ? 'fieldset' : 'div', 'sf-question');
  row.append(fieldLabel(question, index, needsLegend));
  const descriptionId = question.description ? `description-${index}` : '';
  if (descriptionId) {
    const description = element('p', '', question.description);
    description.id = descriptionId;
    row.append(description);
  }
  const input = attachment ? publishedAttachmentControl(question, descriptionId)
    : signature ? signatureControl(question, descriptionId)
    : rating ? ratingControl(question, descriptionId)
    : recordLink ? publishedRecordLinkControl(question, descriptionId, {
      load:loadRecordLinkCandidates, authorize:authorizeRecordLinkSource, handleError:handleRecordLinkError,
    })
    : grouped ? groupedChoices(question, descriptionId)
    : ['date', 'time'].includes(question.type) ? temporalControl(question, index, descriptionId)
    : singleControl(question, index, descriptionId);
  row.append(input.element);
  return { question, row, read:input.read, write:input.write, cancel:input.cancel, dispose:input.dispose,
    focus:input.focus, labels:input.labels,
    previewValid: input.previewValid ?? (() => input.element.validity?.valid !== false) };
}

const title = document.querySelector('[data-form-title]');
const description = document.querySelector('[data-form-description]');
const form = document.querySelector('form');
const questions = document.querySelector('[data-form-questions]');
const outputSection = document.querySelector('[data-form-outputs]');
const outputList = document.querySelector('[data-form-output-list]');
const outputRetry = document.querySelector('[data-form-output-retry]');
const oldAnswers = document.querySelector('[data-form-old-answers]');
const submitButton = document.querySelector('[data-form-submit]');
const loginButton = document.querySelector('[data-form-login]');
const refreshButton = document.querySelector('[data-form-refresh]');
const status = document.querySelector('[data-form-status]');

let target, controller, revision, attempted, busy = false, completed = false, authenticationRequired = false, needsRefresh = false, blocked = false;
let controls = [];
let outputControls = [], previewTimer, previewController, previewSignature;
const barcodeCapture = bindPublishedBarcodeControls(form.closest('.sf-sheet'), () => !form.hidden && !questions.disabled);
const datePicker = bindSmartDatePicker(form.closest('.sf-sheet'), {
  canEdit: () => !form.hidden && !questions.disabled,
});
const timePicker = bindSmartTimePicker(form.closest('.sf-sheet'), {
  canEdit: () => !form.hidden && !questions.disabled,
});

function showStatus(message = '', error = false) {
  status.textContent = message;
  status.toggleAttribute('data-error', error);
}

function setTitle(value, detail = '') {
  title.textContent = value;
  description.textContent = detail;
  description.hidden = !detail;
  document.title = `${value} · 络简`;
}

function renderState() {
  form.hidden = !revision || completed;
  form.setAttribute('aria-busy', String(busy));
  questions.disabled = busy || Boolean(attempted) || authenticationRequired || needsRefresh || blocked;
  if (questions.disabled || form.hidden) {
    barcodeCapture.dismiss();
    datePicker.dismiss();
    timePicker.dismiss();
    for (const control of controls) control.cancel?.();
    for (const control of outputControls) {
      if (control.display.dataset.state === 'loading') showOutput(control, 'idle', '等待重新读取');
    }
  }
  outputRetry.disabled = questions.disabled;
  submitButton.disabled = busy || authenticationRequired || needsRefresh || completed || blocked;
  submitButton.textContent = busy && attempted ? '正在提交…' : attempted ? '重试提交' : '提交';
  loginButton.hidden = !authenticationRequired;
  loginButton.disabled = busy;
  refreshButton.hidden = !needsRefresh || authenticationRequired;
  refreshButton.disabled = busy;
  refreshButton.textContent = revision ? '更新表单' : '重新加载';
}

function savedAnswerEntries() {
  return controls.flatMap(control => {
    const value = control.read();
    return value === undefined ? [] : [{ value, question: control.question, labels:control.labels?.() }];
  });
}

function showRemovedAnswers(entries) {
  const list = oldAnswers.querySelector('dl');
  for (const { question, value, labels } of entries) {
    const displayed = question.type === 'attachment' ? value.map(({ file }) => file.name).join('、')
      : question.type === 'signature' ? '已签名'
      : question.type === 'rating' ? `${value} 星`
      : question.type === 'recordLink' ? labels.join('、')
      : typeof value === 'boolean' ? (value ? '是' : '否') : Array.isArray(value) ? value.join('、') : String(value);
    list.append(element('dt', '', question.title), element('dd', '', displayed));
  }
  oldAnswers.hidden = !list.childElementCount;
}

function showOutput(control, state, value) {
  control.display.dataset.state = state;
  control.display.textContent = value;
}

function renderOutputs(descriptors = []) {
  outputControls = descriptors.map((output, index) => {
    const row = element('div', 'sf-output-field');
    const label = element('label', 'sf-label', output.title);
    const display = element('output', 'sf-output-value');
    display.id = `form-output-${index}`;
    display.dataset.formOutput = output.id;
    label.htmlFor = display.id;
    row.append(label, display);
    const control = { output, row, display };
    showOutput(control, 'idle', '等待填写相关题目');
    return control;
  });
  outputList.replaceChildren(...outputControls.map(control => control.row));
  outputSection.hidden = !outputControls.length;
  outputRetry.hidden = true;
}

function cancelPreview() {
  clearTimeout(previewTimer);
  previewController?.abort();
  previewTimer = previewController = previewSignature = undefined;
}

function resultText(value) {
  if (typeof value === 'string' || Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (Array.isArray(value) && value.length <= 20 && value.every(item => typeof item === 'string')) return value.join('、');
  if (value == null) return '';
  throw Error('关联结果格式无效');
}

function queuePreview() {
  if (!outputControls.length || !target || !revision || busy || attempted || completed || authenticationRequired || needsRefresh || blocked) return;
  const dependencyIds = new Set(outputControls.flatMap(control => control.output.inputIds));
  const available = new Map();
  for (const control of controls) {
    const { id } = control.question;
    if (!dependencyIds.has(id) || !control.previewValid()) continue;
    const value = control.read();
    if (typeof value === 'boolean' || Number.isFinite(value) || typeof value === 'string' && value.trim()
      || Array.isArray(value) && value.length) available.set(id, value);
  }
  const ready = outputControls.filter(control => control.output.inputIds.every(id => available.has(id)));
  const readyIds = new Set(ready.flatMap(control => control.output.inputIds));
  const values = Object.fromEntries([...available].filter(([id]) => readyIds.has(id)));
  const signature = JSON.stringify(values);
  if (signature === previewSignature) return;
  cancelPreview();
  previewSignature = signature;
  outputRetry.hidden = true;
  const readySet = new Set(ready);
  for (const control of outputControls) {
    if (readySet.has(control)) showOutput(control, 'loading', '正在读取…');
    else showOutput(control, 'idle', '等待填写相关题目');
  }
  if (!ready.length) return;

  const current = previewController = new AbortController();
  const requestTarget = target;
  const body = JSON.stringify({ schemaRevision: revision, values });
  previewTimer = setTimeout(async () => {
    try {
      const data = await request(requestTarget, current.signal, '/preview', body);
      if (current.signal.aborted) return;
      if (!data.outputs || typeof data.outputs !== 'object' || Array.isArray(data.outputs)) throw Error('关联结果格式无效');
      for (const control of ready) {
        const { id } = control.output;
        const text = resultText(Object.hasOwn(data.outputs, id) ? data.outputs[id] : null);
        showOutput(control, text ? 'ready' : 'missing', text || '暂无结果');
      }
    } catch (error) {
      if (current.signal.aborted) return;
      for (const control of ready) showOutput(control, 'error', '暂时无法读取结果');
      if (requiresWpsLogin(error)) {
        authenticationRequired = true;
        showStatus('请登录 WPS 后继续填写。原回答会保留。', true);
      } else if (error.code === 'FORM_SCHEMA_CHANGED') {
        needsRefresh = true;
        showStatus('表单已更新。更新表单后可核对已填写的回答。', true);
      } else if (!blockUnavailableForm(error)) outputRetry.hidden = false;
      renderState();
    }
  }, 240);
}

function renderSchema(schema, previous) {
  setTitle(schema.title, schema.description);
  revision = schema.schemaRevision;
  for (const control of controls) control.dispose?.();
  controls = schema.questions.map(buildQuestion);
  questions.replaceChildren(...controls.map(control => control.row));
  renderOutputs(schema.outputs);
  const removed = [];
  const byId = new Map(controls.map(control => [control.question.id, control]));
  for (const entry of previous) {
    const control = byId.get(entry.question.id);
    const question = control?.question;
    if (!question || question.type !== entry.question.type || Boolean(question.showTime) !== Boolean(entry.question.showTime)
      || question.type === 'attachment' && question.cameraOnly !== entry.question.cameraOnly
      || question.type === 'rating' && entry.value > question.ratingMaximum
      || question.type === 'recordLink' && question.sourceRevision !== entry.question.sourceRevision
      || question.options && (Array.isArray(entry.value) ? !entry.value.every(item => question.options.includes(item)) : !question.options.includes(entry.value))) {
      removed.push(entry);
      continue;
    }
    control.write(entry.value, entry.labels);
  }
  showRemovedAnswers(removed);
}

function requiresWpsLogin(error) {
  return error.status === 401 && error.code === 'WPS_LOGIN_REQUIRED' && !target.ticket;
}

function blockUnavailableForm(error) {
  if (![401, 403, 404, 410].includes(error.status)) return false;
  attempted = null;
  needsRefresh = authenticationRequired = false;
  blocked = true;
  setTitle('表单不可用');
  const message = error.status === 401 && target.ticket && error.code !== 'FORM_TICKET_REQUIRED'
    ? '填写授权失效，请从所属项目重新打开表单。' : error.message;
  showStatus(message, true);
  return true;
}

async function loadRecordLinkCandidates(question, signal) {
  const inputs = new Set(question.inputIds);
  const values = Object.fromEntries(savedAnswerEntries().filter(entry => inputs.has(entry.question.id))
    .map(entry => [entry.question.id, entry.value]));
  const data = await request(target, signal, '/preview', JSON.stringify({ schemaRevision:revision, questionId:question.id, values }));
  if (!data.candidates) throw Error('关联候选格式无效');
  return data.candidates;
}

async function authorizeRecordLinkSource(question, signal, code) {
  if (code === 'FORM_WPS_SOURCE_LOGIN') {
    await openWpsLogin({ signal });
    return loadRecordLinkCandidates(question, signal);
  }
  let candidates;
  await openWpsCloudRelations({ signal, readStatus:async () => {
    candidates = await loadRecordLinkCandidates(question, signal);
    return { available:true, authorized:true };
  } });
  return candidates;
}

function handleRecordLinkError(error) {
  if (error.code?.startsWith('FORM_WPS_SOURCE_')) return false;
  if (requiresWpsLogin(error)) {
    authenticationRequired = true;
    showStatus('请登录 WPS 后继续填写。原回答会保留。', true);
  } else if (error.code === 'FORM_SCHEMA_CHANGED' || error.code === 'FORM_LINKS_REQUIRE_APPROVAL') {
    needsRefresh = true;
    showStatus(error.message, true);
  } else if (!blockUnavailableForm(error)) return false;
  renderState();
  return true;
}

async function load() {
  if (busy || !target) return;
  cancelPreview();
  const current = controller;
  const previous = savedAnswerEntries();
  busy = true;
  renderState();
  showStatus('正在加载表单…');
  try {
    const schema = await request(target, current.signal);
    if (current.signal.aborted) return;
    if (!validSchema(schema)) throw new Error('表单配置无效。请联系发布者。');
    authenticationRequired = needsRefresh = blocked = false;
    renderSchema(schema, previous);
    showStatus(previous.length ? '表单已更新，请核对内容后提交。' : '');
  } catch (error) {
    if (current.signal.aborted) return;
    if (requiresWpsLogin(error)) {
      authenticationRequired = true;
      showStatus('请先登录 WPS，再填写此表单。', true);
    } else if (!blockUnavailableForm(error)) {
      needsRefresh = true;
      showStatus(error.status ? error.message : '无法加载表单，请重试。', true);
    }
  } finally {
    if (!current.signal.aborted) { busy = false; renderState(); queuePreview(); }
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || !target || !revision || completed || authenticationRequired || needsRefresh || blocked) return;
  const current = controller;
  if (!attempted) {
    const missing = controls.find(control => ['attachment', 'signature', 'rating', 'recordLink'].includes(control.question.type)
      && control.question.required && control.read() === undefined);
    if (missing) {
      showStatus(`请填写「${missing.question.title}」。`, true);
      missing.focus();
      return;
    }
    try { attempted = makeSmartFormSubmission(makeRequestId(), revision, savedAnswerEntries()); }
    catch (error) { showStatus(error.message, true); return; }
  }
  cancelPreview();
  busy = true;
  renderState();
  showStatus('正在提交表单…');
  try {
    const data = await request(target, current.signal, '/submissions', attempted);
    if (current.signal.aborted) return;
    if (data.submitted !== true) throw new Error('服务尚未确认操作结果。');
    completed = true;
    attempted = null;
    for (const control of controls) control.dispose?.();
    questions.replaceChildren();
    renderOutputs();
    oldAnswers.querySelector('dl').replaceChildren();
    controls = [];
    setTitle('提交成功');
    showStatus('你的回答已提交。');
    title.focus();
  } catch (error) {
    if (current.signal.aborted) return;
    if (error.code?.startsWith('FORM_WPS_SOURCE_')) {
      attempted = null;
      showStatus(error.message, true);
    } else if (requiresWpsLogin(error)) {
      authenticationRequired = true;
      showStatus('登录已失效。请登录 WPS 后重试提交，原回答会保留。', true);
    } else if (blockUnavailableForm(error)) {
      return;
    } else if (error.code === 'FORM_SCHEMA_CHANGED') {
      attempted = null;
      needsRefresh = true;
      showStatus('表单已更新。更新表单后可核对已填写的回答。', true);
    } else if (error.code === 'IDEMPOTENCY_CONFLICT') {
      blocked = true;
      attempted = null;
      showStatus('此提交与服务器已有记录冲突。请联系表单发布者确认提交结果，回答仍保留在当前页面。', true);
    } else if (!error.status || error.status >= 500 || [408, 429].includes(error.status)) {
      showStatus('尚未确认提交结果。点击「重试提交」可核对并重试本次提交。', true);
    } else {
      attempted = null;
      showStatus(error.message, true);
    }
  } finally {
    if (!current.signal.aborted) { busy = false; renderState(); queuePreview(); }
  }
});

loginButton.addEventListener('click', async () => {
  if (!target || busy || !authenticationRequired) return;
  const current = controller;
  busy = true;
  renderState();
  showStatus('正在等待 WPS 登录…');
  try {
    await openWpsLogin({ signal: current.signal });
    if (current.signal.aborted) return;
    busy = authenticationRequired = false;
    if (attempted) {
      showStatus('已登录 WPS，请核对回答并重试提交。');
      renderState();
    } else await load();
  } catch (error) {
    if (current.signal.aborted) return;
    busy = false;
    showStatus(error.message, true);
    renderState();
  }
});

refreshButton.addEventListener('click', load);
questions.addEventListener('input', event => { if (!event.isComposing) queuePreview(); });
questions.addEventListener('compositionend', queuePreview);
questions.addEventListener('change', queuePreview);
outputRetry.addEventListener('click', () => { previewSignature = undefined; queuePreview(); });

function reset() {
  cancelPreview();
  controller?.abort();
  controller = new AbortController();
  target = readTarget(location.hash);
  attempted = revision = null;
  authenticationRequired = needsRefresh = blocked = completed = busy = false;
  for (const control of controls) control.dispose?.();
  controls = [];
  renderOutputs();
  questions.replaceChildren();
  oldAnswers.querySelector('dl').replaceChildren();
  oldAnswers.hidden = true;
  setTitle(target ? '表单' : '表单链接无效');
  renderState();
  if (target) void load();
  else showStatus('请向表单发布者获取有效链接。', true);
}

window.addEventListener('hashchange', reset);
window.addEventListener('pagehide', event => {
  cancelPreview();
  for (const control of controls) {
    if (event.persisted) control.cancel?.();
    else control.dispose?.();
  }
  for (const capture of [barcodeCapture, datePicker, timePicker]) {
    if (event.persisted) capture.dismiss();
    else capture.destroy();
  }
});
window.addEventListener('pageshow', event => { if (event.persisted) queuePreview(); });
reset();
