import { SMART_DOCUMENT_LIMITS, SMART_FIELD_TYPES, isAutomaticRecordLink } from './core/smart-document.js';
import { plainSmartRichText } from './core/smart-document-rich-text.js';
import { normalizeSmartHyperlinkButtonText, smartHyperlinkAddress, SMART_HYPERLINK_BUTTON_MAX, SMART_HYPERLINK_TEXT_MAX } from './core/smart-document-hyperlink.js';
import { bindSmartCascadeSettings, cascadeSettingsMarkup, readSmartCascadeSettings } from './smart-document-cascade-settings.js';
import { bindSmartButtonSettings, readSmartButtonSettings, smartButtonSettingsMarkup } from './smart-document-button-settings.js';
import { automationSettingsMarkup, bindSmartAutomationSettings, readSmartAutomationSettings } from './smart-document-automation-settings.js';
import { esc, fieldIcons, button, choiceTags, inputMarkup, controlValue, readSmartContacts } from './smart-document-render.js';
import { parseSmartInput, smartReadOnlyTypes } from './smart-document-editor-state.js';
import { bindSmartChoiceSettings, choiceSettingsMarkup, readSmartChoiceSettings, smartChoiceEntries } from './smart-document-choice-settings.js';
import { bindSmartChoiceReference, readSmartChoiceReference } from './smart-document-choice-reference-settings.js';
import { displayFormatSettings, readDisplayFormatSettings, showDisplayFormatSettings } from './smart-document-field-format-settings.js';
import { SMART_BIDIRECTIONAL_PICKER_TYPE, bindRecordLinkSettings, isRecordLinkPickerType, readRecordLinkSettings, recordLinkSettingsMarkup, reducesManualRecordLinkToSingle } from './smart-document-record-link-settings.js';
import { bindMetadataSettings, metadataSettingsMarkup, readMetadataSettings } from './smart-document-metadata-settings.js';
import { bindLookupSettings, lookupSettingsMarkup, readLookupSettings } from './smart-document-lookup-settings.js';
import { bindNumberingSettings, numberingSettingsMarkup, readNumberingFormat } from './smart-document-numbering-settings.js';
import { bindSmartFormulaSettings, formulaSettingsMarkup, readFormulaSettings } from './smart-document-formula-editor.js';
import { addressSettingsMarkup, bindSmartAddressSettings, readSmartAddressSettings } from './smart-document-address-settings.js';
import { bindSmartNumericRangeSettings, numericRangeSettingsMarkup, readSmartNumericRangeSettings } from './smart-document-numeric-range-settings.js';
import { supportsSmartNumericRange } from './core/smart-document-numeric-range.js';
import { setFieldRangeSubmitBlocked } from './smart-document-field-validation.js';
import { bindSmartProgressRangeSettings, progressRangeSettingsMarkup, readSmartProgressRangeSettings } from './smart-document-progress-settings.js';
import { bindSmartDepartmentSettings, departmentSettingsMarkup, readSmartDepartmentSettings } from './smart-document-department-settings.js';
import { bindSmartTemporalRangeSettings, temporalRangeSettingsMarkup, readSmartTemporalRangeSettings } from './smart-document-temporal-range-settings.js';
import { dateIntervalSettingsMarkup, bindDateIntervalSettings, readDateIntervalSettings } from './smart-document-date-interval-settings.js';
import { smartWatermarkSettingsMarkup, readSmartWatermarkSettings, bindSmartWatermarkSettings } from './smart-document-watermark-settings.js';
import { isSmartAccumulationValue, isSmartAccumulationIndex, isSmartAccumulationGroup } from './core/smart-document-accumulation.js';
import { isSmartDuplicateMarkIndex, isSmartDuplicateMarkSource, SMART_DUPLICATE_MARK_MODES } from './core/smart-document-duplicate-mark.js';
import { icon as uiIcon } from './icons.js';
import { showFieldPickerPopup } from './smart-document-field-popup.js';
import { canSavePersonalFieldTemplate, normalizeSmartFieldTemplate } from './core/smart-document-field-templates.js';
import { SMART_TRANSFORM_TITLES } from './core/smart-document-transform.js';
import { bindSmartTransformSettings, readSmartTransformSettings, smartTransformSettingsMarkup } from './smart-document-transform-settings.js';
import { SMART_PERSON_INFO_PARTS } from './core/smart-document-person-info.js';


const featuredTypes = ['accumulation', 'duplicateMark', 'dateInterval'];
const typeGroups = {
  精选: featuredTypes,
  基础: ['text', 'richText', 'number', 'attachment', 'select', 'multiSelect', 'date', 'time', 'contact', 'parentRecord', 'pageLink'],
  业务: ['idCard', 'phone', 'address', 'email', 'progress', 'rating', 'percent', 'currency', 'url', 'button', 'checkbox', 'cascade', 'barcode', 'department', 'signature', 'formula'],
  高级: [SMART_BIDIRECTIONAL_PICKER_TYPE, 'recordLink', 'lookup', 'statistic', 'createdBy', 'updatedBy', 'createdAt', 'updatedAt', 'numbering', 'automation'],
};
const imageWatermarkUtility = 'imageWatermark';
const typeLabels = { select: '单选项', multiSelect: '多选项', rating: '评分', recordLink: '单向关联', pageLink: '关联页面', [SMART_BIDIRECTIONAL_PICKER_TYPE]: '双向关联', url: '超链接', updatedAt: '最后修改时间', updatedBy: '最后修改人', [imageWatermarkUtility]: '图片水印' };
const typeLabel = type => typeLabels[type] ?? SMART_FIELD_TYPES[type];
const isText = type => type === 'text' || type === 'longText';
const textLengthKinds = { equal: '等于', minimum: '最少(≥)', maximum: '最多(≤)', between: '介于' };
const isChoice = type => type === 'select' || type === 'multiSelect';
const isPhoneOrIdCard = type => type === 'phone' || type === 'idCard';
const supportsPersonInfo = type => type === 'contact' || type === 'createdBy';
const icon = type => `<span class="sd-type-icon" aria-hidden="true">${type === SMART_BIDIRECTIONAL_PICKER_TYPE ? '↔' : fieldIcons[type]}</span>`;

const fieldCenterCategories = [
  ['全部', 'grid'], ['精选', 'star'], ['常规字段', 'file'], ['实用工具', 'settings'], ['项目管理', 'folder'], ['我的模板', 'book'],
];
const personalTemplateCategory = '我的模板';
const enterpriseTemplateCategory = '企业共享模板';
const isFieldTemplateCategory = category => category === personalTemplateCategory || category === enterpriseTemplateCategory;
const enterpriseTemplateId = /^fte_[a-f0-9]{32}$/u;

function readEnterpriseFieldTemplate(entry) {
  if (typeof entry?.id !== 'string' || !enterpriseTemplateId.test(entry.id) || typeof entry.owned !== 'boolean') {
    throw Error('无法读取企业共享模板');
  }
  return { id: entry.id, field: normalizeSmartFieldTemplate(entry.field), owned: entry.owned };
}
const fieldCenterSearchOnly = new Set(['longText']);
const fieldCenterCatalog = [
  ['常规字段', [...typeGroups.基础, ...typeGroups.业务, ...typeGroups.高级, 'longText']],
  ['实用工具', [
    imageWatermarkUtility, 'averageScore', 'fieldComparison', 'textReplace', 'numberUnit', 'phoneFormat', 'dateParse', 'periodGrowth',
    'fieldCount', 'accumulation', 'duplicateMark', 'yearWeek', 'dateConvert', 'wordCase', 'monthWeek', 'numberChinese',
  ]],
  ['项目管理', ['dateInterval', 'countdown', 'progressTracking']],
  ['精选', featuredTypes],
];
const fieldCenterTypes = [...new Set(fieldCenterCatalog.flatMap(([, types]) => types))];
const fieldCenterCount = fieldCenterTypes.filter(type => !fieldCenterSearchOnly.has(type)).length;
const availableFieldTypes = fieldCenterTypes.filter(type => type !== imageWatermarkUtility);
const fieldPurposes = {
  text: '记录名称、编号或简短说明',
  richText: '插入带排版的文字、图片和链接',
  number: '录入数量、尺寸等可计算的数值',
  attachment: '上传并查看图片或文件',
  [imageWatermarkUtility]: '配置附件图片的水印',
  select: '从预设选项中选择一项',
  multiSelect: '从预设选项中选择多项',
  date: '记录日程或截止日期',
  time: '记录一天中的时刻',
  contact: '选择记录相关人员',
  department: '基于企业管理后台的通讯录设置，获取部门。支持手动选择部门和根据联系人自动获取对应部门两种形式。仅对企业用户开放',
  formula: '根据字段值和公式自动计算',
  parentRecord: '显示当前记录所属的父记录',
  pageLink: '关联当前工程中的页面，可多选并点击标签跳转',
  longText: '录入支持换行的纯文本',
  email: '录入可点击的电子邮箱',
  progress: '用进度条显示完成比例',
  rating: '用星级记录评分',
  percent: '用百分比显示数值',
  currency: '按选定的币种显示金额',
  url: '用链接或按钮打开网址',
  button: '点击后执行已配置的操作',
  checkbox: '标记完成、确认等两种状态',
  cascade: '按自定义层级逐级选择',
  barcode: '录入条形码或二维码内容',
  signature: '录入手写签名',
  idCard: '录入并校验身份证号码',
  phone: '录入并校验电话号码',
  address: '逐级选择地区并填写详细地址',
  [SMART_BIDIRECTIONAL_PICKER_TYPE]: '让两个数据表的记录互相关联',
  recordLink: '关联另一数据表的记录',
  lookup: '按关联或条件引用字段的值',
  statistic: '对匹配记录的字段值进行汇总',
  createdBy: '显示记录创建者',
  updatedBy: '显示跟踪字段的最后修改人',
  createdAt: '显示记录创建时间',
  updatedAt: '显示跟踪字段的最后修改时间',
  numbering: '为记录自动分配编号',
  automation: '配置记录变更或到期提醒',
  dateInterval: '根据起始日期和结束日期计算相隔天数',
  duplicateMark: '标记指定字段的重复值',
  accumulation: '按日期或编号逐条累加数值，可按分类分别计算',
  numberUnit: '将数字转换为万、百万或亿的单位',
  yearWeek: '根据日期显示一年中的周数',
  monthWeek: '根据日期和首周定义显示月份中的周数',
  numberChinese: '把数字转换为大写、小写或金额汉字',
  fieldCount: '统计一个字段中的项目数',
  averageScore: '计算所选字段的平均值',
  fieldComparison: '比较两个字段的内容是否一致',
  periodGrowth: '计算连续两个月之间的增长率',
  dateParse: '根据日期计算闰年、生肖、天干地支和星座',
  progressTracking: '根据预计和实际完成日期标记延期',
  phoneFormat: '用空格或连字符格式化手机号',
  dateConvert: '将日期转换为星期、月份、季度、年份或时分',
  wordCase: '将英文文本转换为大写、小写或首字母大写',
  textReplace: '在来源字段的内容中查找并替换文字',
  countdown: '显示日期距离今天的天数',
};
const matchFieldType = (type, query, context) =>
  `${context} ${typeLabel(type)} ${SMART_FIELD_TYPES[type] ?? ''} ${type}`.toLocaleLowerCase().includes(query);

