import { coerceSmartValue, isSmartDocumentDate, normalizeSmartPerson, smartDateTimeInShanghai, SMART_CURRENCY_MAX_PRECISION, SMART_DOCUMENT_LIMITS, SMART_RATING_MAXIMUM } from './smart-document.js';
import { normalizeSmartHyperlinkButtonText } from './smart-document-hyperlink.js';
import { SMART_ATTACHMENT_LIMIT } from './smart-document-attachment.js';
import { formatSmartValue } from './smart-document-query.js';
import { wpsRelationType } from './wps-dbsheet-relations.js';
import { readWpsAutoNumberFormat, readWpsAutoNumberOrdinal } from './wps-dbsheet-auto-number.js';
import { normalizeSmartAddress, normalizeSmartAddressSettings } from './smart-document-address.js';

const types = new Map([
  ['SingleLineText', 'text'], ['MultiLineText', 'longText'], ['Number', 'number'], ['Currency', 'currency'],
  ['Percent', 'percent'], ['Percentage', 'percent'],
  ['Date', 'date'], ['Time', 'time'], ['Checkbox', 'checkbox'], ['SingleSelect', 'select'],
  ['MultipleSelect', 'multiSelect'], ['Email', 'email'], ['Url', 'url'], ['Complete', 'progress'],
  ['Contact', 'contact'], ['Rating', 'rating'], ['Attachment', 'attachment'], ['ID', 'idCard'], ['Phone', 'phone'],
  ['CreatedTime', 'createdAt'], ['LastModifiedTime', 'updatedAt'], ['CreatedBy', 'createdBy'], ['LastModifiedBy', 'updatedBy'],
  ['AutoNumber', 'numbering'],
  ['Address', 'address'],
]);
const choiceTypes = new Set(['select', 'multiSelect']);
const uniqueTypes = new Set(['text', 'longText', 'idCard', 'phone']);
const metadataKeys = new Map([['createdAt', 'created_time'], ['updatedAt', 'last_modified_time']]);
const actorKeys = new Map([['createdBy', 'creator'], ['updatedBy', 'last_modified_by']]);
const wpsCurrencyCodes = { $: 'USD', '€': 'EUR' };
const datePatterns = new Map([
  ['yyyy-mm-dd', 'YYYY-MM-DD'], ['yyyy/mm/dd', 'YYYY/MM/DD'], ['yyyy/m/d', 'YYYY/M/D'],
  ['yyyy"年"m"月"d"日"', 'YYYY年M月D日'], ['yyyy"年"m"月"', 'YYYY年M月'], ['mm/dd', 'MM/DD'],
]);
const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const sourceFieldKeys = new Set(['id', 'name', 'type', 'data']);
const sourceAttachmentKeys = new Set(['uploadId', 'fileName', 'size', 'source', 'type', 'linkUrl', 'imgSize']);
const wpsCloudShareUrl = /^https:\/\/(?:(?:www|365)\.)?kdocs\.cn\/l\/[A-Za-z0-9_-]{1,128}\/?$/i;
const controlCharacters = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [null, Object.prototype].includes(Object.getPrototypeOf(value));
const isText = (value, limit) => typeof value === 'string' && value.length <= limit && !controlCharacters.test(value);
const isBlank = value => value == null || value === '';
const reject = message => { throw new Error(message); };

function report(issue, code, field, message, recordId) {
  const detail = { code, fieldId: field.id, message: `字段「${field.name ?? field.id}」${message}` };
  if (recordId !== undefined) detail.recordId = recordId;
  issue(detail);
}

function dateOnly(value) {
  const parts = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/.exec(value);
  const chinese = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/.exec(value);
  if (!parts && !chinese) return reject('日期格式无法确认');
  const [year, month, day] = parts ? [parts[1], parts[3], parts[4]] : chinese.slice(1);
  const date = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  if (!isSmartDocumentDate(date)) return reject('日期无效');
  return date;
}

