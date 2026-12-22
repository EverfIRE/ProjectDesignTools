import { normalizeWpsAvatarUrl } from './core/wps-identity.js';
import { renderTaskFlow } from './smart-document-flow.js';
import { projectSmartRecords, projectSmartTable, formatSmartValue, smartRecordMetadataValue, formatSmartPerson, hasSmartDisplayFormat, isSmartPersonMetadataField, matchesSmartCondition, matchesSmartViewCondition, smartFormulaIssueLabel, smartKanbanGroupField, smartUnavailableRelationLabel } from './core/smart-document-query.js';
import { isAutomaticRecordLink, isRetiredSmartField, normalizeSmartPerson, recordLinkTableId, SMART_DOCUMENT_LIMITS, SMART_RATING_MAXIMUM, SMART_PHONE_LENGTH } from './core/smart-document.js';
import { resolveSmartRelationTarget } from './core/smart-document-relation-sources.js';
import { smartDateParts, smartDateTimeInShanghai } from './core/smart-document.js';
import { plainSmartRichText } from './core/smart-document-rich-text.js';
import { isSmartAttachmentList, readSmartAttachmentInput } from './core/smart-document-attachment.js';
import { isInlineProjectAsset, projectAssetMime, projectAssetPdfPreviewUrl } from './core/project-asset-types.js';
import { renderedMediaURL } from './local-media.js';
import { smartHyperlinkAddress, smartHyperlinkHref, smartHyperlinkLabel } from './core/smart-document-hyperlink.js';
import { smartCascadeText } from './core/smart-document-cascade.js';
import { canClearSmartCell, readSmartRichTextInput, smartFieldSourceDeleted, smartFieldSourceDeletedMessage, smartReadOnlyTypes } from './smart-document-editor-state.js';
import { smartInvoiceOutputType } from './core/smart-document-invoice.js';
import { smartOcrOutputType } from './core/smart-document-ocr.js';
import { smartExtractionOutputType } from './core/smart-document-extraction.js';
import { smartRecordHierarchy } from './smart-document-hierarchy.js';
import { smartEmailHref } from './smart-document-email.js';
import { smartSignaturePreview } from './smart-document-signature-controls.js';
import { smartAddressPresetDefault, smartAddressText } from './core/smart-document-address.js';
import { normalizePageLinks } from './core/smart-document-page-link.js';
import { smartDepartmentLabel } from './core/smart-document-department.js';
import { isSmartLookupField } from './core/smart-document-lookup.js';
import { smartAutomationScheduledDate } from './core/smart-document-automation.js';
import { smartAutomationUnavailableFields } from './core/smart-document-automation-events.js';
import { readSmartContacts, wpsContactId } from './smart-document-contact-actor.js';
import { resolveSmartButtonLink, smartButtonEnabled } from './core/smart-document-button.js';
import { SMART_ID_CARD_LENGTH } from './core/smart-document-id-card.js';
import { parseSmartProgressValue, SMART_PROGRESS_DEFAULT_RANGE, smartProgressFill } from './core/smart-document-progress.js';
import { smartRatingStarsMarkup } from './smart-document-rating.js';
import { SMART_CONSTELLATION_SYMBOLS, SMART_ZODIAC_AVATAR_LABELS } from './core/smart-document-date-parse.js';
import { icon } from './icons.js';

const maxGridColumnWidth = 1200;
const minGridLinkTagWidth = 24;
const maxGridLinkTags = Math.ceil(maxGridColumnWidth / minGridLinkTagWidth);

import {esc} from './core/escape-html.js';
export {esc};
export const fieldIcons = { text: 'Aa', longText: '¶', richText: '▤', attachment: '▧', number: '#', currency: '¥', percent: '%', progress: '◔', rating: '☆', barcode: '▥', address: '址', signature: '✑', button: '▰', date: '▦', time:'◷', contact:'人', recordLink: '↪', pageLink: '⌁', lookup: '⌕', parentRecord: '↰', numbering: '№', checkbox: '☑', select: '●', multiSelect: '≡', cascade: '⌘', url: '↗', email: '@', formula: 'ƒ', createdAt: '◷', updatedAt: '◷', createdBy: '人', updatedBy: '人' };
fieldIcons.statistic = 'Σ';
fieldIcons.phone = '☎';
fieldIcons.department = '部';
fieldIcons.idCard = 'ID';
fieldIcons.automation = '⚡︎';
fieldIcons.tenure = '◷';
fieldIcons.dateInterval = '◷';
fieldIcons.duplicateMark = '▣';
fieldIcons.accumulation = 'Σ';
fieldIcons.idCardExtract = 'ID';
fieldIcons.invoiceRecognition = '▤';
fieldIcons.invoiceResult = '⚡︎';
fieldIcons.ocrRecognition = '▤';
fieldIcons.documentExtraction = '✧';
fieldIcons.phoneFormat = '☎';
fieldIcons.dateConvert = '▦';
fieldIcons.wordCase = 'Aa';
fieldIcons.numberUnit = '#';
fieldIcons.textReplace = '⌕';
fieldIcons.countdown = '◷';
fieldIcons.yearWeek = '▦';
fieldIcons.monthWeek = '▦';
fieldIcons.numberChinese = '汉';
fieldIcons.fieldCount = '#';
fieldIcons.averageScore = 'μ';
fieldIcons.fieldComparison = '≟';
fieldIcons.periodGrowth = '↗';
fieldIcons.dateParse = '历';
fieldIcons.progressTracking = '✓';
export const smartFieldIcon = field => field.recordLinkSettings?.reciprocalFieldId ? '↔'
  : fieldIcons[field.type === 'ocrResult' ? smartOcrOutputType(field)
    : field.type === 'documentExtractionResult' ? smartExtractionOutputType(field) : smartInvoiceOutputType(field)] ?? 'Aa';
export const fieldOption = (field, selected = '') => `<option value="${esc(field.id)}"${field.id === selected ? ' selected' : ''}>${esc(field.title)}</option>`;
export const button = (action, label, attrs = '') => `<button type="button" data-action="${esc(action)}" ${attrs}>${label}</button>`;
export const generatedCellNotice = '此内容为系统自动填充，不支持编辑';
const generatedGridFieldTypes = new Set(['numbering', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'tenure', 'dateInterval', 'duplicateMark', 'accumulation', 'idCardExtract', 'invoiceResult', 'ocrResult', 'documentExtractionResult', 'personInfoResult']);

function fieldDescriptionMarkup(field) {
  return field.description ? `<span class="sd-field-description" data-field-description role="img" tabindex="0" aria-label="${esc(field.description)}" title="${esc(field.description)}">ⓘ</span>` : '';
}
export { readSmartContacts };
export function smartContactLabel(person) {
  if (wpsContactId.test(person?.id) && !person.name?.trim()) return 'WPS 成员 · ' + person.id.slice(-6);
  return formatSmartPerson(person);
}

// Keep disambiguation local to the UI. Never append it to stored names or formula values.
export function contactNameHints(people) {
  const groups = new Map(), hints = new Map();
  for (const person of people) {
    if (!person) continue;
    const label = smartContactLabel(person).trim().toLowerCase();
    if (!groups.has(label)) groups.set(label, new Set());
    groups.get(label).add(person.id ?? null);
  }
  for (const group of groups.values()) {
    if (group.size < 2) continue;
    group.delete(null); // Text signatures never own an account ID.
    const used = new Set();
    for (const id of [...group].sort((a,b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))) {
      let hint = id.length <= 10 ? id : id.slice(-6);
      for (let n = hint.length + 1; used.has(hint) && n <= id.length; n++) hint = id.slice(-n);
      used.add(hint);
      hints.set(id, hint);
    }
  }
  return hints;
}

export function personDisplayLabel(person, hints) {
  const name = smartContactLabel(person);
  const hint = typeof person === 'string' && name ? '文字署名' : hints?.get(person?.id);
  return hint ? name + ' · ' + hint : name;
}

// Scan each source column once, including filtered-out records. Share the same
// labels across grouped rows, cards and editors without changing the projection.
export function tablePersonHints(table, { includeAuthors = false } = {}) {
  const fields = table.fields.filter(field => field.type === 'contact' || isSmartPersonMetadataField(field));
  function* people() {
    if (includeAuthors) {
      for (const record of table.records) {
        yield record.createdBy;
        yield record.updatedBy;
      }
    }
    for (const field of fields) {
      const scope = field.trackedFieldIds && new Set(field.trackedFieldIds);
      for (const record of table.records) {
        if (field.type === 'contact') yield* record.values[field.id] ?? [];
        else yield smartRecordMetadataValue(record, field.type, scope);
      }
    }
  }
  return fields.length || includeAuthors ? contactNameHints(people()) : undefined;
}

function groupTitle(group, context) {
  const field = context.fieldsById.get(group.fieldId);
  if (!group.value) return group.label;
  if (isSmartPersonMetadataField(field)) return personDisplayLabel(group.value, context.personHints);
  if (field?.type !== 'contact') return group.label;
  if (Array.isArray(group.value)) return group.value.map(person => personDisplayLabel(person, context.personHints)).join('、') || group.label;
  return personDisplayLabel({ id:group.value, name:group.label === group.value ? undefined : group.label }, context.personHints);
}

function contactTags(people, removable = false, hints = contactNameHints(people)) {
  return people.map(person => {
    const label = esc(smartContactLabel(person));
    const hint = hints.get(person.id);
    const title = hint ? label + ' · ' + esc(hint) : label;
    if (!removable) return `<span class="sd-tag sd-option-0">${title}</span>`;
    return `<span class="sd-tag sd-option-0 sd-contact-selection-tag"><span class="sd-contact-name" title="${title}">${title}</span><button type="button" data-contact-remove="${esc(person.id)}" aria-label="移除${label}"${hint ? ` aria-description="${esc(hint)}"` : ''}>×</button></span>`;
  }).join('');
}
const contactSelectionTags = (people, hints) => contactTags(people, true, hints);

export function setSmartContactSelection(control, people) {
  const container = control.parentElement;
  const labels = container.querySelector('[data-contact-labels]');
  control.value = people.length ? JSON.stringify(people) : '';
  labels.innerHTML = contactSelectionTags(people);
  labels.hidden = !people.length;
  container.querySelector('[data-contact-placeholder]').hidden = !!people.length;
}

export function smartActorMarkup(value, hints) {
  const label = personDisplayLabel(value, hints);
  if (!label) return '';
  const initial = String.fromCodePoint(label.trim().codePointAt(0) ?? 63);
  let url;
  if (value?.avatarUrl) {
    try { url = normalizeWpsAvatarUrl(value.avatarUrl) || normalizeSmartPerson(value).avatarUrl; }
    catch { /* The avatar is optional and the label remains available. */ }
  }
  return `<span class="sd-contact-person" title="${esc(label)}"><span class="sd-contact-avatar" aria-hidden="true" data-contact-initial="${esc(initial)}"${url ? ` data-contact-avatar-url="${esc(url)}"` : ''}></span><span class="sd-contact-name">${esc(label)}</span></span>`;
}

export function loadSmartActorAvatars(root) {
  for (const avatar of root.querySelectorAll('[data-contact-avatar-url]')) {
    const img = avatar.ownerDocument.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('load', () => img.setAttribute('data-contact-avatar-loaded', ''), { once: true });
    img.addEventListener('error', () => img.remove(), { once: true });
    img.src = avatar.dataset.contactAvatarUrl;
    avatar.removeAttribute('data-contact-avatar-url');
    avatar.append(img);
  }
}
const choiceValues = value => Array.isArray(value) ? value : value == null || value === '' ? [] : [value];
function choiceTone(index) { return index < 0 ? 'sd-option-unknown' : `sd-option-${index % 8}`; }
function readableInk(color) {
  const rgb = color.slice(1).match(/../g).map(hex => parseInt(hex, 16) / 255).map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
  return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722 > .179 ? '#000000' : '#ffffff';
}
function choiceColor(field, label) {
  const color = field.optionColors?.find(item => item.value === label)?.color;
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return '';
  return ` style="--sd-option-bg:${color};--sd-option-ink:${readableInk(color)}"`;
}
export function choiceTags(field, value) {
  return choiceValues(value).map(label => `<span class="sd-tag ${choiceTone(field.options?.indexOf(label) ?? -1)}"${choiceColor(field, label)} title="${esc(label)}">${esc(label)}</span>`).join('');
}
export function recordLinkLabels(table, missingTitle) {
  const field = table.fields[0];
  return new Map(table.records.map(record => [record.id, formatSmartValue(field, record.values[field.id]).trim() || missingTitle || record.id]));
}
export function recordLinkPresentations(table, input, fields, now) {
  const labelsByTable = new Map();
  const presentations = new Map();
  for (const field of fields.filter(field => field.type === 'recordLink')) {
    const id = recordLinkTableId(field, table.id);
    const { viewId, sourceResourceId: resourceId, wpsSource } = field.recordLinkSettings ?? {};
    const scope = resolveSmartRelationTarget(input, field, table.id);
    const target = scope?.table ?? (!resourceId && id === table.id ? table : undefined);
    const labelField = target?.fields[0];
    const tableKey = JSON.stringify([resourceId, id, !!wpsSource]);
    if (!labelsByTable.has(tableKey)) {
      let labelTable = target;
      if (smartReadOnlyTypes.has(labelField?.type) || isAutomaticRecordLink(labelField)) {
        const document = scope?.document ?? input;
        const records = projectSmartRecords(Array.isArray(document) ? { tables: document } : document, target, now);
        labelTable = { ...target, records };
      }
      labelsByTable.set(tableKey, labelTable ? recordLinkLabels(labelTable, resourceId && '未命名记录') : new Map());
    }
    presentations.set(field.id, {
      id, viewId, ...(resourceId ? { resourceId } : {}), ...(wpsSource ? { wpsSource } : {}),
      labels: labelsByTable.get(tableKey),
    });
  }
  return presentations;
}
export function recordLinkLabel(presentation, id) {
  return presentation?.labels?.get(id) ?? (presentation?.resourceId ? smartUnavailableRelationLabel : id);
}