function fieldCenterMarkup(type, enterpriseTemplatesAvailable) {
  const categoryList = [...fieldCenterCategories];
  if (enterpriseTemplatesAvailable) {
    categoryList.splice(categoryList.findIndex(([label]) => label === personalTemplateCategory) + 1, 0, [enterpriseTemplateCategory, 'users']);
  }
  const categories = categoryList.map(([label, glyph]) =>
    `<button type="button" data-field-center-category="${label}" aria-pressed="false">${uiIcon(glyph, 16)}${label}</button>`).join('');
  const sections = fieldCenterCatalog.map(([category, types]) => {
    const cards = types.map(id => {
      const watermark = id === imageWatermarkUtility;
      return `<button type="button" data-field-center-type="${id}"${watermark ? '' : ` aria-pressed="${id === type}"`}>${icon(watermark ? 'attachment' : id)}<span><strong>${typeLabel(id)}</strong><small>${fieldPurposes[id]}</small></span></button>`;
    }).join('');
    return `<section data-field-center-group="${category}"><h4>${category}</h4><div class="sd-field-center-cards">${cards}</div></section>`;
  }).join('');
  return `<section class="sd-field-center" data-field-center hidden>
    <div class="sd-field-center-header">
      <h3>${uiIcon('grid', 17)}字段中心 <span class="sd-note" data-field-center-count>${fieldCenterCount} 个</span></h3>
      <div class="sd-field-center-search">${uiIcon('search', 16)}<input type="search" data-field-center-search aria-label="搜索字段中心" placeholder="搜索字段"></div>
      <button type="button" data-field-center-back>返回字段设置</button>
    </div>
    <div class="sd-field-center-layout">
      <div class="sd-field-center-categories" data-field-center-categories role="group" aria-label="字段分类">${categories}</div>
      <div class="sd-field-center-content" data-field-center-content>
        ${sections}
        <h4 data-field-center-heading hidden></h4>
        <p class="sd-field-center-status" data-field-center-status role="status" hidden></p>
        ${enterpriseTemplatesAvailable ? '<button type="button" data-field-template-retry hidden>重试</button>' : ''}
        <div class="sd-field-template-cards" data-field-template-list hidden></div>
      </div>
    </div>
  </section>`;
}

const duplicateMarkPickers = {
  source: { input: 'duplicateMarkSourceFieldId', setting: 'sourceFieldId', label: '选择标记是否重复的字段', placeholder: '请选择',
    accepts: isSmartDuplicateMarkSource, draftType: 'text', draftTitle: '判重文本' },
  index: { input: 'duplicateMarkIndexFieldId', setting: 'indexFieldId', label: '选择用于判断排名先后的索引字段',
    placeholder: '选择自动编号或日期时间字段', accepts: isSmartDuplicateMarkIndex, draftType: 'date', draftTitle: '判重日期' },
};
const duplicateMarkDraftsByForm = new WeakMap();

function fieldPickerLabel(field, placeholder = '请选择') {
  return field ? `<span class="sd-type-icon" aria-hidden="true">${esc(fieldIcons[field.type])}</span><span>${esc(field.title)}</span>`
    : `<span class="sd-note">${esc(placeholder)}</span>`;
}

function duplicateMarkSettingsMarkup(field) {
  const settings = field?.duplicateMarkSettings;
  function picker(key) {
    const { input, setting, label } = duplicateMarkPickers[key];
    return `<div class="sd-setting-label" data-duplicate-mark-picker="${key}">
      <span>${label}${key === 'source' ? '<span class="sd-required" aria-hidden="true">*</span>' : ''}</span>
      <input type="hidden" name="${input}" value="${esc(settings?.[setting] ?? '')}">
      <div class="sd-duplicate-mark-control">
        <button type="button" data-duplicate-mark-trigger="${key}" aria-haspopup="dialog" aria-expanded="false"><span data-duplicate-mark-current></span>${uiIcon('down', 14)}</button>
        ${key === 'index' ? `<button type="button" data-duplicate-mark-clear aria-label="清除索引字段" hidden>${uiIcon('close', 13)}</button>` : ''}
      </div>
      <div class="sd-duplicate-mark-menu" data-duplicate-mark-menu role="dialog" aria-label="${label}" hidden>
        ${key === 'source' ? '<input type="search" data-duplicate-mark-search aria-label="搜索字段" placeholder="搜索" autocomplete="off">' : ''}
        <div data-duplicate-mark-options role="listbox" aria-label="可选字段"></div>
        <div class="sd-duplicate-mark-quick-create">没有想要选择的字段？点击 <button type="button" data-duplicate-mark-create>快速创建</button></div>
      </div>
    </div>`;
  }
  return `<fieldset class="sd-duplicate-mark-settings" data-duplicate-mark-settings data-field-id="${esc(field?.id ?? '')}" hidden disabled>
    <legend>配置</legend>
    ${picker('source')}
    <label class="sd-setting-label"><span>标记方式<span class="sd-required" aria-hidden="true">*</span></span>
      <select name="duplicateMarkMode" required>${Object.entries(SMART_DUPLICATE_MARK_MODES).map(([mode, label]) =>
        `<option value="${mode}"${mode === settings?.mode ? ' selected' : ''}>${label}</option>`).join('')}</select>
    </label>
    ${picker('index')}
  </fieldset>`;
}