export function parseWpsDateValue(value) {
  const parts = typeof value === 'string' && /^(\S+)(?: (星期[日一二三四五六]))?(?: (\d{1,2}:[0-5]\d(?::[0-5]\d)?))?$/.exec(value);
  if (!parts) return reject('应为不含时区的日期文本');
  const [, dateText, weekday, clock] = parts;
  const date = dateOnly(dateText);
  if (weekday && weekdays[new Date(`${date}T00:00:00Z`).getUTCDay()] !== weekday) return reject('日期与星期不一致');
  if (!clock) return date;
  const time = timeOnly(clock.split(':').length === 2 ? `${clock}:00` : clock);
  return `${date}T${time}`;
}

export function parseWpsDateFormat(value) {
  const mask = typeof value === 'string' && /^(\S+?)( aaaa)?( hh:mm(:ss)?)?$/.exec(value.trim().toLowerCase().replace(/;@$/, ''));
  const pattern = mask && datePatterns.get(mask[1]);
  if (!pattern) return undefined;
  return { pattern, showWeekday: Boolean(mask[2]), ...(mask[3] ? { showTime: true } : {}), ...(mask[4] ? { showSeconds: true } : {}) };
}

function parseWpsTimeFormat(value, metadata = false) {
  const mask = typeof value === 'string' && /^(\[\$-409\])?(hh?):mm(:ss)?( am\/pm)?(?:;@)?$/.exec(value.trim().toLowerCase());
  if (!mask || (mask[1] && !mask[4])) return undefined;
  const [, , hours, seconds, period] = mask;
  const hourPattern = period ? (metadata ? hours : 'hh') : 'HH';
  return `${hourPattern}:mm${seconds ?? ''}${period ? ' AM/PM' : ''}`;
}

function dateSettings(data, field, notify) {
  if (!isBlank(data.number_format)) {
    const format = parseWpsDateFormat(data.number_format);
    if (format) field.dateFormat = format;
    else notify('field-format', '的 number_format 无法在络简中保留');
  }
  const { default_value_type: mode, default_value: value } = data;
  if (mode === 'Normal') {
    // The V7 response example uses an empty string for an unset fixed date.
    if (value === '') return;
    try { field.defaultValue = parseWpsDateValue(value); }
    catch { notify('field-metadata', '的日期默认值 default_value 缺失或无法转换'); }
  } else if (mode === 'RecordCreateTime' && isBlank(value)) {
    field.dateDefault = 'recordCreated';
  } else if (!isBlank(mode) || !isBlank(value)) {
    notify('field-metadata', '的日期默认设置 default_value_type 无法保留');
  }
}

function timeOnly(value) {
  const match = typeof value === 'string' && /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?(?: (AM|PM))?$/i.exec(value);
  if (!match) return reject('应为不含日期或时区的时刻');
  const [, hourText, minutes, seconds = '00', meridiem] = match;
  let hour = Number(hourText);
  if (meridiem) {
    if (hour < 1 || hour > 12) return reject('十二小时制时刻无效');
    hour = hour % 12 + (meridiem.toUpperCase() === 'PM' ? 12 : 0);
  } else if (hour > 23) return reject('时刻无效');
  return `${String(hour).padStart(2, '0')}:${minutes}:${seconds}`;
}

function checkText(value, limit, message) {
  if (!isText(value, limit)) return reject(message);
  return value;
}

function readOptionColor({ color, colorHex }) {
  const hex = typeof colorHex === 'string' && /^#[0-9a-f]{6}$/i.test(colorHex) ? colorHex : null;
  if (!isBlank(colorHex) && !hex) return reject('colorHex 格式无效');
  if (isBlank(color)) return hex;
  if (!Number.isInteger(color) || color < -0x80000000 || color > 0xffffffff) return reject('color 须是 32 位 ARGB 整数');
  const argb = (color >>> 0).toString(16).padStart(8, '0').toUpperCase();
  if (!argb.startsWith('FF')) return reject('color 的透明度无法保留');
  const rgb = `#${argb.slice(2)}`;
  if (hex && hex.toUpperCase() !== rgb) return reject('color 和 colorHex 值不一致');
  return hex ?? rgb;
}