export function recordLinkMarkup(value, labels, { id: tableId, viewId, resourceId, wpsSource } = {}, owner, editable = false) {
  if (!Array.isArray(value)) return '';
  const target = `${tableId ? ` data-record-table-id="${esc(tableId)}"` : ''}${viewId ? ` data-record-view-id="${esc(viewId)}"` : ''}${resourceId ? ` data-record-resource-id="${esc(resourceId)}"` : ''}${wpsSource ? ' data-record-wps-source' : ''}`;
  const origin = !resourceId && owner?.tableId && owner.recordId && owner.fieldId
    ? ` data-link-owner-table="${esc(owner.tableId)}" data-link-owner-record="${esc(owner.recordId)}" data-link-owner-field="${esc(owner.fieldId)}"`
    : '';
  return value.map(id => {
    const label = esc(recordLinkLabel({ labels, resourceId }, id));
    const link = resourceId && !labels?.has(id) ? `<span class="sd-tag sd-option-0" data-stale-record-link>${label}</span>`
      : button('record-detail', label, `class="sd-tag sd-option-0" title="${label}"${origin}${target} data-record-id="${esc(id)}"`);
    if (!editable) return link;
    const remove = button('record-link-remove', '×', `data-link-owner="${esc(owner.recordId)}" data-field-id="${esc(owner.fieldId)}" data-link-remove="${esc(id)}" aria-label="移除关联 ${label}" title="移除关联 ${label}" data-write`);
    return `<span class="sd-link-chip">${link}${remove}</span>`;
  }).join('');
}
export function findRecordLinkLabel(root, { linkOwnerTable, linkOwnerRecord, linkOwnerField, recordTableId, recordId }) {
  const escape = root.ownerDocument.defaultView.CSS.escape;
  return root.querySelector(`[data-link-owner-table="${escape(linkOwnerTable)}"][data-link-owner-record="${escape(linkOwnerRecord)}"]`
    + `[data-link-owner-field="${escape(linkOwnerField)}"][data-record-table-id="${escape(recordTableId)}"][data-record-id="${escape(recordId)}"]`);
}
export function recordLinkPickerButton(recordId, field, hasLinks) {
  const label = `选择${field.title}的关联记录`;
  const formQuestion = !recordId && !field.recordLinkSettings?.reciprocalFieldId;
  const text = hasLinks ? '＋' : formQuestion ? '请选择记录' : '关联记录';
  return button('record-link-pick', text, `class="sd-link-picker-trigger" data-record-id="${esc(recordId)}" data-field-id="${esc(field.id)}" aria-label="${esc(label)}" aria-haspopup="dialog" title="${esc(label)}" data-write`);
}
export function recordLinkPreviewButton(field, ids, { tableId, recordId = '' } = {}, presentation) {
  if (field.type !== 'recordLink' || !tableId || !Array.isArray(ids) || !ids.length) return '';
  const count = presentation?.resourceId ? ids.filter(id => presentation.labels.has(id)).length : ids.length;
  if (!count) return '';
  const label = count === 1 ? '查看已关联的记录' : `查看全部 ${count} 条关联记录`;
  return button('record-link-preview', icon('more', 15), `class="sd-link-preview-trigger" data-record-table-id="${esc(tableId)}" data-record-id="${esc(recordId)}" data-field-id="${esc(field.id)}" aria-haspopup="dialog" aria-label="${esc(label)}" title="${esc(label)}"`);
}
export function parentRecordMarkup(record, value, tableId) {
  if (!record.parentId) return '';
  return recordLinkMarkup([record.parentId], new Map([[record.parentId, value || record.parentId]]), { id: tableId });
}
export function recordLinkControl(field, value, presentation, attrs, recordId = '', tableId) {
  if (smartFieldSourceDeleted(field)) return '';
  const ids = Array.isArray(value) ? value : (value || '').split(/[,，\n]/).map(id => id.trim()).filter(Boolean);
  return `<input type="hidden" ${attrs} value="${esc(ids.join(', '))}">${editableRecordLinks(field, ids, presentation, { tableId, recordId })}`;
}
function editableRecordLinks(field, ids, presentation, owner) {
  const links = recordLinkMarkup(ids, presentation.labels, presentation, { ...owner, fieldId: field.id }, true);
  return `<span class="sd-link-cell">${links}${recordLinkPickerButton(owner.recordId, field, Boolean(links))}${recordLinkPreviewButton(field, ids, owner, presentation)}</span>`;
}
export function choiceOptionsMarkup(field, value, { styled = true, selectedOnly = false } = {}) {
  const selected = new Set(choiceValues(value)), options = field.options || [];
  const labels = selectedOnly ? [...selected] : [...options, ...[...selected].filter(label => !options.includes(label))];
  const choices = labels.map((label, index) => {
    const toneIndex = selectedOnly ? options.indexOf(label) : index < options.length ? index : -1;
    return `<option value="${esc(label)}"${styled ? ` class="${choiceTone(toneIndex)}"${choiceColor(field, label)}` : ''}${selected.has(label) ? ' selected' : ''}${field.choiceReference && !selectedOnly && toneIndex < 0 ? ' disabled' : ''}>${esc(label)}</option>`;
  }).join('');
  return (field.type === 'multiSelect' ? '' : '<option value="">未填写</option>') + choices;
}
function nativeChoices(field, value, attrs, picker = false) {
  const multi = field.type === 'multiSelect';
  const lazy = picker && (field.choiceReference || field.options?.length > SMART_DOCUMENT_LIMITS.options);
  const choices = choiceOptionsMarkup(field, value, { styled: picker, selectedOnly: lazy });
  return `<select ${attrs} aria-label="${esc(field.title)}"${multi ? ' multiple' : ''}${picker && multi ? ' size="1"' : ''}${picker ? ' aria-haspopup="dialog" aria-expanded="false"' : ''}${picker && field.allowAddOptions && !field.choiceReference ? ' data-allow-add-options' : ''}${lazy ? ' data-lazy-choice-options' : ''}${picker && multi && field.choiceReference ? ' data-linked-multi-choice' : ''}>${choices}</select>`;
}
function choiceCellMarkup(field, value, attrs) {
  return `<div class="sd-choice-cell"><span class="sd-choice-paint" aria-hidden="true">${choiceTags(field, value)}</span>${nativeChoices(field, value, `class="sd-choice-control" ${attrs}`, true)}</div>`;
}
function gridInputMarkup(field, value, attrs, pending, personHints) {
  if (field.type === 'text' || field.type === 'longText') attrs += ' data-grid-text aria-keyshortcuts="F2"';
  if (['select', 'multiSelect'].includes(field.type)) return choiceCellMarkup(field, value, attrs);
  if (field.type === 'progress') return progressInputMarkup(field, value, attrs);
  const paint = field.type === 'rating' || pending || !hasSmartDisplayFormat(field) || value == null || value === ''
    ? '' : `<span class="sd-formatted-paint" aria-hidden="true">${displayValue(field, value)}</span>`;
  if (field.type === 'date') return dateInputMarkup(field, value, attrs, paint);
  const input = inputMarkup(field, value, attrs, { personHints });
  return paint ? `<div class="sd-formatted-cell">${paint}${input}</div>` : input;
}

function dateInputMarkup(field, value, attrs, paint = '') {
  const date = smartDateParts(value), showTime = field.dateFormat?.showTime === true;
  const visible = date ? (showTime ? `${date.day}T${(date.time || '00:00').slice(0, 5)}` : date.day) : '';
  const stored = date && (date.time || showTime) ? ` data-stored-date-value="${esc(value)}"` : '';
  return `<span data-smart-date${paint ? ' class="sd-formatted-cell"' : ''}${field.dateFormat?.markRestDays ? ' data-mark-rest-days' : ''}>${paint}<input type="${showTime ? 'datetime-local' : 'date'}" ${attrs} value="${esc(visible)}"${stored} aria-label="${esc(field.title)}"><button type="button" data-date-picker-open aria-label="选择${esc(field.title)}" aria-haspopup="dialog" aria-expanded="false">▦</button></span>`;
}