function bindDuplicateMarkSettings(form, getCurrentTable) {
  const root = form.querySelector('[data-duplicate-mark-settings]'), owner = form.ownerDocument, win = owner.defaultView;
  const panel = form.closest('.sd-panel'), body = root.closest('.sd-panel-body'), drafts = new Map();
  const listeners = new win.AbortController(), { signal } = listeners;
  duplicateMarkDraftsByForm.set(form, drafts);
  const pickers = [...root.querySelectorAll('[data-duplicate-mark-picker]')].map(node => {
    const key = node.dataset.duplicateMarkPicker, config = duplicateMarkPickers[key];
    return { key, config, node, input: form.elements[config.input], trigger: node.querySelector('[data-duplicate-mark-trigger]'),
      popup: node.querySelector('[data-duplicate-mark-menu]'), search: node.querySelector('[data-duplicate-mark-search]'),
      options: node.querySelector('[data-duplicate-mark-options]'), clear: node.querySelector('[data-duplicate-mark-clear]'),
      create: node.querySelector('[data-duplicate-mark-create]') };
  });
  let active, fieldsOnOpen;

  function updateTrigger(picker, fields) {
    const { key, input, trigger, config, clear } = picker;
    const draft = drafts.get(key);
    const field = fields?.find(item => item.id === input.value && config.accepts(item)) ?? (draft?.id === input.value ? draft : undefined);
    trigger.querySelector('[data-duplicate-mark-current]').innerHTML = fieldPickerLabel(field, config.placeholder);
    trigger.setAttribute('aria-label', `${config.label}，${field?.title ?? '未选择'}`);
    trigger.title = field?.title ?? '';
    if (clear) clear.hidden = !field;
  }

  function close(restoreFocus = false) {
    if (!active) return;
    const { trigger, popup } = active;
    active = undefined;
    fieldsOnOpen = undefined;
    if (popup.hasAttribute('popover')) popup.hidePopover();
    popup.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }

  function canCreate(picker, fields) {
    if (!fields) return false;
    const availableSlots = SMART_DOCUMENT_LIMITS.fields - fields.length - Number(!root.dataset.fieldId);
    const other = pickers.find(item => item !== picker);
    return availableSlots > Number(drafts.get(other.key)?.id === other.input.value);
  }

  function refreshOptions(picker, fields) {
    fieldsOnOpen = fields;
    const { config, key, search, input, options, create } = picker;
    const phrase = search?.value.trim().toLocaleLowerCase() ?? '';
    const draft = drafts.get(key), hasSlot = canCreate(picker, fields);
    const choices = (fields ?? []).filter(field => field.id !== root.dataset.fieldId && config.accepts(field));
    if (draft && hasSlot) choices.push(draft);
    options.innerHTML = choices.filter(field => field.title.toLocaleLowerCase().includes(phrase)).map(field =>
      `<button type="button" role="option" aria-selected="${field.id === input.value}" data-duplicate-mark-option="${esc(field.id)}" title="${esc(field.title)}">
        ${fieldPickerLabel(field)}${uiIcon('check', 14)}</button>`).join('') || '<p class="sd-note">没有匹配字段</p>';
    create.disabled = !hasSlot;
    create.title = hasSlot ? '' : '已达字段数量上限';
    showFieldPickerPopup(picker.popup, picker.trigger, 248);
  }

  function open(picker) {
    if (picker.trigger.disabled) return;
    if (active === picker) { close(true); return; }
    close();
    active = picker;
    if (picker.search) picker.search.value = '';
    const fields = getCurrentTable()?.fields;
    updateTrigger(picker, fields);
    refreshOptions(picker, fields);
    picker.trigger.setAttribute('aria-expanded', 'true');
    (picker.search ?? picker.options.querySelector('[aria-selected=true]') ?? picker.popup.querySelector('button:not(:disabled)'))?.focus({ preventScroll: true });
  }

  function select(picker, id, fields) {
    const changed = picker.input.value !== id;
    picker.input.value = id;
    const error = form.querySelector('[data-panel-error]');
    if (picker.trigger.hasAttribute('aria-invalid') && error?.textContent === '请选择标记是否重复的字段') error.textContent = '';
    picker.trigger.removeAttribute('aria-invalid');
    updateTrigger(picker, fields);
    close(true);
    if (changed) picker.input.dispatchEvent(new win.Event('input', { bubbles: true }));
  }

  for (const picker of pickers) {
    const { node, trigger, clear, search, popup, options, create, config, key } = picker;
    trigger.addEventListener('click', () => open(picker));
    clear?.addEventListener('click', () => { select(picker, ''); trigger.focus({ preventScroll: true }); });
    search?.addEventListener('input', event => {
      event.stopPropagation();
      if (active === picker) refreshOptions(picker, fieldsOnOpen);
    });
    options.addEventListener('click', event => {
      const option = event.target.closest('[data-duplicate-mark-option]');
      if (!option || active !== picker) return;
      const id = option.dataset.duplicateMarkOption, fields = getCurrentTable()?.fields;
      if (fields?.some(field => field.id === id && config.accepts(field)) || drafts.get(key)?.id === id && canCreate(picker, fields)) {
        select(picker, id, fields);
      } else {
        refreshOptions(picker, fields);
        (search ?? trigger).focus({ preventScroll: true });
      }
    });
    create.addEventListener('click', () => {
      if (active !== picker) return;
      const fields = getCurrentTable()?.fields;
      if (!canCreate(picker, fields)) {
        refreshOptions(picker, fields);
        (search ?? trigger).focus({ preventScroll: true });
        return;
      }
      if (!drafts.has(key)) {
        const bytes = win.crypto.getRandomValues(new Uint8Array(16));
        const id = `field_${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
        drafts.set(key, { id, type: config.draftType, title: config.draftTitle });
      }
      select(picker, drafts.get(key).id, fields);
    });
    node.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'ArrowDown' && active !== picker && event.target === trigger) { event.preventDefault(); open(picker); return; }
      if (active !== picker) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
      const filtering = event.target === search;
      if (filtering && event.key === 'Enter') { event.preventDefault(); options.querySelector('button')?.click(); return; }
      if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
      const entries = [...popup.querySelectorAll('button:not(:disabled)')];
      if (search) entries.unshift(search);
      if (!entries.length) return;
      event.preventDefault();
      const move = event.key === 'ArrowDown' ? 1 : -1, index = entries.indexOf(event.target);
      entries[(index + move + entries.length) % entries.length].focus();
    });
  }
  owner.addEventListener('pointerdown', event => {
    if (!active || active.node.contains(event.target)) return;
    const outsidePanel = !panel?.contains(event.target);
    if (outsidePanel) event.preventDefault();
    close(outsidePanel);
  }, { capture: true, signal });
  form.addEventListener('focusin', event => {
    if (active && !active.node.contains(event.target)) close();
  }, { signal });
  const reposition = () => {
    if (!active) return;
    const bounds = active.trigger.getBoundingClientRect(), visible = body?.getBoundingClientRect();
    if (visible && (bounds.bottom <= visible.top || bounds.top >= visible.bottom)) close();
    else showFieldPickerPopup(active.popup, active.trigger, 248);
  };
  body?.addEventListener('scroll', reposition, { signal });
  win.addEventListener('resize', reposition, { signal });
  win.visualViewport?.addEventListener('resize', reposition, { signal });
  win.visualViewport?.addEventListener('scroll', reposition, { signal });
  const permissions = new win.MutationObserver(() => { if (active?.trigger.disabled) close(); });
  for (const { trigger } of pickers) permissions.observe(trigger, { attributes: true, attributeFilter: ['disabled'] });
  return {
    show(type) {
      root.hidden = root.disabled = type !== 'duplicateMark';
      if (root.hidden) { close(); return; }
      const fields = getCurrentTable()?.fields;
      for (const picker of pickers) updateTrigger(picker, fields);
    },
    dispose() {
      close();
      listeners.abort();
      permissions.disconnect();
    },
  };
}

export function readSmartDuplicateMarkDraftFields(form, settings) {
  const drafts = duplicateMarkDraftsByForm.get(form);
  return [...(drafts?.values() ?? [])].filter(field => field.id === settings?.sourceFieldId || field.id === settings?.indexFieldId);
}

const accumulationFields = {
  valueFieldId: { label: '选择累加的数值', accepts: isSmartAccumulationValue, required: true },
  indexFieldId: { label: '选择累加的依据', accepts: isSmartAccumulationIndex, required: true, help: '按所选字段由小到大累加。同一依据下的记录可用第2个依据区分顺序。' },
  groupFieldId: { label: '选择分类字段', accepts: isSmartAccumulationGroup, help: '选择分类字段后，每个分类分别累加。' },
  secondaryIndexFieldId: { label: '选择第2个累加依据', accepts: isSmartAccumulationIndex },
};
const accumulationDraftsByForm = new WeakMap();

function accumulationSettingsMarkup(field) {
  const saved = field?.accumulationSettings;
  const controls = Object.entries(accumulationFields).map(([name, { label, required, help }]) => {
    const heading = `${label}${required ? '<span class="sd-required" aria-hidden="true">*</span>' : ''}${help
      ? `<span class="sd-accumulation-help" tabindex="0" aria-label="${esc(help)}">${uiIcon('help', 13)}<span aria-hidden="true">${esc(help)}</span></span>` : ''}`;
    const control = `<div class="sd-accumulation-picker" data-accumulation-field="${name}">
      <input type="hidden" name="${name}" value="${esc(saved?.[name] ?? '')}">
      <div class="sd-accumulation-control">
        <button type="button" data-accumulation-trigger aria-label="${label}" aria-haspopup="menu" aria-expanded="false">
          <span data-accumulation-current></span>${uiIcon('down', 14)}
        </button>
        <button type="button" data-accumulation-clear aria-label="清除${label.slice(2)}" hidden>${uiIcon('close', 13)}</button>
      </div>
      <div class="sd-accumulation-menu" data-accumulation-menu role="menu" aria-label="${label}" hidden></div>
    </div>`;
    return `<div class="sd-accumulation-row"><span>${heading}</span>${control}</div>`;
  }).join('');
  return `<fieldset class="sd-accumulation-settings" data-accumulation-settings data-field-id="${esc(field?.id ?? '')}" hidden disabled>
    <legend>配置</legend>${controls}</fieldset>`;
}

function bindSmartAccumulationSettings(form, table) {
  const root = form.querySelector('[data-accumulation-settings]'), win = form.ownerDocument.defaultView;
  const fields = new Map((table?.fields ?? []).filter(field => field.id !== root.dataset.fieldId).map(field => [field.id, field]));
  const canCreate = (table?.fields.length ?? 0) + Number(!root.dataset.fieldId) < SMART_DOCUMENT_LIMITS.fields;
  const pickers = new Map([...root.querySelectorAll('[data-accumulation-field]')].map(node => {
    const name = node.dataset.accumulationField;
    return [name, { node, name, input: form.elements[name], trigger: node.querySelector('[data-accumulation-trigger]'),
      menu: node.querySelector('[data-accumulation-menu]'), clear: node.querySelector('[data-accumulation-clear]') }];
  }));
  let active, dateDraft;

  function paint(picker) {
    const field = fields.get(picker.input.value);
    picker.trigger.querySelector('[data-accumulation-current]').innerHTML = fieldPickerLabel(field);
    const { label, required } = accumulationFields[picker.name];
    picker.trigger.setAttribute('aria-label', `${label}${required ? '，必选' : ''}，${field?.title ?? '未选择'}`);
    picker.trigger.title = field?.title ?? '';
    picker.clear.hidden = picker !== active || !field;
  }

  function close(restoreFocus = false) {
    if (!active) return;
    const picker = active;
    active = undefined;
    if (picker.menu.hasAttribute('popover')) picker.menu.hidePopover();
    picker.menu.hidden = true;
    picker.trigger.setAttribute('aria-expanded', 'false');
    paint(picker);
    if (restoreFocus) picker.trigger.focus({ preventScroll: true });
  }

  function open(picker) {
    if (picker === active) { close(true); return; }
    close();
    const { input, menu, name, trigger } = picker;
    const primary = pickers.get('indexFieldId').input.value;
    const choices = [...fields.values()].filter(field => accumulationFields[name].accepts(field)
      && (name !== 'secondaryIndexFieldId' || field.id !== primary));
    menu.innerHTML = choices.map(field => `<button type="button" role="menuitemradio" aria-checked="${field.id === input.value}" data-accumulation-option="${esc(field.id)}" title="${esc(field.title)}">
      ${uiIcon('check', 14)}${fieldPickerLabel(field)}</button>`).join('') || '<p class="sd-note">没有可选择的字段</p>';
    if (name === 'indexFieldId' && !dateDraft) menu.insertAdjacentHTML('beforeend', `<button type="button" role="menuitem" data-accumulation-create${canCreate ? '' : ' disabled'}>${canCreate ? '快速创建空白字段' : '已达字段数量上限'}</button>`);
    active = picker;
    showFieldPickerPopup(menu, trigger, 220);
    trigger.setAttribute('aria-expanded', 'true');
    paint(picker);
    (menu.querySelector('[aria-checked=true]') ?? menu.querySelector('button:not(:disabled)'))?.focus({ preventScroll: true });
  }

  function setValue(picker, value) {
    picker.input.value = value;
    const error = form.querySelector('[data-panel-error]');
    if (value && picker.trigger.hasAttribute('aria-invalid') && error?.textContent === `请${accumulationFields[picker.name].label}`) {
      error.textContent = '';
    }
    picker.trigger.removeAttribute('aria-invalid');
    paint(picker);
    picker.input.dispatchEvent(new win.Event('input', { bubbles: true }));
  }

  function select(picker, value) {
    setValue(picker, value);
    const secondary = pickers.get('secondaryIndexFieldId');
    if (picker.name === 'indexFieldId' && value && value === secondary.input.value) setValue(secondary, '');
    close(true);
  }

  for (const picker of pickers.values()) {
    picker.trigger.addEventListener('click', () => open(picker));
    picker.clear.addEventListener('click', () => select(picker, ''));
    picker.menu.addEventListener('click', event => {
      const option = event.target.closest('[data-accumulation-option]');
      if (option) select(picker, option.dataset.accumulationOption);
      if (event.target.closest('[data-accumulation-create]:not(:disabled)') && canCreate && !dateDraft) {
        const bytes = win.crypto.getRandomValues(new Uint8Array(16));
        const id = `field_${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
        dateDraft = { id, type: 'date', title: '累加日期' };
        fields.set(id, dateDraft);
        accumulationDraftsByForm.set(form, dateDraft);
        select(picker, id);
      }
    });
    picker.node.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'ArrowDown' && active !== picker && event.target === picker.trigger) {
        event.preventDefault();
        open(picker);
      } else if (active === picker && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      } else if (active === picker && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        const choices = [...picker.menu.querySelectorAll('button:not(:disabled)')];
        if (!choices.length) return;
        event.preventDefault();
        const index = choices.indexOf(form.ownerDocument.activeElement);
        const next = { ArrowDown: (index + 1) % choices.length, ArrowUp: (index < 0 ? choices.length - 1 : index + choices.length - 1) % choices.length,
          Home: 0, End: choices.length - 1 }[event.key];
        choices[next].focus({ preventScroll: false });
      }
    });
    paint(picker);
  }
  const closeOutside = event => { if (active && !active.node.contains(event.target)) close(); };
  form.addEventListener('pointerdown', closeOutside);
  form.addEventListener('focusin', closeOutside);
  const permissions = new win.MutationObserver(() => { if (active?.trigger.disabled) close(); });
  for (const { trigger } of pickers.values()) permissions.observe(trigger, { attributes: true, attributeFilter: ['disabled'] });
  root.closest('.sd-panel-body')?.addEventListener('scroll', () => close());
  return type => {
    root.hidden = root.disabled = type !== 'accumulation';
    if (root.hidden) close();
  };
}

export function readSmartAccumulationDraftFields(form, settings) {
  const field = accumulationDraftsByForm.get(form);
  return field && (settings?.indexFieldId === field.id || settings?.secondaryIndexFieldId === field.id) ? [field] : [];
}

function readSmartAccumulationSettings(form, table) {
  const settings = {}, draft = accumulationDraftsByForm.get(form);
  const root = form.querySelector('[data-accumulation-settings]');
  for (const [name, { label, required, accepts }] of Object.entries(accumulationFields)) {
    const id = form.elements[name].value;
    if (!required && !id) continue;
    const field = table.fields.find(field => field.id === id) ?? (draft?.id === id ? draft : undefined);
    if (field?.id === root.dataset.fieldId || !accepts(field)) {
      const trigger = root.querySelector(`[data-accumulation-field="${name}"] [data-accumulation-trigger]`);
      trigger.setAttribute('aria-invalid', 'true');
      trigger.focus();
      throw Error(`请${label}`);
    }
    settings[name] = id;
  }
  return settings;
}

function textLengthSettingsMarkup(field) {
  const limit = field?.textLengthLimit;
  const kind = limit?.kind ?? 'maximum';
  const options = Object.entries(textLengthKinds).map(([key, label]) =>
    `<option value="${key}"${key === kind ? ' selected' : ''}>${label}</option>`).join('');
  const upper = kind === 'between' ? limit.max : limit?.length ?? limit?.min ?? field?.maxLength;
  const integerInput = `type="number" min="1" max="${SMART_DOCUMENT_LIMITS.text}" step="1" placeholder="请输入"`;
  return `<div data-text-limit hidden>
    <label><input type="checkbox" name="limitEnabled"${limit || field?.maxLength != null ? ' checked' : ''}>限制字数</label>
    <div data-limit-size hidden>
      <select name="textLengthKind" aria-label="字数限制条件">${options}</select>
      <input ${integerInput} name="minLength" aria-label="字数下限" value="${esc(limit?.min)}" hidden>
      <span data-text-limit-separator aria-hidden="true" hidden>至</span>
      <input ${integerInput} name="maxLength" aria-label="限制字数" value="${esc(upper)}">
    </div>
    <small class="sd-error" data-text-limit-error role="status" hidden>字数下限不能大于上限</small>
  </div>`;
}

function readTextLengthSettings(form) {
  const { type, limitEnabled, textLengthKind, minLength, maxLength } = form.elements;
  const settings = { maxLength: null, textLengthLimit: null };
  if (!isText(type.value) || !limitEnabled.checked) return settings;
  const kind = textLengthKind.value;
  const value = maxLength.valueAsNumber;
  const min = minLength.valueAsNumber;
  const integer = count => Number.isInteger(count) && count >= 1 && count <= SMART_DOCUMENT_LIMITS.text;
  if (!integer(value) || kind === 'between' && !integer(min)) {
    throw Error(`字数限制须为 1 至 ${SMART_DOCUMENT_LIMITS.text} 的整数`);
  }
  if (kind === 'between') {
    if (min > value) throw Error('字数下限不能大于上限');
    settings.textLengthLimit = { kind, min, max: value };
  } else if (kind === 'equal') settings.textLengthLimit = { kind, length: value };
  else if (kind === 'minimum') settings.textLengthLimit = { kind, min: value };
  else settings.maxLength = value;
  return settings;
}

