import { isSmartDocumentMediaUrl } from './smart-document-rich-text.js';
import { PROJECT_ASSET_FILE_BYTES, PROJECT_ASSET_MAX_FILE_BYTES, isProjectAssetSize, projectAssetFileLimit, projectAssetMime } from './project-asset-types.js';
import { smartDateParts } from './smart-document-temporal.js';
import { normalizeSmartWpsRelationSource, stableWpsCloudOriginalLink,
  SMART_WPS_RELATION_SOURCE_SCHEMA, WPS_CLOUD_ORIGINAL_LINK_PATTERN } from './smart-document-wps-source.js';

export const SMART_ATTACHMENT_LIMIT = 100;

const workbookUploadLimit = Object.freeze({ bytes:12_000_000, label:'12 MB' });
const imageUploadLimit = Object.freeze({ bytes:50_000_000, label:'50 MB' });
const pdfUploadLimit = Object.freeze({ bytes:100_000_000, label:'100 MB' });

export function smartAttachmentUploadLimit(name, mime) {
  if (mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    || mime === 'application/vnd.ms-excel' && /\.xls$/iu.test(name)) return workbookUploadLimit;
  if (mime === 'image/jpeg' || mime === 'image/png') return imageUploadLimit;
  if (mime === 'application/pdf') return pdfUploadLimit;
  return projectAssetFileLimit(mime);
}

export function newSmartAttachmentUploadId(crypto) {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}
export const SMART_ATTACHMENT_WATERMARK_PRESETS = Object.freeze({ inspection: '现场巡检', attendance: '考勤打卡', general: '通用模板' });
export const SMART_ATTACHMENT_WATERMARK_ROW_LIMIT = 101;
export const SMART_ATTACHMENT_WATERMARK_TITLE_LIMIT = 256;
export const SMART_ATTACHMENT_WATERMARK_VALUE_LIMIT = 1024;
const displayModes = ['thumbnail', 'list'];
const assetProperties = ['url', 'name', 'mime', 'size', 'sha256'];
const unsafeFilename = /[/\\\u0000-\u001f\u007f-\u009f]/u;
const unsafeWatermarkText = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u;
const projectImagePath = /^(?:local-asset:|\/api\/projects\/[A-Za-z_][A-Za-z0-9_-]{0,63}\/assets\/)a_[a-f0-9]{32}$/;
const fieldIdPattern = /^(?!(?:__proto__|prototype|constructor)$)[A-Za-z0-9_-]{1,64}$/;
const backgroundPattern = /^#[0-9a-fA-F]{6}$/;
const watermarkFontSizes = ['small', 'medium', 'large'];
const watermarkStyleKeys = ['title', 'background', 'opacity', 'fontSize', 'logo'];

function allowedObject(value, keys) {
  return value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).every(key => keys.includes(key) && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'));
}

export function isSmartAttachment(value) {
  return !!value && typeof value === 'object' && typeof value.url === 'string' && typeof value.name === 'string';
}

export function isSmartAttachmentList(value) {
  return Array.isArray(value) && value.length > 0 && value.every(isSmartAttachment);
}

export function readSmartAttachmentInput(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { throw Error('附件列表无法读取'); }
}

export function canWatermarkSmartAttachment(file) {
  return isSmartAttachment(file) && projectImagePath.test(file.url) && projectAssetMime(file.name, file.mime).startsWith('image/');
}

export function normalizeSmartWpsAttachmentReference(url, wpsSource) {
  if (typeof url !== 'string' || stableWpsCloudOriginalLink(url) !== url) throw Error('WPS 云附件地址必须是原件链接');
  return { url, wpsSource: normalizeSmartWpsRelationSource(wpsSource) };
}

function normalizeAttachmentFile(item) {
  const { url, name, mime, size, sha256 } = item;
  if (!isSmartDocumentMediaUrl(url)) throw Error('附件地址无效');
  if (typeof name !== 'string' || !name.trim() || name.length > 255 || unsafeFilename.test(name) || ['.', '..'].includes(name)) throw Error('附件文件名无效');
  if (mime !== undefined && (typeof mime !== 'string' || !/^(?:application|audio|image|model|text|video)\/[a-z0-9.+-]{1,110}$/u.test(mime)
    || ['text/html', 'image/svg+xml', 'application/javascript', 'text/javascript'].includes(mime))) throw Error('附件文件类型无效');
  if (size !== undefined && !isProjectAssetSize(projectAssetMime(name, mime), size)) throw Error('附件文件大小无效');
  if (sha256 !== undefined && (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(sha256))) throw Error('附件内容摘要无效');
  return { url, name, ...(mime === undefined ? {} : { mime }), ...(size === undefined ? {} : { size }),
    ...(sha256 === undefined ? {} : {sha256}) };
}