function readChoices(source, field, notify) {
  const items = source.data?.items ?? [];
  field.options = [];
  if (!Array.isArray(items) || items.length > SMART_DOCUMENT_LIMITS.choiceOptions) {
    notify('field-choices', '的选项数量或结构无法导入');
    return;
  }
  const labels = new Set();
  const ids = new Set();
  const colors = [];
  for (const item of items) {
    if (!isObject(item) || !isText(item.value, SMART_DOCUMENT_LIMITS.title) || !item.value.trim()) {
      notify('field-choices', '含无效的选项文本');
      continue;
    }
    if (typeof item.id !== 'string' || !item.id.length || ids.has(item.id)) notify('field-choices', '含缺失或重复的选项 ID');
    ids.add(item.id);
    if (labels.has(item.value)) {
      notify('field-choices', `含重复的选项「${item.value}」`);
      continue;
    }
    labels.add(item.value);
    field.options.push(item.value);
    try {
      const color = readOptionColor(item);
      if (color) colors.push({ value: item.value, color });
    } catch (error) { notify('option-color', `的选项「${item.value}」${error.message}`); }
    for (const key of Object.keys(item)) {
      if (!['id', 'value', 'color', 'colorHex'].includes(key)) notify('field-metadata', `的选项含未识别设置 ${key}`);
    }
  }
  if (colors.length) field.optionColors = colors;
}

// Contact cells, actor cells and creator defaults use different spellings for
// the same profile. Keep snapshot IDs intact and reject conflicting aliases.
const profileNames = ['nickname', 'nickName', 'nick_name'];
const profileAvatars = ['avatar_url', 'avatar'];
const profileKeys = new Set(['id', ...profileNames, ...profileAvatars]);
function readWpsProfile(profile, creatorDefault = false) {
  if (!isObject(profile) || Object.keys(profile).some(key => !profileKeys.has(key) && !(creatorDefault && key === 'company_id'))) {
    reject('人员资料结构无法完整保留');
  }
  if (creatorDefault && profile.company_id !== undefined && !isText(profile.company_id, SMART_DOCUMENT_LIMITS.title)) {
    reject('company_id 须为有效文本');
  }
  function readAlias(keys) {
    const values = new Set(keys.map(key => profile[key]).filter(value => !isBlank(value)));
    if (values.size > 1) reject('人员资料不一致');
    return values.values().next().value;
  }
  const name = readAlias(profileNames), avatarUrl = readAlias(profileAvatars);
  return { id: profile.id, ...(name === undefined ? {} : { name }), ...(avatarUrl === undefined ? {} : { avatarUrl }) };
}

function validateRecordCreatorProfiles(values) {
  if (!Array.isArray(values) || values.length > SMART_DOCUMENT_LIMITS.options) {
    reject('联系人资料须为数量受限的对象数组');
  }
  coerceSmartValue({ type: 'contact' }, values.map(profile => readWpsProfile(profile, true)));
}

function contactSettings(data, field, notify) {
  if (data.support_multi !== undefined && typeof data.support_multi !== 'boolean'
      || data.multiple_contacts !== undefined && typeof data.multiple_contacts !== 'boolean') {
    notify('field-metadata', '的 multiple_contacts 或 support_multi 无效');
  } else if (data.support_multi !== undefined && data.multiple_contacts !== undefined && data.support_multi !== data.multiple_contacts) {
    notify('field-metadata', '的 multiple_contacts 和 support_multi 不一致');
  } else if (data.multiple_contacts !== undefined || data.support_multi !== undefined) {
    field.multipleContacts = data.multiple_contacts ?? data.support_multi;
  }
  const { default_value_type: mode, default_value: value, default_value_array: values } = data;
  const creator = mode === 'RecordCreator' && isBlank(value);
  const unsupportedValues = values !== undefined && (!Array.isArray(values) || values.length > 0);
  if (creator) {
    try {
      // GetField can include a profile in its response alongside the dynamic rule.
      if (values !== undefined) validateRecordCreatorProfiles(values);
      field.contactDefault = 'recordCreator';
    } catch (error) {
      notify('field-metadata', `的联系人默认设置 default_value_array 无法核对（${error.message}）`);
    }
  } else if (mode === 'Normal' && !isBlank(value) && !unsupportedValues) {
    try { field.defaultValue = coerceSmartValue(field, [{ id: value }]); }
    catch { notify('field-metadata', '的联系人默认值 default_value 无法转换'); }
  } else if (!isBlank(value) || !isBlank(mode) && mode !== 'Normal') {
    notify('field-metadata', '的联系人默认设置 default_value 或 default_value_type 无法保留');
  }
  if (unsupportedValues && !creator) {
    notify('field-metadata', '的联系人默认设置 default_value_array 无法保留');
  }
  if (data.notice_new_contact !== undefined) {
    if (typeof data.notice_new_contact === 'boolean') field.noticeNewContact = data.notice_new_contact;
    else notify('field-metadata', '的联系人通知设置 notice_new_contact 须为布尔值');
  }
}