function bindTextLengthSettings(form) {
  const { type, limitEnabled, textLengthKind, minLength, maxLength } = form.elements;
  const wrapper = form.querySelector('[data-text-limit]');
  const bounds = wrapper.querySelector('[data-limit-size]');
  const separator = wrapper.querySelector('[data-text-limit-separator]');
  const error = wrapper.querySelector('[data-text-limit-error]');
  function refresh() {
    const supported = isText(type.value);
    const active = supported && limitEnabled.checked;
    const between = active && textLengthKind.value === 'between';
    wrapper.hidden = limitEnabled.disabled = !supported;
    bounds.hidden = textLengthKind.disabled = maxLength.disabled = !active;
    separator.hidden = minLength.hidden = minLength.disabled = !between;
    bounds.toggleAttribute('data-text-limit-between', between);
    minLength.required = between;
    maxLength.required = active;
    maxLength.setAttribute('aria-label', between ? '字数上限' : '限制字数');
    const reversed = between && minLength.valueAsNumber > maxLength.valueAsNumber;
    error.hidden = !reversed;
    const invalid = active && (!maxLength.validity.valid || between && (!minLength.validity.valid || reversed));
    setFieldRangeSubmitBlocked(form, 'textLength', invalid);
  }
  wrapper.addEventListener('input', refresh);
  textLengthKind.addEventListener('change', refresh);
  return refresh;
}

function personInfoSettingsMarkup(field) {
  const settings = field?.personInfoSettings;
  return `<fieldset class="sd-field-validation" data-person-info-settings data-previously-configured="${!!settings}" hidden disabled>
    <legend>能力扩展</legend>
    <label><input type="checkbox" role="switch" name="personInfoEnabled" aria-expanded="${!!settings}"${settings ? ' checked' : ''}>获取更多信息</label>
    <div class="sd-person-info-content" data-person-info-content${settings ? '' : ' hidden'}>
      ${Object.entries(SMART_PERSON_INFO_PARTS).map(([part, label]) => `<label><input type="checkbox" name="personInfoPart" value="${part}"${settings?.parts.includes(part) ? ' checked' : ''}>${esc(label)}</label>`).join('')}
      <small class="sd-note">数据来源于 WPS 协作</small>
    </div>
    <dialog class="sd-panel sd-link-file-dialog" data-person-info-confirm-dialog aria-label="改为单选联系人">
      <header><h3>改为单选联系人</h3></header>
      <div class="sd-panel-body"><p>获取更多信息需要改为单选联系人。已有记录及默认值中的多选联系人须先调整为一位。</p></div>
      <footer><button type="button" data-person-info-cancel>取消</button><button type="button" class="sd-primary" data-person-info-confirm>确定</button></footer>
    </dialog>
  </fieldset>`;
}

function bindPersonInfoSettings(form) {
  const root = form.querySelector('[data-person-info-settings]');
  const content = root.querySelector('[data-person-info-content]');
  const dialog = root.querySelector('[data-person-info-confirm-dialog]');
  const { type, personInfoEnabled, multipleContacts } = form.elements;
  const change = () => new form.ownerDocument.defaultView.Event('input', { bubbles: true });
  function refresh() {
    const active = supportsPersonInfo(type.value);
    const enabled = active && personInfoEnabled.checked;
    root.hidden = root.disabled = !active;
    content.hidden = !enabled;
    personInfoEnabled.setAttribute('aria-expanded', String(enabled));
    const locked = type.value === 'contact' && enabled;
    if (multipleContacts.dataset.permissionDisabled === undefined) multipleContacts.disabled = locked;
    else multipleContacts.dataset.permissionDisabled = String(locked);
    if (!active && dialog.open) dialog.close();
  }
  function close() {
    dialog.close();
    personInfoEnabled.focus();
  }
  personInfoEnabled.addEventListener('click', event => {
    if (personInfoEnabled.checked && type.value === 'contact' && multipleContacts.checked) {
      event.preventDefault();
      if (!dialog.open) dialog.showModal();
    }
  });
  personInfoEnabled.addEventListener('input', refresh);
  dialog.addEventListener('keydown', event => event.stopPropagation());
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.querySelector('[data-person-info-cancel]').addEventListener('click', close);
  dialog.querySelector('[data-person-info-confirm]').addEventListener('click', () => {
    if (type.value !== 'contact' || personInfoEnabled.matches(':disabled')) return;
    multipleContacts.checked = false;
    personInfoEnabled.checked = true;
    close();
    multipleContacts.dispatchEvent(change());
    personInfoEnabled.dispatchEvent(change());
  });
  const permission = new form.ownerDocument.defaultView.MutationObserver(() => {
    if (dialog.open && personInfoEnabled.matches(':disabled')) dialog.close();
  });
  permission.observe(personInfoEnabled, { attributes: true, attributeFilter: ['disabled'] });
  refresh.dispose = () => { permission.disconnect(); if (dialog.open) dialog.close(); };
  return refresh;
}

export function fieldPanel(existingField, { tables = [], tableId, automationPreset, notificationsAvailable, notificationsProjectInbox, templateField, personalTemplatesAvailable, enterpriseTemplatesAvailable, listRelationSources } = {}) {
  const field = existingField ?? templateField;
  const preset = field ? undefined : automationPreset;
  const type = field?.recordLinkSettings?.reciprocalFieldId ? SMART_BIDIRECTIONAL_PICKER_TYPE
    : field?.type ?? (preset ? 'automation' : 'text');
  const table = tables.find(item => item.id === tableId);
  const personOutput = field?.personInfoOutputSettings;
  const personSource = personOutput && table?.fields.find(item => item.id === personOutput.sourceFieldId);
  const outputType = personOutput ? 'text' : undefined;
  const noticeNewContact = field ? field.noticeNewContact : true;
  const pickers = Object.entries(typeGroups).map(([group, ids]) => `<section data-type-group="${group}">
    <h4>${group}</h4><div>${ids.map(id => `<button type="button" data-choose-type="${id}" aria-pressed="${id === type}">${icon(id)}${typeLabel(id)}</button>`).join('')}</div>
  </section>`).join('');
  const saveTemplate = canSavePersonalFieldTemplate(existingField, { tables, tableId });
  return { title: preset?.label ?? (existingField ? '编辑字段' : '添加字段'), submit: preset ? '保存配置' : '确定',
    footerStart: personalTemplatesAvailable && (saveTemplate || !field && !preset)
      ? `<button type="button" data-field-template-save${saveTemplate ? '' : ' hidden'}>存为模板</button>` : '',
    body: `
    <div class="sd-field-settings" data-field-settings data-original-type="${type}"${outputType ? ` data-output-type="${outputType}"` : ''} data-original-unique="${field?.unique === true}" data-default="${esc(JSON.stringify(field?.defaultValue ?? null))}" data-date-default="${field?.dateDefault === 'recordCreated' ? 'recordCreated' : ''}" data-contact-default="${field?.contactDefault === 'recordCreator' ? 'recordCreator' : ''}">
      <label class="sd-setting-label">字段名称<input name="title" autocomplete="off" required maxlength="${SMART_DOCUMENT_LIMITS.title}" value="${esc(field?.title ?? preset?.title ?? '')}" placeholder="输入字段名称" autofocus></label>
      <div class="sd-setting-label sd-field-type-setting"${preset ? ' hidden' : ''}>
        <div class="sd-field-type-heading"><span>字段类型</span><button type="button" data-field-center-toggle aria-expanded="false"${personOutput ? ' hidden' : ''}>探索字段中心</button></div>
        <select name="type" hidden aria-label="字段类型">${[...new Set([...availableFieldTypes, type])].map(id => `<option value="${id}"${id === type ? ' selected' : ''}>${typeLabel(id)}</option>`).join('')}</select>
        <button type="button" data-field-type-toggle aria-expanded="false"${personOutput ? ' disabled' : ''}></button>
        <div class="sd-type-picker" data-type-picker hidden>
          <input type="search" data-type-search aria-label="搜索字段类型" placeholder="搜索字段类型">
          <div class="sd-type-groups">${pickers}<p data-no-types hidden>没有匹配的字段类型</p></div>
        </div>
      </div>
      ${fieldCenterMarkup(type, enterpriseTemplatesAvailable)}
      <p class="sd-note" data-page-link-note hidden>可在单元格中搜索或粘贴本工程页面链接，一格可关联多个页面。页面归档、删除或权限变化后会显示“页面不可用”。</p>
      ${duplicateMarkSettingsMarkup(field)}
      ${accumulationSettingsMarkup(field)}
      ${dateIntervalSettingsMarkup(field, table)}
      ${smartTransformSettingsMarkup(field, table)}
      ${personSource ? `<p class="sd-note">数据来源于「${esc(personSource.title)}」对应的 WPS 协作成员</p>` : ''}
      ${choiceSettingsMarkup(field, { tables, tableId })}
      ${recordLinkSettingsMarkup(field, tables, tableId, listRelationSources)}
      ${type === SMART_BIDIRECTIONAL_PICKER_TYPE ? '<p class="sd-note" data-link-change-impact hidden>更改关联类型或来源可能移除原来的反向字段。</p>' : ''}
      ${lookupSettingsMarkup(field, tables, tableId, listRelationSources)}
      ${numberingSettingsMarkup(field)}
      ${metadataSettingsMarkup(field, table)}
      ${displayFormatSettings(field)}
      ${progressRangeSettingsMarkup(field)}
      ${addressSettingsMarkup(field)}
      ${cascadeSettingsMarkup(field)}
      ${smartButtonSettingsMarkup(field)}
      ${automationSettingsMarkup(field ?? (preset ? { automationSettings: preset.settings } : undefined), { notificationsAvailable, notificationsProjectInbox })}
      ${preset ? '<p class="sd-note" data-date-reminder-preset>保存配置后会添加自动任务字段。</p>' : ''}
      <fieldset class="sd-field-validation" data-barcode-settings hidden><legend>录入方式</legend>
        <label><input type="checkbox" name="barcodeScanOnly"${field?.barcodeScanOnly ? ' checked' : ''}>仅可通过移动端扫码录入</label>
      </fieldset>
      <div class="sd-attachment-settings" data-attachment-settings hidden>
        <label class="sd-check"><input type="checkbox" name="attachmentCameraOnly"${field?.attachmentSettings?.cameraOnly ? ' checked' : ''}>图片仅可通过移动端拍摄上传</label>
        ${smartWatermarkSettingsMarkup(field)}
        <label class="sd-setting-label">显示样式<select name="attachmentDisplay">
          <option value="thumbnail">以缩略图样式显示</option>
          <option value="list"${field?.attachmentSettings?.display === 'list' ? ' selected' : ''}>以列表样式显示</option>
        </select></label>
      </div>
      <div class="sd-hyperlink-settings" data-hyperlink-settings hidden>
        <label class="sd-setting-label">显示样式<select name="urlStyle"><option value="link">以超链接形式显示</option><option value="button"${field?.urlButtonText ? ' selected' : ''}>以按钮形式显示</option></select></label>
        <label class="sd-setting-label" data-hyperlink-button-setting hidden>按钮文案<input name="urlButtonText" value="${esc(field?.urlButtonText ?? '打开链接')}" placeholder="最多 ${SMART_HYPERLINK_BUTTON_MAX} 个字符" autocomplete="off"></label>
      </div>
      <fieldset class="sd-field-validation" data-contact hidden><legend>使用设置</legend>
        <label><input type="checkbox" name="multipleContacts"${field?.multipleContacts === false ? '' : ' checked'}>允许选择多个联系人</label>
        <label><input type="checkbox" name="noticeNewContact"${noticeNewContact === true ? ' checked' : ''}${noticeNewContact === undefined ? '' : ' data-explicit-contact-notice'}>允许向新插入的联系人发送通知</label>
      </fieldset>
      ${personInfoSettingsMarkup(field)}
      ${departmentSettingsMarkup(field, table)}
      ${formulaSettingsMarkup(field)}
      <fieldset class="sd-field-validation" data-validation><legend>数据校验</legend>
        ${textLengthSettingsMarkup(field)}
        ${numericRangeSettingsMarkup(field)}
        ${temporalRangeSettingsMarkup(field)}
        <label data-common-validation><input type="checkbox" name="unique"${field?.unique ? ' checked' : ''}>禁止录入重复值</label>
        <label data-common-validation><input type="checkbox" name="required"${field?.required ? ' checked' : ''}>必填</label>
      </fieldset>
      <div class="sd-setting-label" data-default-setting><span>默认值</span><div data-default-control></div><input type="text" data-default-unavailable aria-label="默认值不适用" placeholder="[不适用]" disabled hidden></div>
      ${existingField ? `<div class="sd-field-settings-footer"><span>字段 ID <code>${esc(existingField.id)}</code></span>${button('field-remove','删除字段',`class="sd-danger" data-field-id="${esc(existingField.id)}"`)}</div>` : ''}
    </div>` };
}