export function normalizeSmartAttachmentWatermarkLogo(logo) {
  if (!allowedObject(logo, assetProperties) || !canWatermarkSmartAttachment(logo)) throw Error('图片水印标志须为工程中的图片附件');
  return normalizeAttachmentFile(logo);
}

function validWatermarkText(value, max, required = false) {
  return typeof value === 'string' && value.length <= max && !unsafeWatermarkText.test(value) && (!required || Boolean(value.trim()));
}

function normalizeWatermarkStyle(input) {
  const { title, background, opacity, fontSize, logo } = input;
  if (!validWatermarkText(title, SMART_ATTACHMENT_WATERMARK_TITLE_LIMIT) || typeof background !== 'string' || !backgroundPattern.test(background)
    || !Number.isInteger(opacity) || opacity < 0 || opacity > 100) throw Error('图片水印标题、背景颜色或透明度无效');
  if (fontSize !== undefined && !watermarkFontSizes.includes(fontSize)) throw Error('图片水印字体尺寸无效');
  return { title, background, opacity, ...(fontSize === undefined ? {} : { fontSize }),
    ...(logo === undefined ? {} : { logo: normalizeSmartAttachmentWatermarkLogo(logo) }) };
}

export function normalizeSmartAttachmentWatermark(input) {
  if (!allowedObject(input, [...watermarkStyleKeys, 'preset', 'fields']) || typeof input.preset !== 'string'
    || !Object.hasOwn(SMART_ATTACHMENT_WATERMARK_PRESETS, input.preset) || !Array.isArray(input.fields)
    || input.fields.length > SMART_ATTACHMENT_WATERMARK_ROW_LIMIT) throw Error('图片水印模版或引用设置无效');
  const seen = new Set();
  const fields = Array.from(input.fields, field => {
    if (!allowedObject(field, ['type', 'fieldId'])) throw Error('图片水印引用字段无效');
    const { type, fieldId } = field;
    const valid = type === 'field' ? typeof fieldId === 'string' && fieldIdPattern.test(fieldId)
      : (type === 'time' || type === 'uploader') && !Object.hasOwn(field, 'fieldId');
    if (!valid) throw Error('图片水印引用字段无效');
    const key = type === 'field' ? `field:${fieldId}` : type;
    if (seen.has(key)) throw Error('图片水印引用字段不能重复');
    seen.add(key);
    return type === 'field' ? { type, fieldId } : { type };
  });
  const style = normalizeWatermarkStyle(input);
  if (!style.title.trim() && !fields.length && !style.logo) throw Error('请为图片水印设置标题、字段或标志');
  return { preset: input.preset, ...style, fields };
}

export function smartAttachmentWatermarkTimeRow(preset, label, value) {
  return preset === 'attendance' ? { kind: 'attendanceTime', label, value } : { label, value: value.replace('T', ' ') };
}

export function normalizeSmartAttachmentWatermarkReceipt(input) {
  if (!allowedObject(input, [...watermarkStyleKeys, 'rows']) || !Array.isArray(input.rows)
    || input.rows.length > SMART_ATTACHMENT_WATERMARK_ROW_LIMIT) throw Error('图片水印快照无效');
  const rows = Array.from(input.rows, row => {
    if (!allowedObject(row, ['label', 'value', 'kind']) || !validWatermarkText(row.label, SMART_ATTACHMENT_WATERMARK_TITLE_LIMIT, true)
      || !validWatermarkText(row.value, SMART_ATTACHMENT_WATERMARK_VALUE_LIMIT)) throw Error('图片水印快照内容无效');
    if (row.kind !== undefined) {
      const parts = row.kind === 'attendanceTime' && smartDateParts(row.value);
      if (!parts?.time) throw Error('图片水印考勤时间无效');
      return { kind: row.kind, label: row.label, value: `${parts.day}T${parts.time}` };
    }
    return { label: row.label, value: row.value };
  });
  const style = normalizeWatermarkStyle(input);
  if (!style.title.trim() && !rows.length && !style.logo) throw Error('图片水印快照缺少内容');
  return { ...style, rows };
}

export function normalizeSmartAttachmentSettings(settings) {
  if (!allowedObject(settings, ['display', 'cameraOnly', 'watermark']) || !displayModes.includes(settings.display) || typeof settings.cameraOnly !== 'boolean') {
    throw Error('附件字段的显示样式或移动端拍照设置无效');
  }
  const { display, cameraOnly, watermark } = settings;
  return { display, cameraOnly, ...(watermark === undefined ? {} : { watermark: normalizeSmartAttachmentWatermark(watermark) }) };
}