function pageLinkIds(value) {
  try { return normalizePageLinks(value); } catch { return []; }
}
function pageLinkEntries(value, pages) {
  const ids = pageLinkIds(value);
  const byId = new Map(Array.isArray(pages) ? pages.filter(item => item && typeof item.id === 'string').map(item => [item.id, item]) : []);
  return ids.map(id => ({id, page: byId.get(id)}));
}
export function pageLinkLabel(entry) {
  const page = entry?.page;
  return page && typeof page.title === 'string' && page.title.trim() ? page.title.trim() : '页面不可用';
}
export function pageLinkMarkup(value, {pageLinks, editable = false, attrs = '', field, recordId = ''} = {}) {
  const entries = pageLinkEntries(value, pageLinks);
  const links = entries.map(entry => {
    const page = entry.page;
    const hrefOK = page && typeof page.href === 'string' && (/^#\/page\/[A-Za-z0-9_%~-]+$/u.test(page.href) || /^\/(?!\/)/.test(page.href) || (()=>{ try { return typeof location !== 'undefined' && new URL(page.href, location.href).origin === location.origin; } catch { return false; } })());
    const available = page?.available !== false && hrefOK;
    const title = pageLinkLabel(entry);
    const anchor = available
      ? `<a class="sd-page-link-tag" data-page-link data-page-id="${esc(entry.id)}" href="${esc(page.href)}" title="${esc(page.path || title)}"><span aria-hidden="true">▱</span>${esc(title)}</a>`
      : `<span class="sd-page-link-tag is-unavailable" data-page-link-unavailable title="页面已删除、归档或无权访问"><span aria-hidden="true">▱</span>${esc(title)}</span>`;
    return anchor;
  }).join('');
  const extra = editable && field ? button('page-link-picker', entries.length ? '＋' : '关联页面', `class="sd-page-link-picker" data-page-link-picker="${esc(field.id)}" data-page-link-record="${esc(recordId)}" aria-haspopup="dialog" aria-label="编辑${esc(field.title)}" data-write`) : '';
  const hidden = editable ? `<input type="hidden" data-page-links ${attrs} value="${esc(JSON.stringify(pageLinkIds(value)))}">` : '';
  return `<span class="sd-page-links"${field ? ` data-page-link-field="${esc(field.id)}"` : ''}>${links || (!editable ? '<span class="sd-page-link-empty">未关联页面</span>' : '')}${extra}${hidden}</span>`;
}
export function pageLinkCellMarkup(field, value, {pageLinks, attrs = '', editable = false, recordId = ''} = {}) {
  return pageLinkMarkup(value, {pageLinks, editable, attrs, field, recordId});
}

export function inputMarkup(field, value, attrs = '', { recordCell = false, personHints, pageLinks, recordId = '' } = {}) {
  if (field.type === 'pageLink') return pageLinkCellMarkup(field, value, { pageLinks, attrs, editable: true, recordId });
  if (field.type === 'cascade') return cascadeCellMarkup(field, value, attrs, true);
  if (field.type === 'address') return addressCellMarkup(field, value, attrs, true);
  if (smartReadOnlyTypes.has(field.type)) return `<output>${displayValue(field, value, undefined, undefined, personHints)}</output>`;
  if (field.type === 'department') return departmentControlMarkup(field, value, attrs);
  if (field.type === 'richText') return richTextCellMarkup(field, value, attrs, true);
  if (field.type === 'attachment') return attachmentCellMarkup(field, value, attrs, true);
  if (field.type === 'signature') return signatureCellMarkup(value, attrs, true);
  if (field.type === 'barcode') return barcodeControl(field, value, attrs);
  if (field.type === 'url') return hyperlinkCellMarkup(field, value, attrs, true);
  if (field.type === 'email') return emailInputMarkup(field, value, attrs);
  if (field.type === 'phone') return phoneInputMarkup(field, value, attrs);
  if (field.type === 'idCard') return `<input type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" ${attrs} data-smart-id-card value="${esc(value)}" aria-label="${esc(field.title)}" aria-description="填写 ${SMART_ID_CARD_LENGTH} 位居民身份证号码"><span class="sd-id-card-feedback" popover="manual" data-id-card-feedback><span data-id-card-status role="status"></span><span data-id-card-length aria-hidden="true"></span></span>`;
  const text = Array.isArray(value) ? value.join(', ') : value ?? '';
  if (field.type === 'checkbox') return `<input type="checkbox" ${value === true ? 'checked' : ''} ${attrs} aria-label="${esc(field.title)}">`;
  if (field.type === 'select' || field.type === 'multiSelect') return recordCell ? choiceCellMarkup(field, value, attrs) : nativeChoices(field, value, attrs);
  if (field.type === 'contact') {
    const contacts = readSmartContacts(value);
    return `<span class="sd-contact-control" data-multiple-contacts="${field.multipleContacts !== false}"${field.noticeNewContact === true ? ' data-contact-notice' : ''}>
      <input type="hidden" data-contact-value ${attrs} value="${esc(typeof value === 'string' ? value : contacts.length ? JSON.stringify(contacts) : '')}">
      <span data-contact-labels${contacts.length ? '' : ' hidden'}>${contactSelectionTags(contacts, personHints)}</span>
      <button type="button" data-contact-open aria-label="${esc(field.title)}，选择联系人" aria-haspopup="dialog" aria-expanded="false"><span data-contact-placeholder${contacts.length ? ' hidden' : ''}>选择联系人</span><span aria-hidden="true">⌄</span></button>
    </span>`;
  }
  if (field.type === 'recordLink') return `<input type="text" value="${esc(text)}" ${attrs} aria-label="${esc(field.title)}的记录 ID" placeholder="记录 ID（逗号分隔）">`;
  if (field.type === 'rating') return ratingControl(field, value, attrs);
  if (field.type === 'progress') return progressInputMarkup(field, value, attrs);
  if (field.type === 'date') return dateInputMarkup(field, value, attrs);
  if (field.type === 'time') return `<span data-smart-time data-time-format="${esc(field.timeFormat ?? 'HH:mm:ss')}"><input type="time" step="1" ${attrs} value="${esc(text)}" aria-label="${esc(field.title)}"><button type="button" data-time-picker-open aria-label="选择${esc(field.title)}" aria-haspopup="dialog" aria-expanded="false">⌄</button></span>`;
  if (field.type === 'longText' || field.type === 'text' && /[\r\n]/.test(text)) {
    return `<textarea ${attrs} aria-label="${esc(field.title)}">\n${esc(text)}</textarea>`;
  }
  return `<input type="text" ${['number','currency','percent'].includes(field.type) ? 'inputmode="decimal"' : ''} value="${esc(text)}" ${attrs} aria-label="${esc(field.title)}">`;
}

const phoneProgress = value => `${String(value ?? '').replace(/[^0-9]/g, '').length}/${SMART_PHONE_LENGTH}`;
function phoneInputMarkup(field, value, attrs) {
  return `<span class="sd-phone-control"><input type="tel" inputmode="numeric" autocomplete="off" ${attrs} data-smart-phone value="${esc(value)}" aria-label="${esc(field.title)}" aria-description="填写 ${SMART_PHONE_LENGTH} 位中国大陆手机号码"><span data-phone-progress aria-hidden="true">${phoneProgress(value)}</span></span>`;
}
export function updateSmartPhoneProgress(input) {
  input.parentElement.querySelector('[data-phone-progress]').textContent = phoneProgress(input.value);
}

export function smartProgressInputValue(value) {
  const parsed = parseSmartProgressValue(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function progressInputMarkup(field, value, attrs) {
  const range = field.progressRange ?? SMART_PROGRESS_DEFAULT_RANGE;
  const parsed = smartProgressInputValue(value);
  const position = Math.min(range.max, Math.max(range.min, parsed ?? range.min));
  const text = typeof value === 'number' ? `${value}%` : value;
  return `<span class="sd-progress-control" data-progress-control>
    <span class="sd-progress-track"><progress max="100" value="${smartProgressFill(range, parsed)}" aria-hidden="true"></progress>
      <input type="range" min="${range.min}" max="${range.max}" step="any" value="${position}" data-progress-slider data-write aria-label="调整${esc(field.title)}" aria-valuetext="${parsed === null ? '未设置' : `${position}%`}"></span>
    <input type="text" inputmode="decimal" autocomplete="off" value="${esc(text)}" ${attrs} data-progress-text data-write aria-label="${esc(field.title)}">
  </span>`;
}
function emailInputMarkup(field, value, attrs) {
  return `<input type="email" autocomplete="off" data-smart-email-input role="combobox" aria-autocomplete="list" aria-expanded="false" value="${esc(value)}" ${attrs} aria-label="${esc(field.title)}">`;
}
export function emailLinkMarkup(value) {
  const href = smartEmailHref(value);
  return href ? `<a class="sd-email-link" href="${esc(href)}" title="${esc(value)}">${esc(value)}</a>` : esc(value);
}
export function emailCellMarkup(field, value, attrs = '', editable = false) {
  if (!editable) return emailLinkMarkup(value);
  const label = `编辑${field.title}`;
  return `<div class="sd-email-cell" data-smart-email data-email-editing="${!smartEmailHref(value)}"><span class="sd-email-value"><span data-email-preview>${emailLinkMarkup(value)}</span><button type="button" data-email-edit data-write aria-label="${esc(label)}" title="${esc(label)}">✎</button></span>${emailInputMarkup(field, value, attrs)}</div>`;
}
function barcodeInputText(value) {
  return typeof value?.barcodeScan === 'string' ? value.barcodeScan : value ?? '';
}

function barcodeControl(field, value, attrs) {
  const text = barcodeInputText(value);
  return `<span class="sd-barcode-cell" data-barcode-control${field.barcodeScanOnly ? ' data-barcode-scan-only' : ''}>
    <textarea rows="1" wrap="off" autocomplete="off" spellcheck="false" ${attrs} data-barcode-value data-barcode-data="${esc(JSON.stringify(value ?? null))}" aria-label="${esc(field.title)}"${field.barcodeScanOnly ? ' readonly placeholder="扫码录入"' : ' data-write'}>\n${esc(text)}</textarea>
    <button type="button" data-barcode-scan data-write title="扫码录入" aria-label="扫码录入" aria-haspopup="dialog">▥</button>
    <button type="button" data-barcode-generate title="生成二维码" aria-label="生成二维码" aria-haspopup="dialog"${text ? '' : ' disabled'}>▦</button>
  </span>`;
}

export function controlValue(control) {
  if (control.dataset?.locationValue !== undefined) return control.value ? JSON.parse(control.value) : null;
  if (control.hasAttribute?.('data-address-value')) return control.value ? JSON.parse(control.value) : null;
  if (control.hasAttribute?.('data-signature-value')) return control.value ? JSON.parse(control.value) : null;
  if (control.dataset?.cascadeValue !== undefined) return control.value ? JSON.parse(control.value) : null;
  if (control.dataset?.barcodeValue !== undefined) {
    const original = JSON.parse(control.dataset.barcodeData);
    const displayed = barcodeInputText(original).replace(/\r\n?/g, '\n');
    if (control.value === displayed || control.value === displayed.replaceAll('\0', '\ufffd')) return original;
    return control.value;
  }
  if (control.dataset?.hyperlinkValue !== undefined) return control.value ? JSON.parse(control.value) : null;
  if (control.type === 'checkbox') return control.checked;
  if (control.multiple) return [...control.selectedOptions].map(option => option.value);
  const value = control.value, stored = smartDateParts(control.dataset?.storedDateValue);
  if (!stored || !value) return value;
  if (control.type === 'date' && stored.time) return `${value}T${stored.time}`;
  if (control.type === 'datetime-local' && value.length === 16) {
    const visibleTime = (stored.time || '00:00').slice(0, 5);
    if (value.slice(11) === visibleTime) {
      if (stored.time) return `${value.slice(0, 10)}T${stored.time}`;
      if (value.slice(0, 10) === stored.day) return stored.day;
    }
  }
  return value;
}
export function signatureCellMarkup(value, attrs = '', editable = false) {
  if (!value && !editable) return '';
  const json = value ? JSON.stringify(value) : '';
  return `<span class="sd-signature-cell" data-smart-signature><input type="hidden" data-signature-value value="${esc(json)}" ${attrs}><span data-signature-preview>${smartSignaturePreview(value, editable)}</span></span>`;
}
export function hyperlinkAnchorMarkup(value, buttonText) {
  const address = smartHyperlinkAddress(value);
  const href = address && smartHyperlinkHref(address);
  if (!href) return '';
  const label = buttonText || smartHyperlinkLabel(value);
  return `<a class="sd-hyperlink${buttonText ? ' sd-hyperlink-button' : ''}" href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="${esc(address)}">${esc(label)}</a>`;
}

export function hyperlinkCellMarkup(field, value, attrs = '', editable = false) {
  const preview = hyperlinkAnchorMarkup(value, field.urlButtonText);
  if (!editable) return preview ? `<span class="sd-hyperlink-cell" data-smart-hyperlink>${preview}</span>` : '';
  const stored = value == null ? '' : esc(JSON.stringify(value));
  return `<span class="sd-hyperlink-cell" data-smart-hyperlink data-hyperlink-button-text="${esc(field.urlButtonText)}">
    <input type="hidden" data-hyperlink-value ${attrs} value="${stored}">
    <span data-hyperlink-preview>${preview}</span>
    <button type="button" class="sd-hyperlink-edit" data-hyperlink-edit data-write aria-haspopup="dialog" aria-label="编辑${esc(field.title)}超链接" title="编辑超链接">✎</button>
  </span>`;
}

export function richTextCellMarkup(field, raw, attrs = '', editable = false) {
  const value = readSmartRichTextInput(raw);
  if (!value && !editable) return '';
  const summary = plainSmartRichText(value).replace(/\s+/g, ' ').trim();
  const content = value == null ? '' : esc(JSON.stringify(value));
  const input = editable ? `<input type="hidden" data-rich-text-value ${attrs} value="${content}">` : '';
  if (editable && attrs.includes('data-cell-record=')) {
    return `<span class="sd-rich-text-cell sd-rich-quick" data-smart-rich-text-cell data-rich-text-title="${esc(field.title)}">${input}<span data-rich-text-summary tabindex="0" title="双击或按 Enter 编辑文字">${esc(summary || '待添加富文本内容')}</span><button type="button" data-rich-text-open data-write aria-haspopup="dialog" aria-label="高级编辑${esc(field.title)}" title="高级编辑">↗</button></span>`;
  }
  return `<span class="sd-rich-text-cell" data-smart-rich-text-cell data-rich-text-title="${esc(field.title)}"${editable ? '' : ` data-rich-text-content="${content}"`}>${input}<button type="button" data-rich-text-open${editable ? ' data-write' : ''} aria-haspopup="dialog" aria-label="${editable ? '编辑' : '查看'}${esc(field.title)}"><span data-rich-text-summary>${esc(summary || (editable ? '待添加富文本内容' : '查看富文本'))}</span><span aria-hidden="true">↗</span></button></span>`;
}
export function attachmentPreviewURL(file) {
  if (!/^(?:local-asset:a_[a-f0-9]{32}|\/api\/projects\/[\w-]+\/assets\/a_[a-f0-9]{32}|\/assets\/[\w./-]+)(?:[?#]|$)/.test(file.url)) return '';
  const mime = projectAssetMime(file.name, file.mime);
  if (mime === 'application/pdf') {
    return file.url.startsWith('local-asset:') ? renderedMediaURL(file.url) : projectAssetPdfPreviewUrl(file.url);
  }
  return isInlineProjectAsset(mime) ? renderedMediaURL(file.url) : '';
}
export function attachmentWatermarkMarkup(file, { eager = false } = {}) {
  const watermark = file.watermark;
  if (!watermark) return '';
  const color = /^#[\da-f]{6}$/i.test(watermark.background) ? watermark.background : '#25334b';
  const opacity = Number.isInteger(watermark.opacity) && watermark.opacity >= 0 && watermark.opacity <= 100 ? watermark.opacity : 75;
  const alpha = Math.round(opacity * 2.55).toString(16).padStart(2, '0');
  const rgb = color.slice(1).match(/../g).map(channel => Number.parseInt(channel, 16));
  const foreground = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2] > 145 ? '#172234' : '#fff';
  const size = watermark.fontSize === 'small' ? 9 : watermark.fontSize === 'large' ? 14 : 11;
  const logo = watermark.logo && attachmentPreviewURL(watermark.logo);
  const rows = watermark.rows.map(({ kind, label, value }) => {
    const attendance = kind === 'attendanceTime' && smartDateParts(value);
    if (attendance?.time) {
      const date = formatSmartValue({ type: 'date', dateFormat: { pattern: 'YYYY/MM/DD', showWeekday: true } }, attendance.day);
      return `<time class="sd-attachment-watermark-clock" data-attachment-watermark-clock datetime="${esc(value)}" title="${esc(label)}"><strong>${attendance.time.slice(0, 5)}</strong><span>${esc(date)}</span></time>`;
    }
    return `<span class="sd-attachment-watermark-row"><span>${esc(label)}</span><span>${esc(value)}</span></span>`;
  }).join('');
  return `<span class="sd-attachment-watermark" data-attachment-watermark style="--sd-watermark-background:${color}${alpha};--sd-watermark-text:${foreground};--sd-watermark-size:${size}px">
    ${logo ? `<img data-attachment-watermark-logo src="${esc(logo)}" alt=""${eager ? '' : ' loading="lazy"'}>` : ''}<strong>${esc(watermark.title)}</strong>${rows}
  </span>`;
}
export function attachmentImageMarkup(file, source, { cover = false } = {}) {
  const coverImage = cover ? ' class="sd-card-cover" referrerpolicy="no-referrer"' : '';
  if (!file.watermark) return `<img${coverImage} src="${esc(source)}" alt="" loading="lazy">`;
  return `<span class="sd-attachment-image${cover ? ' sd-card-cover' : ''}"><img src="${esc(source)}" alt="" loading="lazy" referrerpolicy="no-referrer">${attachmentWatermarkMarkup(file)}</span>`;
}
export function attachmentSummaryMarkup(files, display, interactive = false) {
  const limit = display === 'list' ? 2 : 4;
  const items = files.slice(0, limit).map((file, index) => {
    const source = projectAssetMime(file.name, file.mime).startsWith('image/') && attachmentPreviewURL(file);
    const name = esc(file.name);
    const thumb = source ? attachmentImageMarkup(file, source) : '<span aria-hidden="true">▤</span>';
    const content = thumb + (display === 'list' ? `<span>${name}</span>` : '');
    return interactive
      ? `<button type="button" class="sd-attachment-chip" data-attachment-item="${index}" aria-label="查看 ${name}" aria-haspopup="dialog" title="${name}">${content}</button>`
      : `<span class="sd-attachment-chip" title="${name}">${content}</span>`;
  });
  return items.join('') + (files.length > limit ? `<small>+${files.length - limit}</small>` : '');
}
export function attachmentCellMarkup(field, raw, attrs = '', editable = false) {
  const value = readSmartAttachmentInput(raw);
  const files = isSmartAttachmentList(value) ? value : [];
  if (!editable && !files.length) return '';
  const serialized = esc(files.length ? JSON.stringify(files) : '');
  const mode = field.attachmentSettings?.display ?? 'thumbnail';
  const input = editable ? `<input type="hidden" data-attachment-value ${attrs} value="${serialized}">` : '';
  return `<span class="sd-attachment-cell" data-attachment-cell data-attachment-display="${mode}" data-attachment-camera-only="${field.attachmentSettings?.cameraOnly === true}" data-attachment-title="${esc(field.title)}"${editable ? '' : ` data-attachment-content="${serialized}"`}>${input}<span data-attachment-summary>${attachmentSummaryMarkup(files, mode, true)}</span><button type="button" data-attachment-open${editable ? ' data-write' : ''} aria-haspopup="dialog" aria-expanded="false" aria-label="${editable ? '管理' : '查看'}${esc(field.title)}"><span aria-hidden="true">⌄</span></button></span>`;
}
export function attachmentDetailMarkup(field, raw, attrs = '', editable = false) {
  return attachmentCellMarkup(field, raw, attrs, editable) || '<small class="sd-note">当前为只读，无法上传附件</small>';
}
export function cascadeCellMarkup(field, value, attrs = '', editable = false) {
  const settings = field.cascadeSettings;
  const display = smartCascadeText(settings, value);
  const text = `<span data-cascade-display${display ? ' class="sd-cascade-tag"' : ''} title="${esc(smartCascadeText(settings, value, true))}">${esc(display || (editable ? '请选择' : ''))}</span>`;
  if (!editable) return display ? text : '';
  return `<span data-cascade-cell data-cascade-field-id="${esc(field.id)}">
    <input type="hidden" data-cascade-value ${attrs} value="${value == null ? '' : esc(JSON.stringify(value))}">
    <button type="button" data-cascade-open data-write aria-haspopup="dialog" aria-expanded="false" aria-label="选择${esc(field.title)}">${text}<span aria-hidden="true">⌄</span></button>
  </span>`;
}
function colorFor(record, field, options, fieldsById) {
  const rule = (options.conditionalFormats || []).find(rule => (rule.target === 'row' || rule.fieldId === field.id) && /^#[\da-f]{6}$/i.test(rule.color) && matchesSmartViewCondition(record.values[rule.fieldId], rule, fieldsById.get(rule.fieldId)));
  return rule?.color;
}
function ratingControl(field, value, attrs) {
  const maximum = field.ratingMaximum ?? SMART_RATING_MAXIMUM, score = Number(value);
  const stars = smartRatingStarsMarkup(maximum, value);
  const description = value == null || value === '' ? '未评分' : `${score} / ${maximum} 星`;
  return `<span class="sd-rating" role="group" data-rating-control aria-label="${esc(field.title)}" aria-description="${description}"><input type="hidden" ${attrs} value="${esc(value)}" data-rating-value>${stars}</span>`;
}
export function ratingDisplay(field, value) {
  const maximum = field.ratingMaximum ?? SMART_RATING_MAXIMUM;
  const description = value == null ? '未评分' : `${value} / ${maximum} 星`;
  const stars = Array.from({ length: maximum }, (_, index) => {
    const filled = index < value;
    return `<span aria-hidden="true" data-rating-filled="${filled}">${filled ? '★' : '☆'}</span>`;
  }).join('');
  return `<span class="sd-rating" data-rating-readonly role="img" aria-label="${esc(description)}" title="${esc(description)}">${stars}</span>`;
}
export function departmentLabelsMarkup(value, fullPath) {
  return (Array.isArray(value) ? value : []).map(department => {
    const label = esc(smartDepartmentLabel(department, fullPath));
    return `<span class="sd-tag sd-option-0" title="${label}">${label}</span>`;
  }).join('');
}

function departmentControlMarkup(field, value, attrs) {
  const { multiple, fullPath, sourceContactFieldId } = field.departmentSettings ?? {};
  let departments = value;
  if (typeof value === 'string') {
    try { departments = JSON.parse(value); } catch { departments = null; }
  }
  const entries = departmentLabelsMarkup(departments, fullPath);
  const button = sourceContactFieldId ? '' : `<button type="button" data-department-open data-write aria-label="选择${esc(field.title)}" aria-haspopup="dialog" aria-expanded="false">选择部门</button>`;
  return `<span data-department-control data-department-multiple="${multiple === true}" data-department-full-path="${fullPath === true}"${sourceContactFieldId ? ` data-department-auto-source="${esc(sourceContactFieldId)}"` : ''}>
    <input type="hidden" ${attrs} data-department-value value="${esc(departments?.length ? JSON.stringify(departments) : '')}">
    <span data-department-labels>${entries}</span>${button}<small data-department-status role="status" hidden></small>
  </span>`;
}

function formulaIssueMarkup(issue) {
  const label = smartFormulaIssueLabel(issue);
  return label ? `<span class="sd-error" data-smart-issue title="${esc(issue.message)}">${label}</span>` : '';
}

export function formulaErrorMarkup(field, record) {
  return field.type === 'formula' ? formulaIssueMarkup(record.issues?.find(issue => issue.fieldId === field.id && issue.code === 'formula')) : '';
}

export function displayValue(field, value, link, owner, personHints) {
  if (smartFieldSourceDeleted(field)) return '';
  if (field.type === 'pageLink') return pageLinkMarkup(value, { pageLinks: owner?.pageLinks, field });
  if (field.type === 'duplicateMark') return value ? '<span class="sd-duplicate-mark" data-duplicate-mark><span aria-hidden="true">!</span>重复</span>' : '';
  const equal = field.type === 'fieldComparison' && value === '相同';
  const different = field.type === 'fieldComparison' && value === '不同';
  const onTime = field.type === 'progressTracking' && value === '正常';
  const late = field.type === 'progressTracking' && value === '已延期';
  if (equal || different || onTime || late) {
    return `<span class="sd-comparison-result ${equal || onTime ? 'is-equal' : 'is-different'}"><span aria-hidden="true">${different ? '×' : late ? '!' : '✓'}</span>${value}</span>`;
  }
  if (field.type === 'dateParse' && field.transformSettings.mode === 'constellation' && Object.hasOwn(SMART_CONSTELLATION_SYMBOLS, value)) {
    return `<span class="sd-comparison-result"><span aria-hidden="true">${SMART_CONSTELLATION_SYMBOLS[value]}</span>${esc(value)}</span>`;
  }
  if (field.type === 'dateParse' && field.transformSettings.mode === 'zodiacAvatar' && Object.hasOwn(SMART_ZODIAC_AVATAR_LABELS, value)) {
    const label = `生肖 ${SMART_ZODIAC_AVATAR_LABELS[value]}`;
    return `<span role="img" title="${esc(label)}" aria-label="${esc(label)}">${esc(value)}</span>`;
  }
  if (field.type === 'address') return addressCellMarkup(field, value);
  if (field.type === 'button') return smartButtonMarkup(field);
  if (field.type === 'cascade') return cascadeCellMarkup(field, value);
  if (field.type === 'barcode') return value == null ? '' : `<span class="sd-barcode-readonly" data-barcode-readonly>${esc(value)}</span>`;
  if (field.type === 'url') return hyperlinkCellMarkup(field, value);
  if (field.type === 'email') return emailLinkMarkup(value);
  if (field.type === 'signature') return signatureCellMarkup(value);
  if (link) {
    const visible = owner && isAutomaticRecordLink(field) && Array.isArray(value) ? value.slice(0, 12) : value;
    return recordLinkMarkup(visible, link.labels, link, { ...owner, fieldId: field.id }) + recordLinkPreviewButton(field, value, owner, link);
  }
  const formulaProgress = field.type === 'formula' && field.formulaResultFormat?.kind === 'percent' && field.formulaResultFormat.showProgress;
  if ((field.type === 'progress' || formulaProgress) && Number.isFinite(value)) {
    const fill = formulaProgress ? Math.max(0, Math.min(value * 100, 100))
      : smartProgressFill(field.progressRange ?? SMART_PROGRESS_DEFAULT_RANGE, value);
    return `<span class="sd-progress-value"><progress max="100" value="${fill}" aria-label="${esc(field.title)}"></progress><span>${esc(formatSmartValue(field, value))}</span></span>`;
  }
  if (field.type === 'rating') return ratingDisplay(field, value);
  if (field.type === 'checkbox') return value === true ? '☑' : '☐';
  if (field.type === 'contact') return contactTags(Array.isArray(value) ? value : [], false, personHints);
  if (field.type === 'department') return departmentLabelsMarkup(value, field.departmentSettings?.fullPath);
  if (isSmartPersonMetadataField(field)) return smartActorMarkup(value, personHints);
  if (['select', 'multiSelect'].includes(field.type === 'ocrResult' ? smartOcrOutputType(field)
    : field.type === 'documentExtractionResult' ? smartExtractionOutputType(field) : field.type)) return choiceTags(field, value);
  return esc(formatSmartValue(field, value));
}
export function smartButtonMarkup(field, record, editable = false, fieldsById, printButtons = false) {
  const { label, color, action, icon: iconName } = field.buttonSettings;
  const active = smartButtonEnabled(field.buttonSettings);
  const recordId = record?.id;
  const canPrint = !editable && printButtons && action?.type === 'printRecord';
  const enabled = (editable || canPrint) && !!recordId && active;
  let reason = !action ? '尚未配置执行操作' : active ? '此处无法执行按钮' : '流程尚未启用';
  const attrs = `class="sd-record-button" data-smart-button data-button-color="${esc(color)}"`;
  const content = `${iconName ? icon(iconName, 15) : ''}${esc(label)}`;
  if (!editable && recordId && active && action.type === 'openLink') {
    try {
      const href = resolveSmartButtonLink(action, id => {
        const sourceField = fieldsById?.get(id);
        if (!sourceField || record.issues?.some(issue => issue.fieldId === id)) return '';
        const value = record.values[id];
        return sourceField.type === 'url' ? smartHyperlinkAddress(value) : formatSmartValue(sourceField, value);
      });
      return `<a ${attrs} href="${esc(href)}" target="_blank" rel="noopener noreferrer">${content}</a>`;
    } catch (error) {
      reason = error.message;
    }
  }
  const inactive = action ? ' data-button-flow-disabled' : ' data-button-unconfigured';
  return `<button type="button" ${attrs}${active ? '' : inactive}${enabled
    ? ` ${canPrint ? 'data-action="run-smart-print"' : 'data-action="run-smart-button" data-write'} data-record-id="${esc(recordId)}" data-button-field-id="${esc(field.id)}"`
    : ` disabled title="${esc(reason)}"`}>${content}</button>`;
}
export function automationStatusMarkup(field, record, now, fieldsById, notificationsAvailable = false, unavailableFields, projectInbox = false) {
  const settings = field.automationSettings;
  const { trigger, triggerFieldId, contactFieldId, contactFieldIds = [contactFieldId], offsetSeconds, offsetMonths } = settings;
  const enabled = settings.enabled === true;
  const available = !enabled ? 'disabled' : notificationsAvailable ? 'active' : 'unavailable';
  const channel = [
    !enabled && '自动任务尚未启用',
    !notificationsAvailable ? '当前页面未连接通知服务' : enabled && '符合条件时可通过络简收件箱提醒',
  ].filter(Boolean).join('。');
  const status = (state, label, reason = channel) => {
    const readiness = state === 'awaiting-recipient' ? 'inactive'
      : ['inactive', 'filtered'].includes(state) ? state : available === 'active' && state === 'expired' ? 'expired' : available;
    const timing = ['pending', 'due', 'expired'].includes(state);
    if (timing && readiness === 'disabled') label += ' · 未启用';
    if (timing && readiness === 'unavailable') label += ' · 未连接';
    const description = `${label}。${reason}`;
    return `<span class="sd-note sd-automation-status" data-automation-status="${state}" data-automation-availability="${readiness}"`
      + ` tabindex="0" aria-description="${esc(description)}" data-automation-description="${esc(description)}">${icon('bell', 15)}<span>${label}</span></span>`;
  };
  const date = trigger === 'dueDate' ? smartAutomationScheduledDate(record.values[triggerFieldId], settings) : null;
  const missingDate = trigger === 'dueDate' && !date;
  const missingContact = !projectInbox && !contactFieldIds.some(id => readSmartContacts(record.values[id]).length > 0);
  const unreadable = id => unavailableFields?.has(id) || record.issues?.some(issue => issue.fieldId === id);
  const conditionSource = settings.conditions?.find(rule => unreadable(rule.fieldId))?.fieldId;
  const triggerSources = settings.triggerFieldIds ?? [triggerFieldId];
  const unreadableSources = conditionSource ? [conditionSource]
    : trigger === 'updated' && triggerSources.every(unreadable) ? triggerSources : [];
  if (missingDate || missingContact) {
    const missingFields = [];
    if (missingDate) {
      const title = fieldsById?.get(triggerFieldId)?.title;
      missingFields.push(title ? `「${title}」` : '到期日期');
    }
    if (missingContact) {
      const titles = contactFieldIds.map(id => fieldsById?.get(id)?.title).filter(Boolean);
      missingFields.push(titles.length ? titles.map(title => `「${title}」`).join('或') : '通知联系人');
    }
    const reason = `请填写${missingFields.join('和')}。${channel}`;
    if (trigger === 'updated' && available === 'active' && !unreadableSources.length) {
      return status('awaiting-recipient', '已启用 · 无通知联系人', reason);
    }
    return status('inactive', '未生效', reason);
  }
  if (unreadableSources.length) {
    const names = unreadableSources.map(id => `「${fieldsById?.get(id)?.title ?? id}」`).join('、');
    return status('inactive', '未生效', `自动任务无法从已保存的数据读取${names}。`);
  }
  const unmet = settings.conditions?.find(rule => {
    const source = fieldsById?.get(rule.fieldId);
    return !source || !matchesSmartCondition(record.values[rule.fieldId], rule, source);
  });
  if (unmet) {
    const title = fieldsById?.get(unmet.fieldId)?.title ?? unmet.fieldId;
    return status('filtered', '不满足条件', `未满足「${title}」的触发条件。${channel}`);
  }
  if (!date) {
    if (!enabled) return status('disabled', '未启用');
    if (!notificationsAvailable) return status('unavailable', '未连接');
    return trigger === 'checked' && record.values[triggerFieldId] !== true ? status('waiting', '待勾选') : status('active', '已启用');
  }
  const { day, time } = date;
  const clock = now ?? smartDateTimeInShanghai();
  if (!time) {
    const today = clock.slice(0, 10), reason = `到期日期 ${day}。${channel}`;
    if (day === today) return status('due', '当天到期', reason);
    return day < today ? status('expired', '已过期', reason) : status('pending', '尚未到期', reason);
  }
  const reason = `${offsetSeconds || offsetMonths ? '触发时间' : '到期时间'} ${day} ${time}（上海时区）。${channel}`;
  return Date.parse(`${day}T${time}Z`) <= Date.parse(`${clock}Z`)
    ? status('expired', '已过期', reason) : status('pending', '尚未到期', reason);
}

export function bindSmartAutomationStatusTooltips(root) {
  const owner = root.ownerDocument, win = owner.defaultView;
  const lifetime = new win.AbortController(), { signal } = lifetime;
  let hovered, focused, popup;
  const statusAt = target => {
    const status = target?.closest?.('[data-automation-status]');
    return status?.closest('.sd-editor, [data-smart-document-view]') === root ? status : null;
  };
  function hide() {
    if (popup?.hidePopover && popup.matches(':popover-open')) popup.hidePopover();
  }
  function dismiss() {
    hovered = focused = null;
    hide();
  }
  function update() {
    if (hovered && !root.contains(hovered)) hovered = null;
    if (focused && !root.contains(focused)) focused = null;
    const status = hovered ?? focused;
    if (!status) { hide(); return; }
    if (!popup?.isConnected) {
      popup = owner.createElement('div');
      if (!popup.showPopover) { status.title = status.dataset.automationDescription; return; }
      popup.className = 'sd-automation-status-tip';
      popup.setAttribute('popover', 'manual');
      popup.setAttribute('role', 'tooltip');
      root.append(popup);
    }
    const bounds = status.getBoundingClientRect(), viewport = win.visualViewport;
    const left = (viewport?.offsetLeft ?? 0) + 8, top = (viewport?.offsetTop ?? 0) + 8;
    const right = left + (viewport?.width ?? win.innerWidth) - 16;
    const bottom = top + (viewport?.height ?? win.innerHeight) - 16;
    const centerX = Math.max(left, Math.min(bounds.left + bounds.width / 2, right));
    const centerY = Math.max(top, Math.min(bounds.top + bounds.height / 2, bottom));
    if (!bounds.width || !bounds.height || !status.contains(owner.elementFromPoint(centerX, centerY))) { hide(); return; }
    const width = Math.min(280, right - left);
    popup.textContent = status.dataset.automationDescription;
    popup.style.width = `${width}px`;
    popup.style.maxHeight = `${bottom - top}px`;
    popup.style.left = `${Math.max(left, Math.min(bounds.left, right - width))}px`;
    if (!popup.matches(':popover-open')) popup.showPopover();
    const height = popup.offsetHeight, below = bounds.bottom + 5;
    const desired = below + height > bottom ? bounds.top - height - 5 : below;
    popup.style.top = `${Math.max(top, Math.min(desired, bottom - height))}px`;
  }
  root.addEventListener('pointerover', event => {
    const status = statusAt(event.target);
    if (status && !status.contains(event.relatedTarget)) { hovered = status; update(); }
  }, { signal });
  root.addEventListener('pointerout', event => {
    const status = statusAt(event.target);
    if (status && status === hovered && !status.contains(event.relatedTarget)) { hovered = null; update(); }
  }, { signal });
  root.addEventListener('focusin', event => {
    focused = statusAt(event.target);
    if (focused || hovered) update();
  }, { signal });
  root.addEventListener('focusout', event => {
    if (focused && focused === statusAt(event.target)) { focused = null; update(); }
  }, { signal });
  function showStatus(status) {
    hovered = null;
    status.focus({ preventScroll:true });
    focused = status;
    update();
  }
  root.addEventListener('click', event => {
    const status = statusAt(event.target);
    if (status) showStatus(status);
  }, { signal });
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape') { dismiss(); return; }
    if (event.isComposing || event.defaultPrevented || !['Enter', ' '].includes(event.key)) return;
    const status = statusAt(event.target);
    if (status) {
      event.preventDefault();
      showStatus(status);
    }
  }, { signal });
  win.addEventListener('resize', update, { signal });
  win.addEventListener('scroll', update, { signal, capture:true });
  const observer = new win.MutationObserver(records => {
    if ((hovered || focused) && records.some(record => !popup?.contains(record.target))) update();
  });
  observer.observe(root, { childList:true, subtree:true });
  return () => {
    lifetime.abort();
    observer.disconnect();
    dismiss();
    popup?.remove();
  };
}
function childToggle(record, hierarchy) {
  if (!hierarchy.hasChildren(record.id)) return '';
  const collapsed = hierarchy.isCollapsed(record.id), label = `${collapsed ? '展开' : '折叠'}子记录`;
  return `<button type="button" class="sd-child-toggle" data-child-toggle="${esc(record.id)}" aria-expanded="${!collapsed}" aria-label="${label}" title="${label}">${collapsed ? '▸' : '▾'}</button>`;
}

function gridFieldSections(fields, fieldGroups = []) {
  const membership = new Map(fieldGroups.flatMap(group => group.fieldIds.map(id => [id, group])));
  const sections = [];
  for (const field of fields) {
    const group = membership.get(field.id), last = sections.at(-1);
    if (group && last?.group === group) last.fields.push(field);
    else sections.push({ group, fields: [field] });
  }
  return sections;
}

function groupRecordButton(group, context) {
  return context.editable && !context.preview ? button('add-group-record', '＋ 添加记录',
    `data-write data-group-key="${esc(group.key)}" aria-label="在${esc(groupTitle(group, context))}添加记录"`) : '';
}

function renderGrid(projection, context) {
  const { table, fields, records, groups, groupingLimited, summary, frozenFieldIds } = projection, options = context.options;
  const { fieldsById } = context;
  const fitLinkTagsToOneLine = options.rowHeight !== 'comfortable' && options.rowHeight !== 'extra';
  const hierarchy = smartRecordHierarchy(table.records, records, context.collapsedParents);
  const frozenFields = new Set(frozenFieldIds);
  const sections = gridFieldSections(fields, projection.view.options.fieldGroups);
  const stackedHeaders = sections.some(({ group }) => group && !group.collapsed);
  const columns = [];
  for (const section of sections) {
    section.start = columns.length;
    if (section.group?.collapsed) {
      columns.push({ width: 128, frozen: section.fields.every(field => frozenFields.has(field.id)) });
    } else {
      for (const field of section.fields) {
        const width = Math.max(60, Math.min(maxGridColumnWidth, Number(options.columnWidths?.[field.id] ?? field.width ?? 180)));
        columns.push({ field, width, frozen: frozenFields.has(field.id) });
      }
    }
    section.end = columns.length;
  }
  const firstFieldColumn = columns.findIndex(column => column.field);
  const columnSpan = columns.length + 1;
  const editable = context.editable && !context.preview;
  const cellAttributes = (index, style = '') => {
    if (!columns[index].frozen) return style ? ` style="${style}"` : '';
    const column = index + 1;
    return ` data-frozen-column="${column}" style="${style ? style + ';' : ''}--sd-frozen-left:var(--sd-freeze-left-${column},auto);--sd-frozen-layer:var(--sd-freeze-layer-${column},0);--sd-frozen-bg:var(--sd-freeze-bg-${column},transparent);--sd-frozen-line:var(--sd-freeze-line-${column},0px)"`;
  };
  const shown = [];
  const renderRow = (record, groupKey = '') => {
    const index = shown.push(record.id);
    const depth = hierarchy.depth(record.id);
    const leading = childToggle(record, hierarchy) || (depth ? '<span aria-hidden="true" class="sd-child-marker">↳</span>' : '');
    const addChild = context.editable && context.inlineChildRecords && hierarchy.canAddChild(record.id)
      ? button('record-sub', '＋', `class="sd-child-add" data-record-id="${esc(record.id)}" aria-label="添加子记录" title="添加子记录" data-write`) : '';
    const grip = context.editable && context.inlineChildRecords && !context.preview
      ? `<span class="sd-parent-drag" data-parent-drag="${esc(record.id)}" role="img" title="拖到目标记录可设为其子记录" aria-label="拖动第 ${index} 条记录到目标父记录">⠿</span>` : '';
    const rowNumber = editable ? `<button type="button" data-record-order-drag class="sd-record-order" title="拖动调整记录顺序，或按方向键" aria-label="移动第 ${index} 条记录">${index}</button>` : `<span>${index}</span>`;
    return `<tr data-record-row="${esc(record.id)}" data-record-order-group="${esc(groupKey)}" data-record-order-parent="${esc(record.parentId || '')}"${depth ? ` data-parent-depth="${depth}" style="--sd-child-depth:${depth}"` : ''} class="${context.selected?.has(record.id) ? 'is-selected' : ''}"><th class="sd-row-number">${context.preview ? rowNumber : `${grip}<input type="checkbox" data-select-record="${esc(record.id)}" aria-label="选择第 ${index} 条记录"${context.selected?.has(record.id) ? ' checked' : ''}>${rowNumber}${button('record-menu', '⋯', `data-record-id="${esc(record.id)}" aria-label="记录操作"`)}`}</th>${columns.map(({ field }, i) => {
      if (!field) return `<td data-grid-group-placeholder${cellAttributes(i)}></td>`;
      const sourceDeleted = smartFieldSourceDeleted(field);
      const pending = context.pending?.(table.id, record.id, field.id), value = pending ? pending.raw : record.values[field.id];
      const issues = sourceDeleted ? undefined : record.issues?.filter(issue => issue.fieldId === field.id);
      const formulaError = formulaIssueMarkup(issues?.find(issue => issue.code === 'formula'));
      const attrs = `data-cell-record="${esc(record.id)}" data-cell-field="${esc(field.id)}"`;
      const retired = isRetiredSmartField(field);
      const generated = context.editable && !context.preview && (retired || generatedGridFieldTypes.has(field.type));
      let content;
      if (sourceDeleted) {
        content = '';
      } else if (field.type === 'pageLink') {
        content = pageLinkCellMarkup(field, value, { pageLinks: context.pageLinks, attrs, editable, recordId: record.id });
      } else if (field.type === 'parentRecord') {
        content = parentRecordMarkup(record, value, table.id);
      } else if (field.type === 'automation') {
        content = automationStatusMarkup(field, record, context.automationNow, fieldsById, context.notificationsAvailable, context.unavailableAutomationFields.get(field.id), context.notificationsProjectInbox);
      } else if (field.type === 'recordLink') {
        const presentation = context.linkPresentations.get(field.id);
        const owner = { tableId: table.id, recordId: record.id };
        if (fitLinkTagsToOneLine && isAutomaticRecordLink(field) && Array.isArray(value) && value.length) {
          const labels = recordLinkMarkup(value.slice(0, maxGridLinkTags), presentation.labels, presentation, { ...owner, fieldId:field.id });
          content = `<span class="sd-link-cell sd-link-grid-cell"><span class="sd-link-grid-labels" style="--sd-link-tag-min:${minGridLinkTagWidth}px">${labels}</span>${recordLinkPreviewButton(field, value, owner, presentation)}</span>`;
        } else if (context.editable && !isAutomaticRecordLink(field)) content = editableRecordLinks(field, value, presentation, owner);
        else content = `<span class="sd-link-cell">${displayValue(field, value, presentation, owner)}</span>`;
      } else if (field.type === 'richText') {
        content = richTextCellMarkup(field, value, attrs, context.editable);
      } else if (field.type === 'attachment' || isSmartLookupField(field) && isSmartAttachmentList(value)) {
        content = attachmentCellMarkup(field, value, attrs, context.editable && field.type === 'attachment');
      } else if (field.type === 'url') {
        content = hyperlinkCellMarkup(field, value, attrs, context.editable);
      } else if (field.type === 'email') {
        content = emailCellMarkup(field, value, attrs, context.editable);
      } else if (field.type === 'signature') {
        content = signatureCellMarkup(value, attrs, context.editable);
      } else if (field.type === 'button') {
        content = smartButtonMarkup(field, record, context.editable, context.fieldsById, context.printButtons);
      } else if (context.editable && !smartReadOnlyTypes.has(field.type)) {
        content = gridInputMarkup(field, value, attrs, pending, context.personHints);
      } else {
        const display = formulaError || displayValue(field, value, undefined, undefined, context.personHints);
        const hint = generated ? ` aria-description="${generatedCellNotice}"${display ? '' : ` aria-label="${esc(field.title)}"`}`
          : isSmartPersonMetadataField(field) ? ' title="系统自动记录，不能手动编辑" aria-description="系统自动记录，不能手动编辑"' : '';
        const numericResult = field.type === 'averageScore' || field.type === 'periodGrowth';
        content = button(generated ? 'generated-cell-info' : 'record-detail', display, `class="sd-cell-value${numericResult ? ' sd-calculated-number' : ''}" data-record-id="${esc(record.id)}"${hint}`);
      }
      if (i === firstFieldColumn && (leading || addChild)) content = `<div class="sd-child-leading">${leading}<div class="sd-child-value">${content}</div>${addChild}</div>`;
      const { fillColor, textColor } = record.cellStyles?.[field.id] ?? {};
      const background = fillColor ?? colorFor(record, field, options, fieldsById);
      const ink = textColor || (background && readableInk(background));
      const style = [background && `background-color:${background}`, ink && `color:${ink}`].filter(Boolean).join(';');
      const transferAddress = ` data-grid-field-id="${esc(field.id)}"${context.editable && !canClearSmartCell(field) ? ' data-grid-preserve' : ''}${context.preview ? '' : ' tabindex="-1"'}`;
      return `<td${transferAddress}${cellAttributes(i, style)}${background ? ' data-smart-cell-fill' : ''}${textColor ? ' data-smart-cell-text-color' : ''}${generated ? ' data-generated-cell' : ''} class="${issues?.length ? ' has-error' : ''}"${issues?.length ? ` title="${esc(issues.map(issue => issue.message).join('\n'))}"` : ''}>${content}${issues?.length && !formulaError ? `<span class="sd-cell-error" data-smart-issue role="img" aria-label="${esc(issues.map(i=>i.message).join('；'))}">!</span>` : ''}</td>`;
    }).join('')}</tr>`;
  };
  const renderGroups = items => items.map(group => {
    if (!group.records.some(record => hierarchy.visible.has(record.id))) return '';
    const collapsed = context.collapsed?.has(group.key);
    const heading = `<tr class="sd-group-row"><th colspan="${columnSpan}"><button type="button" data-group-toggle="${esc(group.key)}" aria-expanded="${!collapsed}">${collapsed ? '▸' : '▾'} ${esc(groupTitle(group, context))} <span>${group.count}</span></button></th></tr>`;
    if (collapsed) return heading;
    const rows = group.children?.length ? renderGroups(group.children) : hierarchy.rows(group.records).map(record => renderRow(record, group.key)).join('');
    const control = groupRecordButton(group, context);
    const add = control ? `<tr class="sd-grid-add-record sd-grid-add-group-record"><td colspan="${columnSpan}">${control}</td></tr>` : '';
    return heading + rows + add;
  }).join('');
  const summaries = columns.map(({ field }, index) => {
    if (!field) return `<td data-grid-group-placeholder${cellAttributes(index)}></td>`;
    const item = summary[field.id], aggregate = options.summaries?.[field.id] || (['number','currency','percent','progress','rating'].includes(field.type) ? 'sum' : 'filled');
    const labels = { count: '计数', filled: '非空', sum: '合计', average: '平均', min: '最小', max: '最大' };
    const value = item?.[aggregate];
    const text = `${labels[aggregate] || '计数'} ${esc(typeof value === 'number' ? Number(value.toFixed(4)) : value ?? '—')}`;
    return `<td${cellAttributes(index)}>${context.preview ? `<span>${text}</span>` : `<button type="button" data-action="summary" data-field-id="${esc(field.id)}">${text}</button>`}</td>`;
  }).join('');
  const addRecord = editable ? `<tr class="sd-grid-add-record"><td colspan="${columnSpan}">${button('add-record', '＋ 添加记录', 'data-write')}</td></tr>` : '';
  const addField = editable ? `<div class="sd-grid-field-edge">${button('field-add', '+', 'data-write aria-label="添加字段" title="添加字段"')}</div>` : '';
  const rowSpan = stackedHeaders ? ' rowspan="2"' : '';
  const stripeStyle = color => color ? `--sd-header-color:${color}` : '';
  const fieldHeader = (i, span = '') => {
    const { field, width } = columns[i];
    const fieldAttr = `data-field-id="${esc(field.id)}"`;
    const color = options.headerColors?.[field.id];
    const sourceDeleted = smartFieldSourceDeleted(field);
    const canEditSettings = editable && !isRetiredSmartField(field);
    const warning = sourceDeleted ? '<span class="sd-field-source-alert" aria-hidden="true">!</span>' : '';
    const text = `${warning}<span class="sd-field-icon">${smartFieldIcon(field)}</span>${esc(field.title)}${field.required ? '<span class="sd-required">*</span>' : ''}`;
    const hint = sourceDeleted ? ` title="${smartFieldSourceDeletedMessage}" aria-label="${esc(field.title)}，${smartFieldSourceDeletedMessage}${canEditSettings ? '，重新设置字段' : ''}"` : '';
    const content = canEditSettings ? button('field-edit', text, fieldAttr + hint)
      : `<span class="sd-field-label"${sourceDeleted ? ` role="img" tabindex="0"${hint}` : ''}>${text}</span>`;
    const menu = context.preview ? '' : button('field-menu', '⌄', `class="sd-field-menu-button" ${fieldAttr} aria-haspopup="menu" aria-label="${esc(field.title)}的字段操作"`);
    const handle = editable ? `<span class="sd-column-resize" data-resize-field="${esc(field.id)}" data-grid-column="${i + 1}" data-start-width="${width}" title="拖动调整列宽"></span>` : '';
    const selected = context.selectedGridFields?.has(field.id) ? ' data-field-selected' : '';
    const movable = editable ? ' data-move-column' : '';
    return `<th scope="col" ${fieldAttr}${span}${selected}${movable}${sourceDeleted ? ' data-smart-source-deleted' : ''}${color ? ' data-header-colored' : ''}${cellAttributes(i, stripeStyle(color))}>${content}${fieldDescriptionMarkup(field)}${menu}${handle}</th>`;
  };
  const firstHeaders = [], memberHeaders = [];
  for (const { group, start, end } of sections) {
    if (!group) {
      firstHeaders.push(fieldHeader(start, rowSpan));
      continue;
    }
    const id = esc(group.id), title = esc(group.title);
    const actionLabel = `${group.collapsed ? '展开' : '收起'}编组 ${title}`;
    const groupAttr = `data-field-group-id="${id}"`;
    const toggle = button('field-group-toggle', `${icon(group.collapsed ? 'chevron' : 'down', 14)}${icon('grid', 14)}<span>${title}</span>`, `${groupAttr} aria-expanded="${!group.collapsed}" aria-label="${actionLabel}" title="${actionLabel}"`);
    const menu = editable ? button('field-group-menu', icon('more', 15), `${groupAttr} aria-haspopup="menu" aria-label="${title}的编组操作" title="${title}的编组操作"`) : '';
    const stripe = stripeStyle(group.headerColor);
    const geometry = group.collapsed ? `scope="col"${rowSpan} data-grid-group-placeholder${cellAttributes(start, stripe)}`
      : `scope="colgroup" colspan="${end - start}"${columns[end - 1].frozen ? ` data-frozen-group-start="${start + 1}" data-frozen-group-end="${end}"` : ''}${stripe ? ` style="${stripe}"` : ''}`;
    firstHeaders.push(`<th ${geometry} data-grid-field-group="${id}"${stripe ? ' data-header-colored' : ''}><div class="sd-grid-group-heading">${toggle}${menu}</div></th>`);
    if (!group.collapsed) for (let index = start; index < end; index++) memberHeaders.push(fieldHeader(index));
  }
  const rows = groups.length ? renderGroups(groups) : hierarchy.rows(records).map(record => renderRow(record)).join('');
  const groupingNotice = groupingLimited ? `<tr><td colspan="${columnSpan}"><p class="sd-note" data-grouping-limit role="status">多选分组结果超出显示上限，已按记录列表显示筛选结果。可减少分组层级或缩小筛选范围。</p></td></tr>` : '';
  const selectAll = context.preview ? '#' : `<input type="checkbox" data-select-all aria-label="选择全部显示记录"${shown.length && shown.every(id => context.selected?.has(id)) ? ' checked' : ''}>`;
  const empty = records.length ? '' : `<tr><td colspan="${columnSpan}" class="sd-empty">没有符合条件的记录</td></tr>`;
  const colTags = columns.map(({ width }) => `<col style="width:${width}px">`);
  const rowNumberCol = '<col style="width:70px">';
  const colgroups = stackedHeaders ? `<colgroup>${rowNumberCol}</colgroup>${sections.map(({ start, end }) => `<colgroup>${colTags.slice(start, end).join('')}</colgroup>`).join('')}`
    : `<colgroup>${rowNumberCol}${colTags.join('')}</colgroup>`;
  const dataGrid = `<table data-author-table="${esc(table.id)}" class="sd-grid sd-row-${esc(options.rowHeight || 'standard')}"${stackedHeaders ? ' data-stacked-field-headers' : ''} style="width:${columns.reduce((sum, { width }) => sum + width, 70)}px">
    ${colgroups}
    <thead><tr><th class="sd-row-number"${rowSpan}>${selectAll}</th>${firstHeaders.join('')}</tr>${stackedHeaders ? `<tr>${memberHeaders.join('')}</tr>` : ''}</thead>
    <tbody>${groupingNotice}${rows}${empty}${addRecord}</tbody>
    <tfoot data-smart-summary><tr><th>${records.length} 条</th>${summaries}</tr></tfoot>
  </table>`;
  return `<div class="sd-grid-scroll" data-smart-grid tabindex="0" aria-label="表格，可横向与纵向滚动">${editable ? `<div class="sd-grid-sheet">${dataGrid}${addField}</div>` : dataGrid}</div>`;
}
function titleField(projection) { return projection.table.fields.find(field => field.id === projection.view.options?.titleFieldId) || projection.fields[0] || projection.table.fields[0]; }
function card(record, projection, context, draggable = false) {
  const preferredTitle = titleField({ ...projection, view: { ...projection.view, options: context.options } });
  const field = preferredTitle.type === 'button' ? projection.fields.find(item => item.type !== 'button') : preferredTitle;
  const cover = projection.table.fields.find(f => f.id === context.options.coverFieldId && f.type !== 'button');
  const coverValue = cover && record.values[cover.id];
  const attachmentCover = cover?.type === 'attachment' && isSmartAttachmentList(coverValue)
    ? coverValue.find(file => projectAssetMime(file.name, file.mime).startsWith('image/') && attachmentPreviewURL(file)) : null;
  const rawCover = attachmentCover ? attachmentPreviewURL(attachmentCover) : cover?.type === 'url' ? smartHyperlinkAddress(coverValue) : coverValue;
  const safeCover = attachmentCover || typeof rawCover === 'string' && /^(https?:\/\/|data:image\/(png|jpeg|webp|gif);base64,)/i.test(rawCover) && !/[\u0000-\u001f]/.test(rawCover);
  const value = field && record.values[field.id];
  const title = field && (['select', 'multiSelect'].includes(field.type) ? choiceTags(field, value)
    : recordTitleMarkup(field, record, context.linkPresentations.get(field.id), context.personHints));
  const visible = [], overflow = [];
  for (const f of projection.fields.filter(f => f.id !== field?.id && f.id !== cover?.id)) {
    const value = record.values[f.id];
    const display = formulaErrorMarkup(f, record) || (f.type === 'automation' ? automationStatusMarkup(f, record, context.automationNow, context.fieldsById, context.notificationsAvailable, context.unavailableAutomationFields.get(f.id), context.notificationsProjectInbox)
      : f.type === 'parentRecord' ? parentRecordMarkup(record, value, projection.table.id)
      : f.type === 'button' ? smartButtonMarkup(f, record, context.editable, context.fieldsById, context.printButtons)
      : f.type === 'attachment' || isSmartLookupField(f) && isSmartAttachmentList(value) ? attachmentCellMarkup(f, value)
      : displayValue(f, value, context.linkPresentations.get(f.id), { tableId: projection.table.id, recordId: record.id, pageLinks: context.pageLinks }, context.personHints)) || '—';
    const group = visible.length < 3 || ['button','automation'].includes(f.type) ? visible : overflow;
    group.push(`<div class="sd-card-field">${context.options.showFieldNames !== false ? `<span>${esc(f.title)}${fieldDescriptionMarkup(f)}</span>` : ''}<div>${display}</div></div>`);
  }
  if (overflow.length===1) visible.push(overflow.pop());
  const fields = visible.join('') + (overflow.length ? `<details class="sd-card-more"><summary>更多字段 · ${overflow.length}</summary>${overflow.join('')}</details>` : '');
  const coverImage = safeCover ? attachmentImageMarkup(attachmentCover || {}, rawCover, { cover: true }) : '';
  return `<article class="sd-record-card" data-card-record="${esc(record.id)}"${draggable && context.editable ? ' draggable="true"' : ''}>${coverImage}<button type="button" class="sd-card-title" data-action="record-detail" data-record-id="${esc(record.id)}">${title || '未命名记录'}</button>${record.issues?.length ? `<p class="sd-error" data-smart-issue>${esc(record.issues.map(i=>i.message).join('；'))}</p>` : ''}${fields}</article>`;
}
function renderKanban(projection, context) {
  const field = smartKanbanGroupField(projection.table.fields, context.options.groupFieldId);
  if (!field) return '<div class="sd-empty">请在“视图设置”选择单选或联系人分组字段。</div>';
  const select = field.type === 'select';
  const selectable = select && !field.choiceReference;
  const options = field.choiceReference ? [...new Set(projection.records.map(record => record.values[field.id]).filter(Boolean))] : field.options;
  const columns = select ? [...options, ''].map(value => ({
    value, label: value || '未分组', records: projection.records.filter(record => (record.values[field.id] ?? '') === value),
    key:projection.groups.find(group => (group.value ?? '') === value)?.key,
  })) : projection.groups.map(group => ({ ...group, label:groupTitle(group, context) }));
  return `<div class="sd-kanban" data-smart-kanban>${columns.map(({ value, label, records, key }) => {
    const attributes = selectable ? `data-drop-field="${esc(field.id)}" data-drop-value="${esc(value)}"` : `data-kanban-member="${esc(value)}"`;
    const add = !context.editable || context.preview ? '' : selectable ? button('add-record', '＋ 添加记录', `data-write data-default-field="${esc(field.id)}" data-default-value="${esc(value)}"`) :
      key ? groupRecordButton({ key, label }, context) : '';
    const identity = !select && value && label !== value ? ` title="${esc(value)}"` : '';
    return `<section class="sd-kanban-column" ${attributes}><h3${identity}><span class="sd-color-dot"></span>${esc(label)}<small>${records.length}</small></h3><div class="sd-kanban-cards">${records.map(record => card(record, projection, context, selectable)).join('')}</div>${add}</section>`;
  }).join('')}</div>`;
}
function dateOnly(value) { return smartDateParts(value)?.day ?? ''; }
function recordTitleMarkup(field, record, presentation, personHints) {
  const value = record.values[field.id];
  if (isSmartPersonMetadataField(field)) return smartActorMarkup(value, personHints);
  if (field.type === 'contact') return esc((value ?? []).map(person => personDisplayLabel(person, personHints)).join('、'));
  if (presentation?.resourceId && Array.isArray(value)) return esc(value.map(id => recordLinkLabel(presentation, id)).join('、'));
  return formulaErrorMarkup(field, record) || esc(formatSmartValue(field, value));
}
function today() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
function timelineStyle(color) {
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return '';
  return ` style="--sd-timeline-bg:${color};--sd-timeline-ink:${readableInk(color)}"`;
}
function renderCalendarWeeks(dates, intervals, dateCell, recordButton) {
  return Array.from({ length: dates.length / 7 }, (_, index) => {
    const week = dates.slice(index * 7, (index + 1) * 7);
    const monday = week[0].iso, sunday = week[6].iso;
    const spans = intervals.flatMap(({ record, begin, end }) => {
      if (begin > end || begin > sunday || end < monday) return [];
      return [{ record, first: week.findIndex(day => day.iso >= begin), last: week.findLastIndex(day => day.iso <= end) }];
    }).sort((left, right) => left.first - right.first);
    const laneEnds = [];
    const bars = spans.map(({ record, first, last }) => {
      const openLane = laneEnds.findIndex(end => end < first);
      const lane = openLane === -1 ? laneEnds.length : openLane;
      laneEnds[lane] = last;
      return recordButton(record, ` class="sd-calendar-week-bar" data-calendar-week-bar data-calendar-start="${week[first].iso}" data-calendar-end="${week[last].iso}" data-calendar-lane="${lane + 1}" style="grid-column:${first + 1}/${last + 2};grid-row:${lane + 2}"`);
    }).join('');
    const columns = week.map((day, column) => dateCell(day, '', ` style="grid-column:${column + 1}"`)).join('');
    return `<div class="sd-calendar-week" data-calendar-week="${monday}" style="--sd-calendar-lanes:${Math.max(1, laneEnds.length)}">${columns}${bars}</div>`;
  }).join('');
}
function renderCalendar(projection, context) {
  const dateField = context.options.dateFieldId || context.options.startFieldId || projection.table.fields.find(field => field.type === 'date')?.id;
  const currentDate = today();
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(context.month || '') ? context.month : currentDate.slice(0, 7);
  const first = new Date(`${month}-01T00:00:00Z`), start = new Date(first);
  start.setUTCDate(1 - (first.getUTCDay() + 6) % 7);
  const title = titleField({ ...projection, view: { options: context.options } });
  const intervals = projection.records.flatMap(record => {
    const begin = dateOnly(record.values[dateField]);
    if (!begin) return [];
    return [{ record, begin, end: dateOnly(record.values[context.options.endFieldId]) || begin }];
  });
  const undated = projection.records.length - intervals.length;
  const navigation = `<div class="sd-date-nav">${button('month-prev', '‹', 'aria-label="上个月"')}${button('month-today', '今天')}<input type="month" data-calendar-month value="${month}" aria-label="月份">${button('month-next', '›', 'aria-label="下个月"')}<span>${undated ? `${undated} 条无日期` : ''}</span></div>`;
  if (!dateField) return `<div class="sd-calendar" data-smart-calendar>${navigation}<p class="sd-empty">请在“视图设置”选择日期字段。</p></div>`;
  const weekdays = ['一', '二', '三', '四', '五', '六', '日'].map(day => `<div class="sd-weekday">周${day}</div>`).join('');
  const dates = Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start);
    date.setUTCDate(date.getUTCDate() + index);
    return { iso: date.toISOString().slice(0, 10), day: date.getUTCDate() };
  });
  function recordButton(record, attributes = '') {
    const label = recordTitleMarkup(title, record, context.linkPresentations.get(title.id), context.personHints) || '未命名记录';
    return `<button type="button"${attributes} data-action="record-detail" data-record-id="${esc(record.id)}">${label}</button>`;
  }
  function dateCell({ iso, day }, records, attributes = '') {
    const addRecord = context.editable ? button('add-record', '＋', `data-default-field="${esc(dateField)}" data-default-value="${iso}" aria-label="在 ${iso} 添加记录"`) : '';
    const outside = iso.slice(0, 7) !== month ? ' is-outside' : '', todayClass = iso === currentDate ? ' is-today' : '';
    return `<div class="sd-calendar-day${outside}${todayClass}"${[0,6].includes(new Date(iso).getUTCDay()) ? ' data-weekend' : ''}${attributes} data-calendar-date="${iso}"><span>${day}</span>${records}${addRecord}</div>`;
  }
  const weekBars = context.options.calendarLayout === 'weekBars';
  const grid = weekBars ? renderCalendarWeeks(dates, intervals, dateCell, recordButton) : dates.map(date => {
    const records = intervals.filter(({ begin, end }) => date.iso >= begin && date.iso <= end);
    return dateCell(date, records.map(({ record }) => recordButton(record)).join(''));
  }).join('');
  return `<div class="sd-calendar" data-smart-calendar${timelineStyle(context.options.timelineColor)}>${navigation}<div class="sd-calendar-grid${weekBars ? ' sd-calendar-week-bars' : ''}">${weekdays}${grid}</div></div>`;
}
function renderGantt(projection, context) {
  const hierarchy = smartRecordHierarchy(projection.table.records, projection.records, context.collapsedParents);
  const dates = projection.table.fields.filter(field => field.type === 'date'), startId = context.options.startFieldId || dates[0]?.id, endId = context.options.endFieldId || dates[1]?.id || startId;
  const valid = projection.records.filter(record => dateOnly(record.values[startId]));
  if (!startId) return '<div class="sd-empty" data-smart-gantt>请在“视图设置”选择起止日期字段。</div>';
  const all = valid.flatMap(record => {
    const start = dateOnly(record.values[startId]);
    return [start, dateOnly(record.values[endId]) || start];
  }).sort();
  const begin = context.ganttStart || all[0] || today();
  const dayMilliseconds = 86400000, dayWidth = 34;
  const origin = Date.parse(begin), days = 45, title = titleField({ ...projection, view: { options: context.options } });
  const shadeWeekends = context.options.shadeWeekends === true;
  const mondayOffset = (new Date(origin).getUTCDay() + 6) % 7;
  const weekendStyle = shadeWeekends ? `;--sd-gantt-weekend-offset:${-mondayOffset * dayWidth}px` : '';
  const hasFieldSettings = context.options.hiddenFieldIds !== undefined || context.options.fieldOrder !== undefined;
  const lead = hasFieldSettings && projection.fields.length ? projection.fields : [title];
  const widths = lead.map(field => context.options.columnWidths?.[field.id] ?? field.width ?? (field.id === title.id ? 200 : 150));
  const leadWidth = widths.reduce((sum, width) => sum + width, 0);
  const leadColumns = widths.map(width => `${width}px`).join(' ');
  const leadHeader = lead.map(field => `<strong data-gantt-lead-field="${esc(field.id)}">${esc(field.title)}${fieldDescriptionMarkup(field)}</strong>`).join('');
  const titleVisible = lead.some(field => field.id === title.id);

  function renderRow(record, depth = 0) {
    const startDate = dateOnly(record.values[startId]), endDate = dateOnly(record.values[endId]) || startDate;
    const start = Date.parse(startDate), end = Date.parse(endDate);
    const left = (start - origin) / dayMilliseconds, width = Math.max(1, (end - start) / dayMilliseconds + 1);
    const recordId = esc(record.id), label = recordTitleMarkup(title, record, context.linkPresentations.get(title.id), context.personHints);
    let track = '';
    if (end < start) track = '<span class="sd-error">结束早于开始</span>';
    else if (Number.isFinite(start) && left < days && left + width > 0) {
      const visibleStart = Math.max(0, left), visibleWidth = Math.min(days - visibleStart, width + Math.min(0, left));
      track = `<button type="button" class="sd-gantt-bar" data-action="record-detail" data-record-id="${recordId}" style="left:${visibleStart * dayWidth}px;width:${visibleWidth * dayWidth - 4}px" title="${esc(startDate)} 至 ${esc(endDate)}">${label}</button>`;
    }
    const leadCells = lead.map((field, index) => {
      const value = record.values[field.id];
      if (field.type === 'automation') return `<div>${automationStatusMarkup(field, record, context.automationNow, context.fieldsById, context.notificationsAvailable, context.unavailableAutomationFields.get(field.id), context.notificationsProjectInbox)}</div>`;
      if (field.type === 'parentRecord') return `<div>${parentRecordMarkup(record, value, projection.table.id) || '—'}</div>`;
      if (field.id === title.id) return `<button type="button" data-action="record-detail" data-record-id="${recordId}">${label || '未命名记录'}</button>`;
      const link = context.linkPresentations.get(field.id);
      const display = formulaErrorMarkup(field, record) || displayValue(field, value, link, { tableId: projection.table.id, recordId: record.id, pageLinks: context.pageLinks }, context.personHints) || '—';
      const formatted = link ? '' : esc(formatSmartValue(field, value));
      if (index === 0 && !titleVisible && !link && !['url', 'email', 'signature', 'button'].includes(field.type)) return `<button type="button" data-action="record-detail" data-record-id="${recordId}" title="${formatted}">${display}</button>`;
      return `<div title="${formatted}">${display}</div>`;
    });
    const toggle = childToggle(record, hierarchy);
    if (toggle) leadCells[0] = `<div class="sd-child-leading">${toggle}<div class="sd-child-value">${leadCells[0]}</div></div>`;
    depth += hierarchy.depth(record.id);
    const indent = depth ? ` data-gantt-depth="${depth}" style="--sd-gantt-depth:${depth}"` : '';
    return `<div class="sd-gantt-row" data-gantt-record-row="${recordId}"${indent}><div class="sd-gantt-lead">${leadCells.join('')}</div><div class="sd-gantt-track">${track}</div></div>`;
  }

  function renderGroups(groups, depth = 0, path = '') {
    return groups.map((group, i) => {
      if (!group.records.some(record => hierarchy.visible.has(record.id))) return '';
      const id = `${path}/${i}:${group.key}`, collapsed = context.collapsed?.has(id);
      const heading = `<div class="sd-gantt-row sd-gantt-group" data-gantt-group-depth="${depth}" style="--sd-gantt-depth:${depth}"><div class="sd-gantt-lead"><button type="button" data-group-toggle="${esc(id)}" aria-expanded="${!collapsed}">${collapsed ? '▸' : '▾'} <span>${esc(groupTitle(group, context))}</span> <small>${group.count}</small></button></div><div class="sd-gantt-track"></div></div>`;
      if (collapsed) return heading;
      const rows = group.children.length ? renderGroups(group.children, depth + 1, id) : hierarchy.rows(group.records).map(record => renderRow(record, depth + 1)).join('');
      const control = groupRecordButton(group, context);
      const add = control ? `<div class="sd-gantt-row sd-gantt-group-add"><div class="sd-gantt-lead">${control}</div><div class="sd-gantt-track"></div></div>` : '';
      return heading + rows + add;
    }).join('');
  }

  const todayIndex = (Date.parse(today()) - origin) / dayMilliseconds;
  const todayStyle = todayIndex >= 0 && todayIndex < days ? `;--sd-today-x:${(todayIndex + .5) * dayWidth}px` : '';
  const header = Array.from({ length: days }, (_, i) => {
    const date = new Date(origin + i * dayMilliseconds);
    const weekend = shadeWeekends && (mondayOffset + i) % 7 >= 5 ? ' class="sd-gantt-weekend"' : '';
    return `<span${weekend}${i === todayIndex ? ' aria-current="date"' : ''}>${date.getUTCMonth() + 1}/${date.getUTCDate()}</span>`;
  }).join('');
  const rows = projection.groups.length ? renderGroups(projection.groups) : hierarchy.rows(projection.records).map(record => renderRow(record)).join('');
  return `<div class="sd-gantt" data-smart-gantt${shadeWeekends ? ' data-gantt-shade-weekends' : ''}${timelineStyle(context.options.timelineColor)}><div class="sd-date-nav">${button('gantt-prev', '‹', 'aria-label="向前两周"')}${button('gantt-today', '今天')}<label>起始 <input type="date" data-gantt-start value="${esc(begin)}"></label>${button('gantt-next', '›', 'aria-label="向后两周"')}<span>${projection.records.length - valid.length} 条无开始日期</span></div><div class="sd-gantt-scroll"><div class="sd-gantt-content" style="--sd-days:${days};--sd-gantt-lead-width:${leadWidth}px;--sd-gantt-lead-columns:${leadColumns};--sd-gantt-lead-count:${lead.length}${weekendStyle}${todayStyle}"><div class="sd-gantt-header"><div class="sd-gantt-lead">${leadHeader}</div><div>${header}</div></div>${rows}</div></div></div>`;
}
const recordCreatorNote = actorContact => actorContact ? '提交时使用添加记录的人' : '当前会话没有可用的联系人身份';

export function clearRecordFormDefault(input) {
  if (input.hasAttribute('data-form-use-record-date')) {
    input.removeAttribute('data-form-use-record-date');
    input.closest('label')?.querySelector('[data-form-date-note]')?.remove();
  }
  if (input.hasAttribute('data-form-use-record-creator')) {
    input.removeAttribute('data-form-use-record-creator');
    input.closest('.sd-contact-entry')?.querySelector('[data-form-creator-note]')?.remove();
  }
}

export function refreshRecordFormContactDefaults(root, actorContact) {
  for (const input of root.querySelectorAll('[data-form-use-record-creator]')) {
    const container = input.parentElement;
    const focused = container.querySelector('[data-contact-labels]').contains(input.ownerDocument.activeElement);
    setSmartContactSelection(input, actorContact ? [actorContact] : []);
    input.closest('.sd-contact-entry').querySelector('[data-form-creator-note]').textContent = recordCreatorNote(actorContact);
    if (focused) container.querySelector('[data-contact-open]').focus({ preventScroll: true });
  }
}

function formDerivedField(field) {
  return isAutomaticRecordLink(field) || isSmartLookupField(field);
}

export function recordFormFields(fields, { formValues, linkPresentations, renderRecordLink, actorContact, tableId, showDerived = false, fieldAttribute = 'data-form-field', pageLinks } = {}) {
  return fields.map(field => {
    if (smartFieldSourceDeleted(field)) return showDerived ? `<div class="sd-form-derived"><span>${esc(field.title)}</span><small class="sd-note">${smartFieldSourceDeletedMessage}</small></div>` : '';
    if (formDerivedField(field)) {
      if (!showDerived) return '';
      const output = `<output aria-label="${esc(field.title)}" data-form-derived="${esc(field.id)}">—</output>`;
      const display = isAutomaticRecordLink(field)
        ? `<div class="sd-form-derived-link">${output}<span data-form-derived-preview="${esc(field.id)}"></span></div>`
        : output;
      return `<div class="sd-form-derived"><span>${esc(field.title)}</span>${display}</div>`;
    }
    if (smartReadOnlyTypes.has(field.type)) return '';
    if (field.choiceReference) return `<div class="sd-form-derived"><span>${esc(field.title)}</span><small class="sd-note" data-form-choice-reference>在表格中填写引用选项</small></div>`;
    const hasDraft = Object.hasOwn(formValues ?? {}, field.id);
    const usesRecordDate = field.dateDefault === 'recordCreated' && !hasDraft;
    const usesRecordCreator = field.contactDefault === 'recordCreator' && !hasDraft;
    const value = hasDraft ? formValues[field.id] : usesRecordCreator && actorContact ? [actorContact] : field.defaultValue;
    const fieldTable = ['attachment', 'department'].includes(field.type) && tableId ? ` data-${field.type}-table="${esc(tableId)}"` : '';
    const attrs = `${fieldAttribute}="${esc(field.id)}"${usesRecordDate ? ' data-form-use-record-date' : ''}${usesRecordCreator ? ' data-form-use-record-creator' : ''}${fieldTable}`;
    const note = usesRecordDate ? '<small class="sd-note" data-form-date-note>提交时使用添加记录的日期</small>'
      : usesRecordCreator ? `<small class="sd-note" data-form-creator-note>${recordCreatorNote(actorContact)}</small>` : '';
    if (field.type === 'address') {
      const initial = hasDraft ? value : smartAddressPresetDefault(field.addressSettings) ?? value;
      return `<div class="sd-address-form-field"><span>${esc(field.title)}${field.required ? '<b class="sd-required">*</b>' : ''}</span>${addressCellMarkup(field, initial, attrs, true, { prefill: !hasDraft })}</div>`;
    }
    const link = linkPresentations?.get(field.id);
    const control = field.type === 'recordLink' && renderRecordLink
      ? renderRecordLink(field, value, attrs)
      : link ? recordLinkControl(field, value, link, attrs, '', tableId) : inputMarkup(field, value, attrs, { pageLinks });
    const entry = `<span>${esc(field.title)}${field.required ? '<b class="sd-required">*</b>' : ''}</span>${control}${note}`;
    return field.type === 'contact' ? `<div class="sd-contact-entry">${entry}</div>` : `<label>${entry}</label>`;
  }).join('');
}

export function addressCellMarkup(field, value, attrs = '', editable = false, { preset = false, prefill = false } = {}) {
  const settings = field.addressSettings;
  const prefillValue = prefill && settings?.usePreset ? { districts: settings.preset.districts } : null;
  const text = smartAddressText(value ?? prefillValue);
  const display = `<span data-address-display title="${esc(text)}">${esc(text || (editable ? preset ? '选择预设地区' : '选择地址' : ''))}</span>`;
  if (!editable) return text ? display : '';
  const config = JSON.stringify({ settings, preset, required: !!field.required });
  return `<span class="sd-address-cell" data-address-control data-address-config="${esc(config)}">
    <input type="hidden" ${attrs} data-address-value value="${value ? esc(JSON.stringify(value)) : ''}">
    <button type="button" data-address-open data-write aria-haspopup="dialog" aria-expanded="false" aria-label="选择${esc(field.title)}" aria-description="${esc(text)}">${display}<span aria-hidden="true">⌄</span></button>
  </span>`;
}

function renderForm(projection, { editable, formValues, linkPresentations, actorContact, pageLinks }) {
  if (!editable) return '<div class="sd-form-view" data-smart-form><p class="sd-empty">此表单当前为只读。请联系项目编辑者添加记录。</p></div>';
  const fields = recordFormFields(projection.fields, { formValues, linkPresentations, actorContact, tableId: projection.table.id, showDerived: true, pageLinks });
  return `<div class="sd-form-view" data-smart-form><form data-record-form><h3>添加记录</h3>${fields}<p data-form-derived-status class="sd-error" role="status" hidden></p><p data-form-error class="sd-error" role="alert"></p><button type="submit" class="sd-primary">提交记录</button>${button('form-cancel','取消输入')}</form></div>`;
}

function renderGallery(projection, context) {
  const cards = records => records.map(record => card(record, projection, context)).join('');
  const groups = items => items.map(group => {
    const collapsed = context.collapsed?.has(group.key);
    const toggle = `<button type="button" data-group-toggle="${esc(group.key)}" aria-expanded="${!collapsed}">${collapsed ? '▸' : '▾'} ${esc(groupTitle(group, context))} <small>${group.count}</small></button>`;
    return `<section class="sd-gallery-group">${toggle}${collapsed ? '' : `<div class="sd-gallery-group-cards">${group.children.length ? groups(group.children) : cards(group.records)}</div>${groupRecordButton(group, context)}`}</section>`;
  }).join('');
  const content = projection.groups.length ? groups(projection.groups) : cards(projection.records);
  return `<div class="sd-gallery" data-smart-gallery>${content || '<div class="sd-empty">没有符合条件的记录</div>'}</div>`;
}

export function renderSmartBody(document, { tableId, viewId, search = '', options, viewerContactId, ...context } = {}) {
  // Resolve page links before projecting so filtering, sorting and grouping use page titles.
  const resolvedPageLinks = context.pageLinks ?? context.getPageLinks?.() ?? [];
  const projection = projectSmartTable(document, { tableId, viewId, search, options, viewerContactId, pageLinks: resolvedPageLinks });
  context.pageLinks = resolvedPageLinks;
  context.options = { ...projection.view.options, ...options };
  context.fieldsById = new Map(projection.table.fields.map(field => [field.id, field]));
  context.personHints = tablePersonHints(projection.table);
  context.unavailableAutomationFields = smartAutomationUnavailableFields(document, projection.table);
  if (projection.fields.some(field => field.automationSettings?.trigger === 'dueDate')) context.automationNow = smartDateTimeInShanghai();
  context.linkPresentations = recordLinkPresentations(projection.table, document, projection.table.fields);
  context.pageLinks = context.pageLinks ?? context.getPageLinks?.() ?? [];
  let html;
  switch (projection.view.type) {
    case 'flow': html = renderTaskFlow(projection, context, choiceTags); break;
    case 'kanban': html = renderKanban(projection, context); break;
    case 'calendar': html = renderCalendar(projection, context); break;
    case 'gantt': html = renderGantt(projection, context); break;
    case 'gallery': html = renderGallery(projection, context); break;
    case 'form': html = renderForm(projection, context); break;
    default: html = renderGrid(projection, context);
  }
  return { html, projection };
}