function choiceSelectionIds(control, includeMissing = false) {
  const prior = JSON.parse(control.dataset.choiceSelectedIds || '[]');
  const visible = new Set(Array.from(control.options, option => option.dataset.choiceId));
  const selected = new Set(Array.from(control.selectedOptions, option => option.dataset.choiceId).filter(Boolean));
  return [...prior.filter(id => includeMissing && !visible.has(id) || selected.delete(id)), ...selected];
}

function bindSingleChoiceDefault(container, control, entries, search) {
  control.hidden = true;
  container.classList.add('sd-single-choice-default');
  container.innerHTML = `
    <button type="button" data-choice-default-toggle aria-label="选择默认选项" aria-expanded="false" aria-haspopup="dialog"></button>
    <div class="sd-choice-default-picker" data-choice-default-picker role="dialog" aria-label="选择默认选项" hidden>
      <div class="sd-choice-default-list"></div>
      <p class="sd-muted" data-choice-default-empty>没有匹配选项</p>
    </div>`;
  const toggle = container.querySelector('[data-choice-default-toggle]');
  const popup = container.querySelector('[data-choice-default-picker]');
  const list = popup.querySelector('.sd-choice-default-list');
  const empty = popup.querySelector('[data-choice-default-empty]');
  const usePopover = typeof popup.showPopover === 'function';
  const renderField = { options: entries.map(entry => entry.value), optionColors: entries };
  let optionButtons = [];
  popup.prepend(search);
  container.append(control);

  const isOpen = () => toggle.getAttribute('aria-expanded') === 'true';
  function updateSelection() {
    const selected = control.selectedOptions[0];
    toggle.innerHTML = control.value ? choiceTags(renderField, control.value) : '<span>选择选项</span>';
    toggle.setAttribute('aria-label', control.value ? `选择默认选项，当前为 ${control.value}` : '选择默认选项');
    for (const option of optionButtons) option.setAttribute('aria-pressed', String(option.dataset.choiceId === selected?.dataset.choiceId));
  }
  function filter() {
    const query = search.value.trim().toLocaleLowerCase('zh-CN');
    optionButtons.forEach((option, index) => {
      option.hidden = !entries[index].value.toLocaleLowerCase('zh-CN').includes(query);
    });
    empty.hidden = optionButtons.some(option => !option.hidden);
  }
  function position() {
    const viewport = container.ownerDocument.documentElement;
    const rect = toggle.getBoundingClientRect();
    const width = Math.min(viewport.clientWidth - 16, Math.max(rect.width, 162));
    const below = viewport.clientHeight - rect.bottom - 12, above = rect.top - 12;
    popup.style.width = `${width}px`;
    popup.style.maxHeight = '';
    const moveAbove = popup.scrollHeight > below && above > below;
    popup.style.left = `${Math.max(8, Math.min(rect.right - width, viewport.clientWidth - width - 8))}px`;
    popup.style.top = moveAbove ? 'auto' : `${rect.bottom + 4}px`;
    popup.style.bottom = moveAbove ? `${viewport.clientHeight - rect.top + 4}px` : 'auto';
    popup.style.maxHeight = `${Math.max(0, moveAbove ? above : below)}px`;
  }
  function close(restoreFocus = false) {
    if (!isOpen()) return;
    toggle.setAttribute('aria-expanded', 'false');
    if (usePopover) popup.hidePopover();
    popup.hidden = true;
    if (restoreFocus) toggle.focus({ preventScroll: true });
  }

  if (usePopover) {
    popup.setAttribute('popover', 'auto');
    popup.addEventListener('beforetoggle', ({ newState }) => {
      if (newState === 'closed') toggle.setAttribute('aria-expanded', 'false');
    });
  }
  toggle.addEventListener('click', () => {
    if (isOpen()) { close(); return; }
    search.value = '';
    list.innerHTML = entries.map(({ id, value }) =>
      `<button type="button" data-choice-id="${esc(id)}">${choiceTags(renderField, value)}</button>`
    ).join('');
    optionButtons = [...list.children];
    updateSelection();
    filter();
    toggle.setAttribute('aria-expanded', 'true');
    popup.hidden = false;
    if (usePopover) {
      popup.showPopover({ source: toggle });
      position();
    }
    search.focus({ preventScroll: usePopover });
  });
  search.addEventListener('input', event => { event.stopPropagation(); filter(); });
  popup.addEventListener('click', event => {
    const option = event.target.closest('[data-choice-id]');
    if (!option) return;
    for (const entry of control.options) {
      if (entry.dataset.choiceId !== option.dataset.choiceId) continue;
      entry.selected = true;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      break;
    }
    close(true);
  });
  container.addEventListener('keydown', event => {
    if (!isOpen() || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const visible = optionButtons.filter(option => !option.hidden);
      const index = visible.indexOf(event.target);
      if (event.key === 'ArrowDown') visible[index + 1]?.focus();
      else (index < 0 ? visible.at(-1) : visible[index - 1] ?? search)?.focus();
    } else if (event.key === 'Enter' && (event.target === search || optionButtons.includes(event.target))) {
      event.preventDefault();
      const selected = event.target === search ? optionButtons.find(option => !option.hidden) : event.target;
      selected?.click();
    }
  });
  container.addEventListener('focusout', event => {
    if (event.relatedTarget && !container.contains(event.relatedTarget)) close();
  });
  control.addEventListener('input', updateSelection);
  updateSelection();
  return close;
}

function defaultControl(form, type, value, refresh = false, savedMode = '') {
  const document = form.ownerDocument;
  const container = form.querySelector('[data-default-control]');
  if (type === 'checkbox') {
    const checked = value === true || value === 'true';
    const unset = value === null || value === '';
    container.innerHTML = `<label class="sd-check"><input type="checkbox" name="defaultValue"${checked ? ' checked' : ''}${unset ? ' data-checkbox-default-unset' : ''}>默认勾选</label>`;
    const input = form.elements.defaultValue;
    input.addEventListener('input', () => input.removeAttribute('data-checkbox-default-unset'));
    return;
  }
  if (type === 'date') {
    const date = { type, title: '指定默认日期', dateFormat: { showTime: form.elements.dateTime.checked, markRestDays: form.elements.dateMarkRestDays.checked } };
    container.innerHTML = `<div class="sd-choice-default"><select name="dateDefaultMode" aria-label="默认值方式"><option value="none">无</option><option value="specified">指定日期</option><option value="recordCreated">添加此记录的日期</option></select>${inputMarkup(date, value, 'name="defaultValue"')}</div>`;
    const mode = form.elements.dateDefaultMode, input = form.elements.defaultValue;
    mode.value = savedMode || (value ? 'specified' : 'none');
    const entry = input.closest('[data-smart-date]');
    const refreshVisibility = () => { entry.hidden = input.hidden = input.disabled = mode.value !== 'specified'; };
    mode.addEventListener('input', refreshVisibility);
    refreshVisibility();
    return;
  }
  if (type === 'time') {
    container.innerHTML = inputMarkup({ type, title: '默认值', timeFormat: form.elements.timePattern.value }, value, 'name="defaultValue"');
    return;
  }
  if (type === 'url') {
    container.innerHTML = `<div class="sd-hyperlink-default"><input type="text" inputmode="url" name="defaultValue" aria-label="默认链接地址" maxlength="${SMART_HYPERLINK_TEXT_MAX}" placeholder="默认链接地址" value="${esc(smartHyperlinkAddress(value))}">
      <input type="text" name="defaultUrlLabel" aria-label="默认显示文字" maxlength="${SMART_HYPERLINK_TEXT_MAX}" placeholder="默认显示文字（可选）" value="${esc(value?.label)}"></div>`;
    return;
  }
  if (type === 'contact') {
    const field = { type, title: '默认联系人', multipleContacts: form.elements.multipleContacts.checked };
    container.innerHTML = `<div class="sd-choice-default"><select name="contactDefaultMode" aria-label="默认值方式"><option value="none">无</option><option value="specified">指定人</option><option value="recordCreator">添加此记录的人</option></select>${inputMarkup(field, value, 'name="defaultValue"')}</div>`;
    const mode = form.elements.contactDefaultMode, input = form.elements.defaultValue;
    mode.value = savedMode || (readSmartContacts(value).length ? 'specified' : 'none');
    const refreshVisibility = () => { input.parentElement.hidden = input.disabled = mode.value !== 'specified'; };
    mode.addEventListener('input', refreshVisibility);
    refreshVisibility();
    return;
  }
  let control;
  const entries = isChoice(type) ? smartChoiceEntries(form) : [];
  if (isChoice(type)) {
    control = document.createElement('select');
    control.multiple = type === 'multiSelect';
    const options = entries.map(item => [item.value, item.value, item.id]);
    if (!control.multiple) options.unshift(['', '选择选项']);
    const values = (Array.isArray(value) ? value : [value ?? '']).map(String);
    const chosenIds = refresh ? choiceSelectionIds(form.elements.defaultValue, true)
      : values.flatMap(label => entries.filter(entry => entry.value === label).map(entry => entry.id));
    for (const [id, label, choiceId] of options) {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = label;
      if (choiceId !== undefined) option.dataset.choiceId = choiceId;
      option.selected = choiceId !== undefined ? chosenIds.includes(choiceId) : values.includes(id);
      control.append(option);
    }
    control.dataset.choiceSelectedIds = JSON.stringify(chosenIds);
    control.addEventListener('input', () => { control.dataset.choiceSelectedIds = JSON.stringify(choiceSelectionIds(control)); });
  } else {
    const multiline = type === 'longText' || type === 'text' && /[\r\n]/.test(value ?? '');
    control = document.createElement(multiline ? 'textarea' : 'input');
    if (multiline) control.rows = 3;
    else if (type === 'text') control.autocomplete = 'off';
    else if (type === 'email') {
      control.type = type;
      control.autocomplete = 'off';
      control.dataset.smartEmailInput = '';
      control.setAttribute('role', 'combobox');
      control.setAttribute('aria-autocomplete', 'list');
      control.setAttribute('aria-expanded', 'false');
    }
    else if (type === 'recordLink') control.placeholder = '记录 ID（逗号分隔）';
    else control.inputMode = 'decimal';
    control.value = value ?? '';
  }
  control.name = 'defaultValue';
  control.setAttribute('aria-label', isChoice(type) ? '选择默认选项' : '默认值');
  if (!isChoice(type)) {
    container.replaceChildren(control);
    return;
  }
  const mode = document.createElement('select');
  mode.name = 'choiceDefaultMode';
  mode.setAttribute('aria-label', '默认值方式');
  mode.innerHTML = '<option value="none">无</option><option value="specified">指定选项</option>';
  const specified = value != null && value !== '' && (!Array.isArray(value) || value.length > 0);
  mode.value = refresh ? form.elements.choiceDefaultMode.value : specified ? 'specified' : 'none';
  const search = document.createElement('input');
  search.type = 'search';
  search.dataset.choiceDefaultSearch = '';
  search.setAttribute('aria-label', '查找默认选项');
  search.placeholder = '查找选项';
  const selectedOptions = document.createElement('div');
  selectedOptions.className = 'sd-choice-default-options';
  let closePicker;
  if (type === 'select') {
    closePicker = bindSingleChoiceDefault(selectedOptions, control, entries, search);
  } else {
    search.value = refresh ? container.querySelector('[data-choice-default-search]')?.value ?? '' : '';
    const filter = () => {
      const query = search.value.trim().toLocaleLowerCase('zh-CN');
      for (const option of control.options) option.hidden = Boolean(option.value) && !option.textContent.toLocaleLowerCase('zh-CN').includes(query);
    };
    search.addEventListener('input', event => { event.stopPropagation(); filter(); });
    search.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) event.preventDefault(); });
    selectedOptions.append(search, control);
    filter();
  }
  const refreshVisibility = () => {
    selectedOptions.hidden = control.disabled = mode.value === 'none';
    if (selectedOptions.hidden) closePicker?.();
  };
  mode.addEventListener('input', refreshVisibility);
  refreshVisibility();
  const inputs = document.createElement('div');
  inputs.className = type === 'select' ? 'sd-choice-default sd-choice-default-single' : 'sd-choice-default';
  inputs.append(mode, selectedOptions);
  container.replaceChildren(inputs);
}