function ratingMaximum(data) {
  const { max, max_value: maxValue } = data ?? {};
  // The WPS Rating example uses max_value, while the whole-table example uses max.
  if (max !== undefined && maxValue !== undefined && max !== maxValue) {
    return reject('max 和 max_value 不一致');
  }
  const maximum = maxValue === undefined ? max : maxValue;
  if (maximum === undefined) return SMART_RATING_MAXIMUM;
  if (!Number.isInteger(maximum) || maximum < 1 || maximum > SMART_RATING_MAXIMUM) {
    const key = maxValue === undefined ? 'max' : 'max_value';
    return reject(`${key} 应为 1–${SMART_RATING_MAXIMUM} 的整数`);
  }
  return maximum;
}

function readAddress(value) {
  if (isBlank(value)) return null;
  if (!isObject(value) || Object.keys(value).some(key => !['districts', 'detail', 'type'].includes(key))
      || value.type !== undefined && value.type !== 'Address') {
    return reject('须为分开保存区划和详细地址的 Address 对象');
  }
  return normalizeSmartAddress({ districts: value.districts, ...(value.detail !== undefined ? { detail: value.detail } : {}) });
}

function addressSettings(data, field, notify) {
  const { address_level: level = 3, detailed_address: detailed = true, preset_address: rawPreset } = data;
  if (!Number.isInteger(level) || level < 1 || level > 5) return notify('field-metadata', '的 address_level 须为 1–5');
  if (typeof detailed !== 'boolean') return notify('field-metadata', '的 detailed_address 须为布尔值');
  try {
    const preset = readAddress(rawPreset);
    field.addressSettings = normalizeSmartAddressSettings({ level, detailed, usePreset: preset !== null, ...(preset ? { preset } : {}) });
  } catch (error) { notify('field-metadata', `的 preset_address 无法保留：${error.message}`); }
}

function watchedFieldSettings(data, field, fieldId, notify) {
  const { watch_all: all = true, watched_field: watched } = data;
  if (typeof all !== 'boolean' || watched !== undefined && (!Array.isArray(watched)
      || watched.length > SMART_DOCUMENT_LIMITS.fields || watched.some(id => typeof id !== 'string' || !id.length)
      || new Set(watched).size !== watched.length)) {
    notify('field-metadata', '的 watch_all 或 watched_field 无效');
    return;
  }
  if (all ? Boolean(watched?.length) : !watched) {
    notify('field-metadata', '的 watch_all 与 watched_field 不一致');
  } else if (!all) {
    try { field.trackedFieldIds = watched.map(fieldId); }
    catch (error) { notify('field-metadata', `的 watched_field 无法保留：${error.message}`); }
  }
}