export function normalizeSmartAttachments(value) {
  if (value == null) return null;
  if (!Array.isArray(value) || value.length > SMART_ATTACHMENT_LIMIT) throw Error(`每个单元格最多添加 ${SMART_ATTACHMENT_LIMIT} 个附件`);
  if (!value.length) return null;
  const seen = new Set();
  return value.map(item => {
    if (!allowedObject(item, [...assetProperties, 'watermark', 'wpsSource'])) throw Error('附件字段包含无效的文件信息');
    const file = normalizeAttachmentFile(item);
    if (seen.has(file.url)) throw Error('此单元格已有同一个附件');
    seen.add(file.url);
    if (item.wpsSource !== undefined) file.wpsSource = normalizeSmartWpsAttachmentReference(file.url, item.wpsSource).wpsSource;
    if (item.watermark !== undefined) {
      if (!canWatermarkSmartAttachment(file)) throw Error('仅工程中的图片附件可以保存图片水印');
      file.watermark = normalizeSmartAttachmentWatermarkReceipt(item.watermark);
    }
    return file;
  });
}

const assetSchemaProperties = {
  url: { type: 'string', minLength: 1, maxLength: 4096 }, name: { type: 'string', minLength: 1, maxLength: 255 },
  mime: { type: 'string', maxLength: 125 }, size: { type: 'integer', minimum: 1, maximum: PROJECT_ASSET_FILE_BYTES },
  sha256: {type:'string',pattern:'^[a-f0-9]{64}$'},
};
const watermarkStyle = {
  title: { type: 'string', maxLength: SMART_ATTACHMENT_WATERMARK_TITLE_LIMIT },
  background: { type: 'string', pattern: backgroundPattern.source },
  opacity: { type: 'integer', minimum: 0, maximum: 100 },
  fontSize: { enum: watermarkFontSizes },
  logo: { type: 'object', additionalProperties: false, required: ['url', 'name'], properties: {
    ...assetSchemaProperties, url: { type: 'string', pattern: projectImagePath.source },
  } },
};
const watermarkSettingsSchema = {
  type: 'object', additionalProperties: false, required: ['preset', 'title', 'fields', 'background', 'opacity'],
  properties: { ...watermarkStyle, preset: { enum: Object.keys(SMART_ATTACHMENT_WATERMARK_PRESETS) },
    fields: { type: 'array', maxItems: SMART_ATTACHMENT_WATERMARK_ROW_LIMIT, uniqueItems: true, items: { oneOf: [
      { type: 'object', additionalProperties: false, required: ['type'], properties: { type: { enum: ['time', 'uploader'] } } },
      { type: 'object', additionalProperties: false, required: ['type', 'fieldId'], properties: { type: { const: 'field' }, fieldId: { type: 'string', pattern: fieldIdPattern.source } } },
    ] } },
  },
};
const watermarkReceiptSchema = {
  type: 'object', additionalProperties: false, required: ['title', 'rows', 'background', 'opacity'],
  properties: { ...watermarkStyle, rows: { type: 'array', maxItems: SMART_ATTACHMENT_WATERMARK_ROW_LIMIT, items: {
    type: 'object', additionalProperties: false, required: ['label', 'value'], properties: {
      label: { type: 'string', minLength: 1, maxLength: SMART_ATTACHMENT_WATERMARK_TITLE_LIMIT },
      value: { type: 'string', maxLength: SMART_ATTACHMENT_WATERMARK_VALUE_LIMIT },
      kind: { const: 'attendanceTime' },
    },
  } } },
};

export const SMART_ATTACHMENT_SETTINGS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['display', 'cameraOnly'],
  properties: { display: { enum: displayModes }, cameraOnly: { type: 'boolean' }, watermark: watermarkSettingsSchema },
};

export const SMART_ATTACHMENT_LIST_SCHEMA = {
  type: 'array', maxItems: SMART_ATTACHMENT_LIMIT, items: {
    type: 'object', additionalProperties: false, required: ['url', 'name'],
    properties: { ...assetSchemaProperties,
      size: { ...assetSchemaProperties.size, maximum: PROJECT_ASSET_MAX_FILE_BYTES, description: 'MP4、MOV、MP3、FLAC 最高为 6 GB，其他附件沿用各格式的文件上限。' },
      watermark: watermarkReceiptSchema, wpsSource: SMART_WPS_RELATION_SOURCE_SCHEMA },
    if: { required: ['wpsSource'] }, then: { properties: { url: { pattern: WPS_CLOUD_ORIGINAL_LINK_PATTERN } } },
  },
};