function readDefault(form) {
  const input = form.elements.defaultValue;
  if (input?.disabled || input?.hasAttribute('data-checkbox-default-unset')) return '';
  const urlLabel = form.elements.defaultUrlLabel?.value;
  if (urlLabel?.trim()) return { address: input.value, label: urlLabel };
  if (input?.multiple && input.hasAttribute('data-choice-selected-ids')) {
    const labels = new Map(Array.from(input.selectedOptions, option => [option.dataset.choiceId, option.value]));
    return choiceSelectionIds(input).map(id => labels.get(id));
  }
  return input ? controlValue(input) : '';
}

export function readSmartFieldSettings(form, table, tables = [], { listRelationSources, existingField } = {}) {
  const controls = form.elements, bilateral = controls.type.value === SMART_BIDIRECTIONAL_PICKER_TYPE;
  const pickerType = controls.type.value;
  const type = bilateral ? 'recordLink' : pickerType;
  const settings = { title: controls.title.value.trim(), type, required: controls.required.checked, unique: controls.unique.checked, ...readDisplayFormatSettings(form, type) };
  if (type === 'url') settings.urlButtonText = controls.urlStyle.value === 'button'
    ? normalizeSmartHyperlinkButtonText(controls.urlButtonText.value.trim()) : null;
  if (isChoice(type)) Object.assign(settings, readSmartChoiceSettings(form), { choiceReference: readSmartChoiceReference(form) });
  if (type === 'cascade') settings.cascadeSettings = readSmartCascadeSettings(form);
  if (type === 'button') settings.buttonSettings = readSmartButtonSettings(form);
  if (type === 'automation') settings.automationSettings = readSmartAutomationSettings(form);
  if (type === 'recordLink') settings.recordLinkSettings = readRecordLinkSettings(form, tables, listRelationSources);
  if (type === 'lookup' || type === 'statistic') settings.lookupSettings = readLookupSettings(form, tables, listRelationSources);
  if (type === 'numbering') settings.numberingFormat = readNumberingFormat(form);
  if (type === 'duplicateMark') {
    const sourceFieldId = controls.duplicateMarkSourceFieldId.value;
    const indexFieldId = controls.duplicateMarkIndexFieldId.value;
    if (!sourceFieldId) {
      const trigger = form.querySelector('[data-duplicate-mark-trigger=source]');
      trigger.setAttribute('aria-invalid', 'true');
      trigger.focus();
      throw Error('请选择标记是否重复的字段');
    }
    settings.duplicateMarkSettings = { sourceFieldId, mode: controls.duplicateMarkMode.value, ...(indexFieldId ? { indexFieldId } : {}) };
    settings.required = settings.unique = false;
  }
  if (type === 'accumulation') {
    settings.accumulationSettings = readSmartAccumulationSettings(form, table);
    settings.required = settings.unique = false;
  }
  if (type === 'dateInterval') {
    settings.dateIntervalSettings = readDateIntervalSettings(form, table);
    settings.required = settings.unique = false;
  }
  if (Object.hasOwn(SMART_TRANSFORM_TITLES, type)) {
    settings.transformSettings = readSmartTransformSettings(form, table, type);
    settings.required = settings.unique = false;
  }
  if (type === 'attachment') {
    const watermark = readSmartWatermarkSettings(form);
    settings.attachmentSettings = { display: controls.attachmentDisplay.value, cameraOnly: controls.attachmentCameraOnly.checked,
      ...(watermark ? { watermark } : {}) };
  }
  if (type === 'barcode') settings.barcodeScanOnly = controls.barcodeScanOnly.checked;
  if (type === 'address') settings.addressSettings = readSmartAddressSettings(form);
  if (supportsSmartNumericRange(type)) settings.numericRange = readSmartNumericRangeSettings(form, type);
  if (type === 'progress') settings.progressRange = readSmartProgressRangeSettings(form);
  if (type === 'department') settings.departmentSettings = readSmartDepartmentSettings(form, table);
  if (type === 'date' || type === 'time') settings[`${type}Range`] = readSmartTemporalRangeSettings(form, type);
  Object.assign(settings, readMetadataSettings(form, type));
  const automaticLink = isAutomaticRecordLink(settings);
  if (automaticLink || bilateral || ['lookup', 'statistic', 'numbering', 'parentRecord', 'button', 'automation', 'richText', 'attachment', 'barcode', 'signature'].includes(type)) { settings.required = false; settings.unique = false; }
  if (type === 'contact') {
    settings.multipleContacts = controls.multipleContacts.checked;
    settings.contactDefault = controls.contactDefaultMode.value === 'recordCreator' ? 'recordCreator' : null;
    const notice = controls.noticeNewContact;
    if (notice.checked || notice.hasAttribute('data-explicit-contact-notice')) settings.noticeNewContact = notice.checked;
  }
  if (supportsPersonInfo(type)) {
    const personRoot = form.querySelector('[data-person-info-settings]');
    if (personRoot.querySelector('[data-person-info-confirm-dialog]').open) throw Error('请先确认或取消联系人设置');
    if (controls.personInfoEnabled.checked) {
      if (type === 'contact' && settings.multipleContacts) throw Error('获取更多信息需要改为单选联系人');
      settings.personInfoSettings = { parts: [...personRoot.querySelectorAll('[name=personInfoPart]:checked')].map(input => input.value) };
    } else if (personRoot.dataset.previouslyConfigured === 'true') settings.personInfoSettings = null;
  }
  if (type === 'date') settings.dateDefault = controls.dateDefaultMode.value === 'recordCreated' ? 'recordCreated' : null;
  if (type === 'formula') Object.assign(settings, readFormulaSettings(form));
  const original = form.querySelector('[data-field-settings]').dataset;
  if (type !== 'richText' || original.originalType !== 'richText') Object.assign(settings, readTextLengthSettings(form));
  // Keep the saved value when editing an older field that already combined the settings.
  const legacyUniqueDefault = type === 'text' && settings.unique && original.originalType === 'text' && original.originalUnique === 'true';
  const raw = isPhoneOrIdCard(type) ? (original.originalType === type ? JSON.parse(original.default) : null)
    : automaticLink || bilateral || ['richText', 'attachment', 'barcode', 'cascade', 'address', 'signature'].includes(type) ? ''
    : legacyUniqueDefault ? JSON.parse(original.default) ?? '' : readDefault(form);
  if (type === 'department') settings.defaultValue = original.originalType === 'department' ? JSON.parse(original.default) : null;
  else if (!bilateral && reducesManualRecordLinkToSingle(existingField, settings)) {
    const previousCardinality = { ...settings, recordLinkSettings:{ ...settings.recordLinkSettings, multiple:true } };
    const ids = parseSmartInput(previousCardinality, raw);
    settings.defaultValue = ids?.length ? ids.slice(0, 1) : null;
  }
  else if (!['richText', 'cascade'].includes(type)) settings.defaultValue = smartReadOnlyTypes.has(type) || raw === '' || Array.isArray(raw) && !raw.length ? null : parseSmartInput(settings, raw);
  return settings;
}