/** Project only field definitions that have a native representation. */
export function convertWpsFields(fields, { fieldId, issue, relations, formulas }) {
  const converted = [];
  for (const source of fields) {
    const notify = (code, message) => report(issue, code, source, message);
    const relationType = relations && wpsRelationType(source.type, source.data);
    const type = types.get(source.type) ?? relationType ?? (formulas && source.type === 'Formula' ? 'formula' : undefined);
    if (!type) {
      notify('unsupported-field-type', `的 WPS 类型 ${source.type} 暂无法保留`);
      continue;
    }
    if (!isText(source.name, SMART_DOCUMENT_LIMITS.title) || !source.name.trim()) {
      notify('field-title', '的名称为空或超出络简字段长度限制');
      continue;
    }
    const field = { id: fieldId(source.id), title: source.name, type };
    converted.push(field);
    for (const key of Object.keys(source)) {
      if (!sourceFieldKeys.has(key)) notify('field-metadata', `包含未识别的字段设置 ${key}`);
    }
    if (relationType) {
      try { Object.assign(field, relations.field(source)); }
      catch (error) { notify('field-metadata', `的关联配置无法保留（${error.message}）`); }
      continue;
    }
    if (type === 'formula') {
      try { Object.assign(field, formulas.field(source)); }
      catch (error) { notify('field-metadata', `的公式设置无法保留（${error.message}）`); }
      continue;
    }
    const { data } = source;
    if (type === 'numbering') {
      try { field.numberingFormat = readWpsAutoNumberFormat(data?.number_format); }
      catch (error) { notify('field-format', `的 number_format 无法保留：${error.message}`); }
    }
    if (data == null) {
      if (choiceTypes.has(type)) field.options = [];
      continue;
    }
    if (!isObject(data)) {
      notify('field-metadata', '的 data 应为对象');
      continue;
    }
    const known = new Set();
    if (type === 'numbering') known.add('number_format');
    if (uniqueTypes.has(type)) {
      known.add('unique_value');
      if (typeof data.unique_value === 'boolean') field.unique = data.unique_value;
      else if (data.unique_value !== undefined) notify('field-metadata', '的 unique_value 须为布尔值');
    }
    if (type === 'number') {
      const format = data.number_format;
      known.add('number_format');
      const mask = typeof format === 'string' && /^(#,##)?0(?:\.(0{1,9}))?(?:[_*] )?$/.exec(format);
      if (mask) field.numberFormat = { decimalPlaces: mask[2]?.length ?? 0, useGrouping: Boolean(mask[1]) };
      else if (!isBlank(format) && (typeof format !== 'string' || !/^general$/i.test(format.trim()))) {
        notify('field-format', '的 number_format 无法在络简中保留');
      }
    }
    if (type === 'currency') {
      known.add('number_format');
      const mask = data.number_format;
      const parsed = typeof mask === 'string' && /^([$€])#,##0(?:\.(0+))?(?:_ )?$/.exec(mask);
      const decimalPlaces = parsed ? parsed[2]?.length ?? 0 : 0;
      if (parsed && decimalPlaces <= SMART_CURRENCY_MAX_PRECISION) {
        field.currencyFormat = { code: wpsCurrencyCodes[parsed[1]], decimalPlaces };
      } else if (typeof mask === 'string' && /^[¥￥]/u.test(mask)) {
        notify('field-format', '的 number_format 货币符号不足以区分人民币和日元');
      } else if (!isBlank(mask) && (typeof mask !== 'string' || mask.trim() !== '#,##0.00')) {
        notify('field-format', '的 number_format 无法在络简中保留');
      }
    }
    if (type === 'date') {
      known.add('number_format').add('default_value_type').add('default_value');
      dateSettings(data, field, notify);
    }
    if (type === 'address') {
      known.add('address_level').add('detailed_address').add('preset_address');
      addressSettings(data, field, notify);
    }
    if (type === 'time') {
      known.add('number_format');
      const format = parseWpsTimeFormat(data.number_format);
      if (format) {
        if (format !== 'HH:mm:ss') field.timeFormat = format;
      } else if (!isBlank(data.number_format)) {
        notify('field-format', '的 number_format 无法在络简中保留');
      }
    }
    if (type === 'percent') {
      known.add('number_format');
      const format = data.number_format;
      const mask = typeof format === 'string' && /^0(?:\.(0{1,4}))?%(?:;@)?$/.exec(format.trim());
      if (mask) field.percentPrecision = mask[1]?.length ?? 0;
      else if (!isBlank(format)) notify('field-format', '的 number_format 无法在络简中保留');
    }
    if (type === 'url') {
      known.add('display_text');
      if (!isBlank(data.display_text)) {
        try { field.urlButtonText = normalizeSmartHyperlinkButtonText(data.display_text); }
        catch (error) { notify('field-metadata', `的 display_text 无法保留：${error.message}`); }
      }
    }
    if (type === 'attachment') {
      known.add('only_upload_by_camera');
      const cameraOnly = data.only_upload_by_camera;
      if (typeof cameraOnly === 'boolean') field.attachmentSettings = { display: 'thumbnail', cameraOnly };
      else if (cameraOnly !== undefined) notify('field-metadata', '的 only_upload_by_camera 须为布尔值');
    }
    if (choiceTypes.has(type)) {
      known.add('items').add('allow_add_item_while_inputting');
      readChoices(source, field, notify);
      if (typeof data.allow_add_item_while_inputting === 'boolean') {
        field.allowAddOptions = data.allow_add_item_while_inputting;
      } else if (!isBlank(data.allow_add_item_while_inputting)) {
        notify('field-metadata', '的录入时添加选项设置 allow_add_item_while_inputting 须为布尔值');
      }
    }
    if (type === 'contact') {
      for (const key of ['support_multi', 'multiple_contacts', 'default_value_type', 'default_value', 'default_value_array', 'notice_new_contact']) known.add(key);
      contactSettings(data, field, notify);
    }
    if (type === 'rating') {
      known.add('max').add('max_value');
      if (Object.hasOwn(data, 'max') || Object.hasOwn(data, 'max_value')) {
        try { field.ratingMaximum = ratingMaximum(data); }
        catch (error) { notify('field-metadata', `的 ${error.message}`); }
      }
    }
    if (type === 'createdAt' || type === 'updatedAt') {
      known.add('number_format');
      if (!isBlank(data.number_format)) {
        const timeFormat = parseWpsTimeFormat(data.number_format, true);
        const dateFormat = parseWpsDateFormat(data.number_format);
        if (timeFormat) field.timeFormat = timeFormat;
        else if (dateFormat && !dateFormat.showWeekday) field.dateFormat = dateFormat;
        else notify('field-format', '的 number_format 无法在络简中保留');
      }
    }
    if (type === 'updatedAt' || type === 'updatedBy') {
      known.add('watch_all').add('watched_field');
      watchedFieldSettings(data, field, fieldId, notify);
    }
    for (const key of Object.keys(data)) {
      if (!known.has(key)) notify('field-metadata', `包含未识别的 data 设置 ${key}`);
    }
  }
  return converted;
}

function choiceLabel(source, reference, keyMode) {
  const items = source.data?.items;
  if (typeof reference !== 'string' || !Array.isArray(items)) return reject('选项值或选项定义无效');
  const key = keyMode === 'name' ? 'value' : 'id';
  const matches = items.filter(item => isObject(item) && item[key] === reference);
  const label = matches[0]?.value;
  if (matches.length !== 1 || !isText(label, SMART_DOCUMENT_LIMITS.title) || !label.trim()
      || items.some(item => item !== matches[0] && item?.value === label)) return reject('选项无法唯一匹配');
  return label;
}

function urlValue(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.length !== 1) return reject('链接数量与络简单个链接字段不兼容');
  const link = Array.isArray(value) ? value[0] : value;
  if (!isObject(link) || typeof link.address !== 'string' || Object.keys(link).some(key => !['address', 'displayText', 'display'].includes(key))) {
    return reject('链接结构无法保留');
  }
  if (link.displayText !== undefined && link.display !== undefined && link.displayText !== link.display) {
    return reject('链接含有互相冲突的显示文字');
  }
  return { address: link.address, label: link.displayText ?? link.display ?? '' };
}