export function bindSmartFieldSettings(form, { tables = [], tableId, createLookupLink, quickCreateField, personalTemplates, enterpriseTemplates, checkTemplateContext, useFieldTemplate, listAttachmentAssets, uploadWatermarkLogo, notificationsAvailable, getCurrentTable = () => tables.find(table => table.id === tableId), getDocument, listRelationSources, wpsRelationSources, prepareFormula, confirmFormula, formulaDraft, saveWorkdayCalendar, wpsButtonMessages, wpsButtonScripts, formPublication, buttonDelays } = {}) {
  const root = form.querySelector('[data-field-settings]'), controls = form.elements;
  const toggle = root.querySelector('[data-field-type-toggle]'), picker = root.querySelector('[data-type-picker]'), search = root.querySelector('[data-type-search]');
  const panel = form.closest('.sd-panel');
  const panelLabel = panel?.getAttribute('aria-label');
  const centerToggle = root.querySelector('[data-field-center-toggle]');
  const center = root.querySelector('[data-field-center]');
  const centerSearch = center.querySelector('[data-field-center-search]');
  const centerContent = center.querySelector('[data-field-center-content]');
  const centerStatus = center.querySelector('[data-field-center-status]');
  const centerHeading = center.querySelector('[data-field-center-heading]');
  const templateList = center.querySelector('[data-field-template-list]');
  const templateRetry = center.querySelector('[data-field-template-retry]');
  const centerGroups = center.querySelectorAll('[data-field-center-group]');
  const centerCards = center.querySelectorAll('[data-field-center-type]');
  const centerCategories = center.querySelectorAll('[data-field-center-category]');
  let pickerMode = null;
  let centerCategory;
  let enterpriseEntries = [], templateRequest, templateMessage = '', enterpriseLoadFailed = false;
  const originalType = root.dataset.originalType, originalDefault = JSON.parse(root.dataset.default);
  bindSmartFormulaSettings(form, { tables, tableId, prepareFormula, confirmFormula, formulaDraft, getWorkdayCalendar: () => getDocument?.().workdayCalendar, saveWorkdayCalendar });
  const defaults = new Map([[originalType, originalDefault]]);
  const showNumericRange = bindSmartNumericRangeSettings(form, originalType);
  const showProgressRange = bindSmartProgressRangeSettings(form);
  const showDepartmentSettings = bindSmartDepartmentSettings(form, getCurrentTable);
  const showTemporalRange = bindSmartTemporalRangeSettings(form);
  const duplicateMark = bindDuplicateMarkSettings(form, getCurrentTable);
  const showAccumulationSettings = bindSmartAccumulationSettings(form, tables.find(table => table.id === tableId));
  const showDateIntervalSettings = bindDateIntervalSettings(form, getCurrentTable);
  const showTransformSettings = bindSmartTransformSettings(form, getCurrentTable, { quickCreateField });
  const showWatermarkSettings = bindSmartWatermarkSettings(form, { getCurrentTable, listAssets: listAttachmentAssets, uploadLogo: uploadWatermarkLogo });
  const saveFieldTemplate = form.querySelector('[data-field-template-save]');
  const footerPermission = new form.ownerDocument.defaultView.MutationObserver(() => {
    if (!enterpriseTemplates || pickerMode !== 'center' || !isFieldTemplateCategory(centerCategory)) return;
    if (toggle.disabled) invalidateEnterpriseTemplates();
    else if (centerCategory === enterpriseTemplateCategory) void loadEnterpriseTemplates();
    else { templateMessage = ''; filterCenter(); }
  });
  footerPermission.observe(toggle, { attributes: true, attributeFilter: ['disabled'] });
  let shownType;
  const uniqueByType = new Map([['phone', true], ['idCard', true]]);
  if (isPhoneOrIdCard(originalType)) uniqueByType.set(originalType, controls.unique.checked);
  let otherUnique = !isPhoneOrIdCard(originalType) && controls.unique.checked;
  const defaultModes = { date: root.dataset.dateDefault, contact: root.dataset.contactDefault };
  bindMetadataSettings(form);
  const showPersonInfoSettings = bindPersonInfoSettings(form);
  bindLookupSettings(form, tables, { createLink: createLookupLink, listRelationSources });
  const disposeCascadeSettings = bindSmartCascadeSettings(form);
  const showAddressSettings = bindSmartAddressSettings(form);
  const disposeButtonSettings = bindSmartButtonSettings(form, tables.find(table => table.id === tableId), tables, { getDocument, wpsButtonMessages, wpsButtonScripts, formPublication, buttonDelays });
  bindSmartAutomationSettings(form, tables.find(table => table.id === tableId), tables, { notificationsAvailable, quickCreateField, getDocument });
  bindNumberingSettings(form);
  const disposeRecordLinkSettings = bindRecordLinkSettings(form, tables, showValidation, listRelationSources, { wpsRelationSources });
  const showChoiceReference = bindSmartChoiceReference(form, tables, showValidation);
  bindSmartChoiceSettings(form, () => {
    const type = controls.type.value;
    if (isChoice(type)) defaultControl(form, type, readDefault(form), true);
  });
  const showLimit = bindTextLengthSettings(form);
  function showValidation() {
    const type = controls.type.value;
    const temporal = type === 'date' || type === 'time';
    const hideTimeDefault = type === 'time' && (originalType !== 'time' || originalDefault == null);
    const automatic = type === 'recordLink' && controls.recordLinkMode.value === 'automatic';
    const readOnly = automatic || type === SMART_BIDIRECTIONAL_PICKER_TYPE || ['richText', 'attachment', 'barcode', 'signature'].includes(type) || smartReadOnlyTypes.has(type);
    const hideCommon = supportsSmartNumericRange(type) && !controls.required.checked && !controls.unique.checked;
    root.querySelectorAll('[data-common-validation]').forEach(label => { label.hidden = hideCommon; });
    root.querySelector('[data-validation]').hidden = readOnly
      || ['select','multiSelect','progress','rating','contact','department'].includes(type) && !controls.required.checked && !controls.unique.checked;
    controls.required.closest('label').hidden = isPhoneOrIdCard(type) || temporal && !controls.required.checked;
    if (temporal && !controls.unique.checked) controls.unique.closest('label').hidden = true;
    root.querySelector('[data-default-setting]').hidden = readOnly || hideTimeDefault || ['rating', 'cascade', 'address', 'department', 'pageLink'].includes(type) || isPhoneOrIdCard(type) || isChoice(type) && controls.choiceReferenceEnabled.checked;
    root.querySelector('[data-page-link-note]').hidden = type !== 'pageLink';
  }
  function showTextDefaultAvailability() {
    const unavailable = controls.type.value === 'text' && controls.unique.checked;
    root.querySelector('[data-default-unavailable]').hidden = !unavailable;
    root.querySelector('[data-default-control]').hidden = unavailable;
    if (controls.type.value === 'text' && controls.defaultValue) controls.defaultValue.disabled = unavailable;
  }
  function showHyperlinkStyle() {
    const isUrl = controls.type.value === 'url';
    const showButton = isUrl && controls.urlStyle.value === 'button';
    root.querySelector('[data-hyperlink-settings]').hidden = !isUrl;
    root.querySelector('[data-hyperlink-button-setting]').hidden = !showButton;
    controls.urlButtonText.disabled = !showButton;
  }
  function showType() {
    const type = controls.type.value;
    if (shownType === type) return;
    if (shownType) {
      if (isPhoneOrIdCard(shownType)) uniqueByType.set(shownType, controls.unique.checked);
      else otherUnique = controls.unique.checked;
      controls.unique.checked = uniqueByType.get(type) ?? otherUnique;
    }
    if (shownType === 'date' || shownType === 'contact') {
      defaultModes[shownType] = controls[`${shownType}DefaultMode`].value;
      defaults.set(shownType, controlValue(controls.defaultValue));
    } else if (shownType && !smartReadOnlyTypes.has(shownType)) defaults.set(shownType, shownType === 'text' ? controls.defaultValue?.value : readDefault(form));
    shownType = type;
    controls.title.required = !prepareFormula || type !== 'formula' || Boolean(root.querySelector('[data-formula]').dataset.formulaFieldId);
    const displayType = root.dataset.outputType || type;
    toggle.innerHTML = `${icon(displayType)}<span>${typeLabel(displayType)}</span><span aria-hidden="true">⌄</span>`;
    toggle.setAttribute('aria-label', `字段类型，${typeLabel(displayType)}`);
    for (const item of picker.querySelectorAll('[data-choose-type]')) item.setAttribute('aria-pressed', String(item.dataset.chooseType === type));
    for (const item of centerCards) {
      if (item.hasAttribute('aria-pressed')) item.setAttribute('aria-pressed', String(item.dataset.fieldCenterType === type));
    }
    root.querySelector('[data-choices]').hidden = !isChoice(type);
    showChoiceReference();
    root.querySelector('[data-record-link-settings]').hidden = !isRecordLinkPickerType(type);
    root.querySelector('[data-lookup-settings]').hidden = type !== 'lookup' && type !== 'statistic';
    duplicateMark.show(type);
    showAccumulationSettings(type);
    showDateIntervalSettings(type);
    showTransformSettings(type);
    root.querySelector('[data-contact]').hidden = type !== 'contact';
    showPersonInfoSettings();
    root.querySelector('[data-cascade-settings]').hidden = type !== 'cascade';
    const buttonSettings = root.querySelector('[data-button-settings]');
    buttonSettings.hidden = buttonSettings.disabled = type !== 'button';
    root.querySelector('[data-attachment-settings]').hidden = type !== 'attachment';
    showWatermarkSettings();
    root.querySelector('[data-barcode-settings]').hidden = type !== 'barcode';
    root.querySelector('[data-formula]').hidden = type !== 'formula';
    showValidation();
    showAddressSettings(type);
    showNumericRange(type);
    showProgressRange();
    showDepartmentSettings();
    showTemporalRange(type);
    showLimit();
    if (type === SMART_BIDIRECTIONAL_PICKER_TYPE || isPhoneOrIdCard(type) || ['richText', 'attachment', 'barcode', 'cascade', 'address', 'signature', 'department', 'pageLink'].includes(type) || smartReadOnlyTypes.has(type)) root.querySelector('[data-default-control]').replaceChildren();
    else defaultControl(form, type, defaults.has(type) ? defaults.get(type)
      : originalType === 'richText' && isText(type) ? plainSmartRichText(originalDefault) : undefined, false, defaultModes[type]);
    showTextDefaultAvailability();
    showDisplayFormatSettings(root, form, type);
    showHyperlinkStyle();
  }
  function filterTypes() {
    const query = search.value.trim().toLocaleLowerCase();
    let matches = 0;
    for (const group of picker.querySelectorAll('[data-type-group]')) {
      const label = group.dataset.typeGroup;
      let visible = 0;
      for (const item of group.querySelectorAll('[data-choose-type]')) {
        item.hidden = !matchFieldType(item.dataset.chooseType, query, label);
        if (!item.hidden) visible++;
      }
      group.hidden = !visible;
      matches += visible;
    }
    picker.querySelector('[data-no-types]').hidden = !!matches;
  }
  function filterCenter() {
    const query = centerSearch.value.trim().toLocaleLowerCase();
    const visibleTypes = new Set();
    let hasCatalog = false;
    for (const group of centerGroups) {
      const groupName = group.dataset.fieldCenterGroup;
      const showGroup = (centerCategory === '全部' && groupName !== '精选') || groupName === centerCategory;
      let visible = 0;
      for (const card of group.querySelectorAll('[data-field-center-type]')) {
        const type = card.dataset.fieldCenterType;
        const inCategory = showGroup && (query.length > 0 || !fieldCenterSearchOnly.has(type));
        hasCatalog ||= inCategory;
        card.hidden = !inCategory || visibleTypes.has(type) || !matchFieldType(type, query, fieldPurposes[type]);
        if (!card.hidden) {
          visibleTypes.add(type);
          visible++;
        }
      }
      group.hidden = !visible;
    }
    templateList.hidden = !isFieldTemplateCategory(centerCategory);
    const enterprise = centerCategory === enterpriseTemplateCategory;
    if (templateRetry) templateRetry.hidden = !enterprise || !enterpriseLoadFailed || Boolean(templateRequest) || toggle.disabled;
    if (!templateList.hidden) {
      centerHeading.hidden = false;
      const activeMenu = templateList.querySelector('details[open]')?.closest('[data-field-template-card]')?.dataset.fieldTemplateCard;
      templateList.replaceChildren();
      templateList.setAttribute('aria-busy', String(Boolean(templateRequest)));
      try {
        const templates = enterprise ? enterpriseEntries : personalTemplates?.store.list() ?? [];
        const displayed = templates.filter(({ field }) => `${field.title} ${typeLabel(field.type)}`.toLocaleLowerCase().includes(query));
        const disabled = toggle.disabled || Boolean(templateRequest) ? ' disabled' : '';
        const shareUnavailable = !enterpriseTemplates || enterpriseTemplates.identitySignal?.aborted;
        const shareAttributes = shareUnavailable ? ' title="当前会话无法共享企业模板" disabled' : disabled;
        const personalActions = field => `<button type="button" data-field-template-share${field.type === 'formula' ? ' title="公式模板仅供个人使用" disabled' : shareAttributes}>共享至企业</button>
          <button type="button" data-field-template-delete${disabled}>删除</button>`;
        templateList.innerHTML = displayed.map(({ id, field, owned }) => `<article class="sd-field-template-card" data-field-template-card="${esc(id)}">
          ${icon(field.type)}<span><strong>${esc(field.title)}</strong><small>「${typeLabel(field.type)}」字段</small></span>
          <button type="button" data-field-template-use${disabled}>使用</button>
          ${!enterprise || owned ? `<details${id === activeMenu ? ' open' : ''}><summary data-field-template-menu aria-label="模板操作">⋯</summary><div>
            ${enterprise ? `<button type="button" data-field-template-unshare${disabled}>取消共享</button>` : personalActions(field)}
          </div></details>` : ''}</article>`).join('');
        centerStatus.textContent = templateMessage || (displayed.length ? '' : templates.length ? '没有匹配的模板'
          : enterprise ? '暂无企业共享模板' : personalTemplates ? '暂无个人字段模板' : '当前会话无法使用个人字段模板');
        centerStatus.hidden = !centerStatus.textContent;
      } catch (error) { templateError(error); }
      return;
    }
    centerHeading.hidden = centerStatus.hidden = visibleTypes.size > 0;
    centerStatus.textContent = visibleTypes.size ? '' : hasCatalog ? '没有匹配的字段类型' : `暂无${centerCategory}字段。`;
  }
  function templateError(error) {
    centerStatus.hidden = false;
    centerStatus.textContent = error.message;
  }
  function stopTemplateRequest() {
    const request = templateRequest;
    templateRequest = undefined;
    request?.abort();
  }
  function clearTemplateCenter() {
    stopTemplateRequest();
    enterpriseEntries = [];
    templateList.replaceChildren();
    templateMessage = '';
    enterpriseLoadFailed = false;
  }
  function invalidateEnterpriseTemplates() {
    if (pickerMode !== 'center' || !isFieldTemplateCategory(centerCategory)) return;
    clearTemplateCenter();
    templateMessage = '当前企业模板权限已失效，请重新打开智能表格';
    filterCenter();
  }
  const templateIdentity = enterpriseTemplates?.identitySignal;
  templateIdentity?.addEventListener('abort', invalidateEnterpriseTemplates, { once: true });
  function checkEnterpriseTemplateAccess() {
    checkTemplateContext?.();
    if (!enterpriseTemplates || toggle.disabled) throw Error('当前没有管理企业模板的编辑权限');
    if (templateIdentity?.aborted) throw Error('当前 WPS 账号或工程会话已改变，请重新打开智能表格');
    enterpriseTemplates.check?.();
  }
  async function requestEnterpriseTemplate(message, action, apply, isList = false) {
    if (templateRequest) return;
    const request = new form.ownerDocument.defaultView.AbortController();
    templateRequest = request;
    templateMessage = message;
    enterpriseLoadFailed = false;
    filterCenter();
    try {
      checkEnterpriseTemplateAccess();
      const result = await action(request.signal);
      if (templateRequest !== request) return;
      checkEnterpriseTemplateAccess();
      templateMessage = '';
      apply(result);
    } catch (error) {
      if (templateRequest !== request) return;
      templateMessage = error.message || '无法管理企业共享模板';
      enterpriseLoadFailed = isList && !templateIdentity?.aborted && !toggle.disabled;
    } finally {
      if (templateRequest === request) {
        templateRequest = undefined;
        filterCenter();
      }
    }
  }
  async function loadEnterpriseTemplates() {
    await requestEnterpriseTemplate('正在读取企业共享模板…', signal => enterpriseTemplates.list({ signal }), result => {
      if (!Array.isArray(result?.templates)) throw Error('无法读取企业共享模板');
      enterpriseEntries = result.templates.map(readEnterpriseFieldTemplate);
    }, true);
  }
  function selectCenterCategory(category) {
    clearTemplateCenter();
    centerCategory = category;
    for (const button of centerCategories) {
      button.setAttribute('aria-pressed', String(button.dataset.fieldCenterCategory === category));
    }
    centerHeading.textContent = category === '全部' ? '字段中心' : category;
    centerSearch.value = '';
    centerContent.scrollTop = 0;
    filterCenter();
    if (category === enterpriseTemplateCategory) void loadEnterpriseTemplates();
  }
  function setPicker(mode, restoreFocus = true) {
    const previousToggle = pickerMode === 'center' ? centerToggle : toggle;
    if (pickerMode === 'center' && mode !== 'center') clearTemplateCenter();
    if (picker.hasAttribute('popover')) {
      picker.hidePopover();
      picker.removeAttribute('popover');
    }
    pickerMode = mode;
    const exploring = mode === 'center';
    picker.hidden = mode !== 'types';
    center.hidden = !exploring;
    if (panel) {
      panel.toggleAttribute('data-field-center-open', exploring);
      panel.setAttribute('aria-label', exploring ? centerToggle.textContent : panelLabel);
    }
    toggle.setAttribute('aria-expanded', String(mode === 'types'));
    centerToggle.setAttribute('aria-expanded', String(exploring));
    if (mode === null) {
      if (restoreFocus) {
        const target = previousToggle.disabled ? form.querySelector('[data-action=export-json]') : previousToggle;
        target?.focus();
      }
      return;
    }
    if (exploring) {
      selectCenterCategory('全部');
      centerSearch.focus({ preventScroll: true });
      return;
    }
    const win = form.ownerDocument.defaultView;
    const bounds = panel?.getBoundingClientRect();
    if (bounds && picker.showPopover) {
      const width = 308, gap = 8, margin = 8;
      const right = bounds.right + gap, left = bounds.left - gap - width;
      const x = right + width + margin <= win.innerWidth ? right : left >= margin ? left : null;
      if (x != null) {
        const y = Math.max(margin, Math.min(bounds.top, win.innerHeight - 360));
        picker.style.setProperty('--sd-type-left', `${x}px`);
        picker.style.setProperty('--sd-type-top', `${y}px`);
        picker.setAttribute('popover', 'manual');
        picker.showPopover();
      }
    }
    search.value = '';
    filterTypes();
    search.focus({ preventScroll: picker.hasAttribute('popover') });
  }
  toggle.addEventListener('click', () => setPicker(pickerMode === 'types' ? null : 'types'));
  centerToggle.addEventListener('click', () => setPicker('center'));
  saveFieldTemplate?.addEventListener('click', () => {
    try { personalTemplates.save(); }
    catch (error) { form.querySelector('[data-panel-error]').textContent = error.message; }
  });
  form.addEventListener('click', event => {
    if (pickerMode === 'types' && !picker.contains(event.target) && !toggle.contains(event.target)) setPicker(null, false);
  });
  function selectFieldType(type) {
    const changed = controls.type.value !== type;
    controls.type.value = type;
    if (changed) controls.type.dispatchEvent(new Event('input', { bubbles: true }));
    setPicker(null);
  }
  function bindTypePicker(surface, input, filter, selector) {
    input.addEventListener('input', event => { event.stopPropagation(); filter(); });
    surface.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setPicker(null);
      }
      if (surface === center && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.stopPropagation();
        if (event.target !== input) event.preventDefault();
      }
      if (event.key === 'Enter' && event.target === input) {
        event.preventDefault();
        if (surface === center && isFieldTemplateCategory(centerCategory)) templateList.querySelector('[data-field-template-use]:not(:disabled)')?.click();
        else surface.querySelector(`${selector}:not([hidden]):not(:disabled)`)?.click();
      }
    });
  }
  bindTypePicker(picker, search, filterTypes, '[data-choose-type]');
  bindTypePicker(center, centerSearch, filterCenter, '[data-field-center-type]');
  center.addEventListener('click', event => {
    const category = event.target.closest('[data-field-center-category]');
    if (category) {
      selectCenterCategory(category.dataset.fieldCenterCategory);
      return;
    }
    if (event.target.closest('[data-field-center-back]')) {
      setPicker(null);
      return;
    }
    if (event.target.closest('[data-field-template-retry]')) {
      if (centerCategory === enterpriseTemplateCategory && !templateRetry.disabled) void loadEnterpriseTemplates();
      return;
    }
    const templateAction = event.target.closest('[data-field-template-use],[data-field-template-delete],[data-field-template-share],[data-field-template-unshare]');
    if (templateAction && isFieldTemplateCategory(centerCategory)) {
      if (templateAction.disabled || templateRequest || toggle.disabled) return;
      const id = templateAction.closest('[data-field-template-card]').dataset.fieldTemplateCard;
      const enterprise = centerCategory === enterpriseTemplateCategory;
      try {
        if (enterprise) checkEnterpriseTemplateAccess();
        const entries = enterprise ? enterpriseEntries : personalTemplates?.store.list() ?? [];
        const template = entries.find(item => item.id === id);
        if (!template) throw Error('模板已删除，请重新选择');
        if (templateAction.hasAttribute('data-field-template-delete')) {
          personalTemplates.store.remove(id);
          filterCenter();
          centerSearch.focus({ preventScroll: true });
        } else if (templateAction.hasAttribute('data-field-template-share')) {
          void requestEnterpriseTemplate('正在共享至企业…', signal => enterpriseTemplates.share(template.field, { signal }), result => {
            readEnterpriseFieldTemplate(result?.template);
            selectCenterCategory(enterpriseTemplateCategory);
            centerSearch.focus({ preventScroll: true });
          });
        } else if (templateAction.hasAttribute('data-field-template-unshare')) {
          if (!template.owned) return;
          void requestEnterpriseTemplate('正在取消共享…', signal => enterpriseTemplates.unshare(id, { signal }), result => {
            if (result?.removed !== true) throw Error('无法取消共享企业模板');
            enterpriseEntries = enterpriseEntries.filter(entry => entry.id !== id);
            centerSearch.focus({ preventScroll: true });
          });
        } else {
          useFieldTemplate?.(template);
        }
      } catch (error) { templateError(error); }
      return;
    }
    const item = event.target.closest('[data-field-center-type]');
    if (!item || item.disabled) return;
    if (item.dataset.fieldCenterType === imageWatermarkUtility) {
      selectFieldType('attachment');
      controls.attachmentWatermarkEnabled.focus();
    } else selectFieldType(item.dataset.fieldCenterType);
  });
  picker.addEventListener('click', event => {
    const item = event.target.closest('[data-choose-type]');
    if (item && !item.disabled) selectFieldType(item.dataset.chooseType);
  });
  controls.type.addEventListener('input', showType);
  controls.type.addEventListener('change', showType);
  controls.urlStyle.addEventListener('input', showHyperlinkStyle);
  controls.urlStyle.addEventListener('change', showHyperlinkStyle);
  controls.unique.addEventListener('input', showTextDefaultAvailability);
  controls.numberDecimalPlaces.addEventListener('input', () => showDisplayFormatSettings(root, form, controls.type.value));
  controls.ratingMaximum.addEventListener('input', () => showDisplayFormatSettings(root, form, controls.type.value));
  controls.formula.addEventListener('input', () => showDisplayFormatSettings(root, form, controls.type.value));
  controls.formulaResultKind.addEventListener('input', () => showDisplayFormatSettings(root, form, controls.type.value));
  controls.timePattern.addEventListener('input', () => {
    const entry = controls.defaultValue?.closest('[data-smart-time]');
    if (entry) entry.dataset.timeFormat = controls.timePattern.value;
  });
  controls.dateWeekday.addEventListener('input', () => showDisplayFormatSettings(root, form, controls.type.value));
  controls.dateMarkRestDays.addEventListener('input', () => {
    controls.defaultValue?.closest('[data-smart-date]')?.toggleAttribute('data-mark-rest-days', controls.dateMarkRestDays.checked);
  });
  controls.metadataShowTime.addEventListener('input', () => showDisplayFormatSettings(root, form, controls.type.value));
  controls.metadataDatePattern.addEventListener('input', () => showDisplayFormatSettings(root, form, controls.type.value));
  controls.dateTime.addEventListener('input', () => {
    if (shownType !== 'date') return;
    defaultControl(form, 'date', controlValue(controls.defaultValue), false, controls.dateDefaultMode.value);
    showDisplayFormatSettings(root, form, 'date');
  });
  controls.multipleContacts.addEventListener('input', () => {
    const input = controls.defaultValue;
    if (controls.type.value === 'contact' && input) input.parentElement.dataset.multipleContacts = String(controls.multipleContacts.checked);
  });
  showType();
  return () => {
    stopTemplateRequest();
    templateIdentity?.removeEventListener('abort', invalidateEnterpriseTemplates);
    footerPermission.disconnect();
    disposeRecordLinkSettings?.();
    disposeCascadeSettings();
    disposeButtonSettings();
    showPersonInfoSettings.dispose();
    duplicateMark.dispose();
    showTransformSettings.dispose();
    showWatermarkSettings.dispose();
  };
}