function contacts(source, value) {
  const list = Array.isArray(value) ? value : [value];
  if (list.length > SMART_DOCUMENT_LIMITS.options) return reject('联系人数量超出字段设置');
  const people = list.map(person => readWpsProfile(person));
  const multipleContacts = source.data?.multiple_contacts ?? source.data?.support_multi;
  return coerceSmartValue({ type: 'contact', multipleContacts }, people);
}

function attachmentReferences(value) {
  if (!Array.isArray(value) || value.length > SMART_ATTACHMENT_LIMIT) {
    return reject(`附件应为最多含 ${SMART_ATTACHMENT_LIMIT} 项的数组`);
  }
  return value.map((file, index) => {
    if (!isObject(file) || Object.keys(file).some(key => !sourceAttachmentKeys.has(key))
        || !isText(file.uploadId, SMART_DOCUMENT_LIMITS.title) || !file.uploadId.trim()
        || !['Cloud', 'Upload_Ks3'].includes(file.source)
        || !Number.isSafeInteger(file.size) || typeof file.type !== 'string'
        || file.imgSize !== undefined && !isText(file.imgSize, SMART_DOCUMENT_LIMITS.title)) {
      return reject(`第 ${index + 1} 个附件的文件信息无法保留`);
    }
    // The snapshot has no file bytes. Only known share links can be kept as external references.
    if (file.source !== 'Cloud' || typeof file.linkUrl !== 'string' || !wpsCloudShareUrl.test(file.linkUrl)) {
      return reject(`第 ${index + 1} 个附件需要另行迁移文件实体，或提供 WPS 云文档分享短链`);
    }
    return { url: file.linkUrl, name: file.fileName, size: file.size, mime: file.type };
  });
}

function readValue(source, type, value, keyMode) {
  if (value === null) return null;
  if (type === 'numbering') return readWpsAutoNumberOrdinal(value, source.data?.number_format);
  if (type === 'address') return readAddress(value);
  if (type === 'url') return coerceSmartValue({ type }, urlValue(value));
  if (type === 'attachment') return coerceSmartValue({ type }, attachmentReferences(value));
  if (type === 'contact') return contacts(source, value);
  if ((type === 'idCard' || type === 'phone') && typeof value === 'string' && value.includes('*')) {
    return reject('原始号码已脱敏，请提供含完整号码的导出');
  }
  if (type === 'rating') {
    if (!Number.isInteger(value)) return reject('等级应为整数');
    return coerceSmartValue({ type, ratingMaximum: ratingMaximum(source.data) }, value);
  }
  if (type === 'time') return value === '' ? null : coerceSmartValue({ type }, timeOnly(value));
  if (type === 'date') return value === '' ? null : parseWpsDateValue(value);
  if (type === 'select') return choiceLabel(source, value, keyMode);
  if (type === 'multiSelect') {
    if (!Array.isArray(value) || value.length > SMART_DOCUMENT_LIMITS.choiceOptions) return reject('多选值应为选项数组');
    const result = value.map(item => choiceLabel(source, item, keyMode));
    if (new Set(result).size !== result.length) return reject('多选值含重复选项');
    return result.length ? result : null;
  }
  if (type === 'number' || type === 'currency' || type === 'percent' || type === 'progress') {
    if (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value)) return reject('应为可精确保存的有限数字');
    if (type === 'progress' && !Number.isInteger(value)) return reject('进度应为 0–100 的整数');
  } else if (type === 'checkbox') {
    if (typeof value !== 'boolean') return reject('复选框应为布尔值');
  } else {
    checkText(value, SMART_DOCUMENT_LIMITS.text, '应为可完整保存的文本');
  }
  return coerceSmartValue({ type }, value);
}

function parseRecordFields(source) {
  const fields = JSON.parse(source);
  // JSON.parse keeps the last duplicate object member. Check the original tokens before projecting it.
  const scopes = [];
  for (const [token, string, colon] of source.matchAll(/("(?:[^"\\]|\\.)*")\s*(:)?|[{}\[\]]/gs)) {
    if (token === '{') scopes.push(new Set());
    else if (token === '[') scopes.push(null);
    else if (token === '}' || token === ']') scopes.pop();
    else if (colon) {
      const keys = scopes.at(-1);
      const key = JSON.parse(string);
      if (keys.has(key)) throw new Error('JSON 对象含重复键');
      keys.add(key);
    }
  }
  return fields;
}

function verifyMetadataCell(record, field, type, value) {
  if (isBlank(value)) return;
  const metadata = record[metadataKeys.get(type)];
  if (isBlank(metadata)) return reject('缺少对应的记录元数据');
  if (typeof value !== 'string') return reject('原始元信息不是可完整保留的文本');
  if (value === metadata || (field && value === formatSmartValue(field, metadata))) return;

  // WPS can return a full original timestamp independently of the field's display mask.
  if (/^\d{4}\/\d{1,2}\/\d{1,2} \d{1,2}:\d{2}:\d{2}$/.test(value)) {
    const originalTime = parseWpsDateValue(value);
    const instant = new Date(metadata);
    if (Number.isFinite(instant.getTime()) && originalTime === smartDateTimeInShanghai(instant)) return;
  }
  return reject('单元格与记录元数据不一致');
}

export function readWpsRecordActors(record, issue) {
  const actors = {};
  for (const [key, source] of actorKeys) {
    if (isBlank(record[source])) continue;
    try { actors[key] = normalizeSmartPerson({ id: record[source] }); }
    catch { issue({ code: 'record-actor', recordId: record.id, message: `记录 ${source} 须为有效人员标识` }); }
  }
  return actors;
}

function readActorCell(value) {
  if (typeof value === 'string' && isText(value, SMART_DOCUMENT_LIMITS.title) && value.trim()) return value;
  return normalizeSmartPerson(readWpsProfile(value));
}

function mergeActor(current, incoming) {
  if (current === undefined || current === incoming) return incoming;
  if (typeof current === 'string' && typeof incoming === 'string') return reject('人员资料不一致');
  if (typeof current === 'string' || typeof incoming === 'string') {
    const [name, person] = typeof current === 'string' ? [current, incoming] : [incoming, current];
    if (name === person.id || name === person.name) return person;
    if (person.name !== undefined) return reject('人员资料不一致');
    return { ...person, name };
  }
  if (current.id !== incoming.id) return reject('人员标识不一致');
  for (const key of ['name', 'avatarUrl']) {
    if (current[key] !== undefined && incoming[key] !== undefined && current[key] !== incoming[key]) {
      return reject('人员资料不一致');
    }
  }
  return { ...current, ...incoming };
}

/** The WPS list-record endpoint can return the field map as a JSON string. */
export function convertWpsRecordValues(record, sourceFields, { fieldId, issue, fields: convertedFields = [], relations, formulas, actors = readWpsRecordActors(record, issue) }) {
  const result = [];
  let cells = record.fields;
  if (typeof cells === 'string') {
    try { cells = parseRecordFields(cells); }
    catch (error) {
      const message = error instanceof SyntaxError ? '记录 fields 不是有效的 JSON' : `记录 fields 无法完整解析（${error.message}）`;
      issue({ code: 'record-fields', recordId: record.id, message });
      return {};
    }
  }
  if (!isObject(cells)) {
    issue({ code: 'record-fields', recordId: record.id, message: '记录 fields 不是有效的 JSON 字段对象' });
    return {};
  }
  const mode = record.fieldKeyMode ?? 'id';
  if (mode !== 'id' && mode !== 'name') {
    issue({ code: 'record-fields', recordId: record.id, message: '记录字段标识模式无法识别' });
    return {};
  }
  const fields = new Map();
  for (const field of sourceFields) {
    const key = mode === 'name' ? field.name : String(field.id);
    fields.set(key, fields.has(key) ? null : field);
  }
  const definitions = new Map(convertedFields.map(field => [field.id, field]));
  for (const [key, value] of Object.entries(cells)) {
    const source = fields.get(key);
    if (!source) {
      report(issue, 'record-field', { id: key }, '与源字段无法唯一匹配', record.id);
      continue;
    }
    const relationType = relations && wpsRelationType(source.type, source.data);
    const type = types.get(source.type) ?? relationType ?? (formulas && source.type === 'Formula' ? 'formula' : undefined);
    if (!type) continue; // The field-level issue already identifies this omission.
    const id = fieldId(source.id);
    let converted;
    try {
      if (actorKeys.has(type)) {
        if (!isBlank(value)) {
          if (definitions.get(id)?.trackedFieldIds !== undefined) reject('指定字段范围缺少可恢复的字段级修改历史');
          actors[type] = mergeActor(actors[type], readActorCell(value));
        }
        continue;
      }
      if (metadataKeys.has(type)) {
        verifyMetadataCell(record, definitions.get(id), type, value);
        continue;
      }
      if (type === 'formula') {
        formulas.value(source, value, record.id);
        continue;
      }
      converted = relationType ? relations.value(source, value, record.id) : readValue(source, type, value, mode);
    }
    catch (error) {
      report(issue, 'record-value', source, `的值无法完整转换（${error.message}）`, record.id);
      continue;
    }
    result.push([id, converted]);
  }
  return Object.fromEntries(result);
}
