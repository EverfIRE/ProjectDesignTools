import { sha256Bytes } from './portable-archive.js';
import { isSmartAttachmentList } from './smart-document-attachment.js';
import { invoiceAttachmentSignature, smartInvoiceOutputType } from './smart-document-invoice.js';
import { smartOcrOutputType } from './smart-document-ocr.js';
import { isSmartRichText, plainSmartRichText } from './smart-document-rich-text.js';
import { isSmartDocumentDate } from './smart-document-temporal.js';
import { supportsChoiceReference } from './smart-document-choice-reference.js';

export const SMART_EXTRACTION_OUTPUT_TYPES = Object.freeze({ text:'文本', number:'数字', date:'日期', select:'单选项',
  multiSelect:'多选项', currency:'货币', phone:'电话', email:'邮箱' });
export const SMART_EXTRACTION_MAX_OUTPUTS = 98;
const maxTitle = 256;
const maxInstructions = 2048;
const maxFactText = 4096;
export const SMART_EXTRACTION_CORRECTION_TEXT_LIMIT = maxFactText;
const maxChoices = 1000;
const maxRules = 100;

// The identifiers validate archived outputs. Their saved settings supply all display data.
const archivedSystemOutputs = {
  contractManagement: new Set(['contractName', 'contractNumber', 'contractCategory', 'firstParty', 'secondParty',
    'signingDate', 'startDate', 'endDate', 'contractAmount']),
  resumeAssistant: new Set(['name', 'age', 'sex', 'phone', 'email', 'highestEducation', 'graduationSchool']),
};

const identifiers = /^(?!(?:__proto__|constructor|prototype)$)[A-Za-z0-9_-]{1,64}$/u;
const signatures = /^[a-f0-9]{64}$/u;
const invalidText = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u;
const rgb = /^#[0-9a-f]{6}$/iu;
const nativePhone = /^1[3-9][0-9]{9}$/u;
const nativeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const encoder = new TextEncoder();
const kinds = Object.keys(archivedSystemOutputs);
const types = Object.keys(SMART_EXTRACTION_OUTPUT_TYPES);
const statuses = ['recognized','partial','failed'];

const validId = value => typeof value === 'string' && identifiers.test(value);
const validText = (value, max, required = false) => typeof value === 'string' && value.length <= max
  && !invalidText.test(value) && (!required || Boolean(value.trim()));

function checkObject(value, keys) {
  return value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).every(key => keys.includes(key) && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'));
}

export function normalizeSmartExtractionChoiceReference(input, path = '引用选项') {
  if (!checkObject(input, ['tableId','fieldId','mode','rules']) || !validId(input.tableId) || !validId(input.fieldId)) {
    throw Error(`${path}：请选择有效的数据表与选项字段`);
  }
  const { tableId, fieldId, mode = 'all', rules = [] } = input;
  if (!['all','any'].includes(mode) || !Array.isArray(rules) || rules.length > maxRules) throw Error(`${path}：引用条件无效`);
  const normalized = Array.from(rules, rule => {
    if (!checkObject(rule, ['sourceFieldId','currentFieldId']) || !validId(rule.sourceFieldId) || !validId(rule.currentFieldId)) {
      throw Error(`${path}：引用条件中的字段无效`);
    }
    return { sourceFieldId:rule.sourceFieldId, currentFieldId:rule.currentFieldId };
  });
  if (new Set(normalized.map(rule => JSON.stringify(rule))).size !== normalized.length) throw Error(`${path}：引用条件不能重复`);
  return { tableId, fieldId, mode, rules:normalized };
}

function normalizeOutput(kind, output, path) {
  if (!checkObject(output, ['id','systemId','title','type','instructions','choiceReference','options','optionColors'])) throw Error(`${path}：扩展字段无效`);
  const { id, systemId, title, type, instructions = '', choiceReference, options, optionColors } = output;
  if (!validId(id) || !types.includes(type) || !validText(title, maxTitle, true) || !validText(instructions, maxInstructions)) {
    throw Error(`${path}：扩展字段名称、类型或要求无效`);
  }
  if (systemId !== undefined && (id !== systemId || !archivedSystemOutputs[kind].has(systemId))) {
    throw Error(`${path}：系统扩展字段无效`);
  }
  const normalized = { id, ...(systemId !== undefined ? { systemId } : {}), title, type, instructions };
  if (!supportsChoiceReference(type)) {
    if (options !== undefined || optionColors !== undefined || choiceReference != null) throw Error(`${path}：选项仅适用于单选项或多选项`);
    return normalized;
  }
  if (choiceReference != null) normalized.choiceReference = normalizeSmartExtractionChoiceReference(choiceReference, `${path}.choiceReference`);
  const values = options ?? [];
  if (!Array.isArray(values) || values.length > maxChoices || Array.from(values).some(label => !validText(label, maxTitle, true))
    || new Set(values).size !== values.length) throw Error(`${path}：选项无效或重复`);
  if (!normalized.choiceReference || options !== undefined) normalized.options = [...values];
  if (optionColors !== undefined) {
    if (!Array.isArray(optionColors) || optionColors.length > values.length) throw Error(`${path}：选项颜色无效`);
    normalized.optionColors = Array.from(optionColors, item => {
      if (!checkObject(item, ['value','color']) || !values.includes(item.value) || typeof item.color !== 'string' || !rgb.test(item.color)) {
        throw Error(`${path}：选项颜色无效`);
      }
      return { value:item.value, color:item.color };
    });
    if (new Set(normalized.optionColors.map(item => item.value)).size !== normalized.optionColors.length) throw Error(`${path}：选项颜色不能重复`);
  }
  return normalized;
}

// Old result signatures include this opaque identifier.
const archivedModelReference = /^[a-f0-9]{64}$/;

function normalizeExtractionModel(model, path) {
  if (model === 'default') return model;
  if (checkObject(model, ['connectionId']) && validId(model.connectionId)) return { connectionId:model.connectionId };
  if (checkObject(model, ['accountId']) && typeof model.accountId === 'string' && archivedModelReference.test(model.accountId)) {
    return { accountId:model.accountId };
  }
  throw Error(`${path}：模型配置无效`);
}

export function normalizeSmartExtractionSettings(input, path = '文档提取设置') {
  if (!checkObject(input, ['kind','sourceFieldId','model','autoUpdate','outputs'])) throw Error(`${path}：提取配置无效`);
  const { kind, sourceFieldId, model = 'default', autoUpdate = false, outputs = [] } = input;
  if (!kinds.includes(kind) || !validId(sourceFieldId)) throw Error(`${path}：提取类型或来源字段无效`);
  const normalizedModel = normalizeExtractionModel(model, path);
  if (typeof autoUpdate !== 'boolean' || !Array.isArray(outputs) || outputs.length > SMART_EXTRACTION_MAX_OUTPUTS) {
    throw Error(`${path}：更新方式或扩展字段数量无效`);
  }
  const normalized = Array.from(outputs, (output, i) => normalizeOutput(kind, output, `${path}.outputs[${i}]`));
  if (new Set(normalized.map(output => output.id)).size !== normalized.length) throw Error(`${path}：扩展字段标识不能重复`);
  return { kind, sourceFieldId, model:normalizedModel, autoUpdate, outputs:normalized };
}

export function normalizeSmartExtractionOutputSettings(input, path='文档扩展字段设置') {
  if (!checkObject(input, ['extractionFieldId','outputId','outputType']) || !validId(input.extractionFieldId)
    || !validId(input.outputId) || !types.includes(input.outputType)) throw Error(`${path}：结果字段来源或类型无效`);
  const { extractionFieldId, outputId, outputType } = input;
  return { extractionFieldId, outputId, outputType };
}

function normalizeFact(output, value, path) {
  const { type, options, choiceReference } = output;
  if (value === null || value === '') return undefined;
  const fail = () => { throw Error(`${path}：提取结果与字段类型不符`); };
  switch (type) {
    case 'text':
      if (!validText(value, maxFactText)) fail();
      return value.trim() ? value : undefined;
    case 'number':
    case 'currency':
      if (!Number.isFinite(value)) fail();
      return value === 0 ? 0 : value;
    case 'date':
      if (typeof value !== 'string' || !isSmartDocumentDate(value)) fail();
      return value;
    case 'phone':
      if (typeof value !== 'string' || !nativePhone.test(value)) fail();
      return value;
    case 'email':
      if (!validText(value, maxTitle, true) || !nativeEmail.test(value)) fail();
      return value;
    case 'select':
      if (!validText(value, maxTitle, true) || !choiceReference && !options?.includes(value)) fail();
      return value;
    case 'multiSelect':
      if (!Array.isArray(value) || value.length > maxChoices || new Set(value).size !== value.length
        || Array.from(value).some(label => !validText(label,maxTitle,true) || !choiceReference && !options?.includes(label))) fail();
      return value.length ? [...value] : undefined;
    default: return fail();
  }
}

export function normalizeSmartExtractionFacts(outputs, input, path='文档提取结果') {
  if (input === null) return {};
  if (!checkObject(input, outputs.map(output => output.id))) throw Error(`${path}：提取结果含有无效字段`);
  const facts = {};
  for (const output of outputs) {
    if (!Object.hasOwn(input, output.id)) continue;
    const parsed = normalizeFact(output, input[output.id], `${path}.${output.id}`);
    if (parsed !== undefined) facts[output.id] = parsed;
  }
  return facts;
}

export function normalizeSmartExtractionSnapshot(input, settings, path='文档提取结果') {
  if (!checkObject(input, ['kind','sourceSignature','settingsSignature','status','facts']) || input.kind !== settings.kind
    || typeof input.sourceSignature !== 'string' || !signatures.test(input.sourceSignature)
    || typeof input.settingsSignature !== 'string' || !signatures.test(input.settingsSignature)) throw Error(`${path}：提取快照无效`);
  const { kind, sourceSignature, settingsSignature, status } = input;
  const facts = normalizeSmartExtractionFacts(settings.outputs, input.facts, path);
  const count = Object.keys(facts).length;
  if (!statuses.includes(status) || status === 'recognized' && count !== settings.outputs.length || status === 'failed' && count
    || status === 'partial' && (!count || count >= settings.outputs.length)) throw Error(`${path}：提取状态与事实数量不符`);
  return { kind, sourceSignature, settingsSignature, status, facts };
}

export function smartExtractionOutputType(field) {
  return field?.type === 'documentExtractionResult'
    ? field.documentExtractionOutputSettings?.outputType ?? 'text' : field?.type;
}

export function smartExtractionOutputValue(snapshot, outputId) {
  const facts = snapshot?.facts;
  return facts && Object.hasOwn(facts, outputId) ? facts[outputId] : null;
}

export function supportsSmartExtractionCorrection(field, extractionField) {
  const output = field?.documentExtractionOutputSettings;
  return field?.type === 'documentExtractionResult' && output?.outputType === 'text'
    && extractionField?.type === 'documentExtraction' && extractionField.id === output.extractionFieldId
    && extractionField.documentExtractionSettings?.kind === 'contractManagement';
}

export function normalizeSmartExtractionCorrection(input, path = '合同提取结果修正') {
  if (input === null) return null;
  if (!checkObject(input, ['manualValue']) || !Object.hasOwn(input, 'manualValue')
    || input.manualValue !== null && !validText(input.manualValue, SMART_EXTRACTION_CORRECTION_TEXT_LIMIT)) {
    throw Error(`${path}：提取结果修正无效，须为文本或空值`);
  }
  return { manualValue: input.manualValue };
}

export function isSmartExtractionSource(field) {
  const type = field?.type === 'ocrResult' ? smartOcrOutputType(field)
    : field?.type === 'invoiceResult' ? smartInvoiceOutputType(field)
      : field?.type === 'documentExtractionResult' ? smartExtractionOutputType(field) : field?.type;
  return ['text','longText','richText','attachment'].includes(type);
}

const hash = value => sha256Bytes(encoder.encode(JSON.stringify(value)));

export function smartExtractionSourceSignature(value) {
  if (isSmartAttachmentList(value)) return invoiceAttachmentSignature(value);
  const text = isSmartRichText(value) ? plainSmartRichText(value) : value;
  return typeof text === 'string' && text.trim() ? hash(['text',text]) : null;
}

export function smartExtractionSettingsSignature(settings) {
  const { kind, sourceFieldId, model, outputs } = normalizeSmartExtractionSettings(settings);
  return hash([kind, sourceFieldId, model, outputs]);
}

export function formatSmartExtractionSnapshot(snapshot) {
  if (!snapshot) return '';
  return { recognized:'已提取', partial:'部分提取', failed:'提取失败' }[snapshot.status] ?? '';
}

const idSchema = { type:'string', pattern:identifiers.source };
const signatureSchema = { type:'string', pattern:signatures.source };
const titleSchema = { type:'string', minLength:1, maxLength:maxTitle };
const typeSchema = { enum:types };
const kindSchema = { enum:kinds };
const optionsSchema = { type:'array', maxItems:maxChoices, uniqueItems:true, items:titleSchema };
const modelSchema = { anyOf:[
  { const:'default' },
  { type:'object', required:['connectionId'], additionalProperties:false, properties:{ connectionId:idSchema } },
  { type:'object', required:['accountId'], additionalProperties:false,
    properties:{ accountId:{ type:'string', pattern:archivedModelReference.source, description:'Archived result fingerprint component' } } },
], default:'default' };
const referenceSchema = { type:'object', additionalProperties:false, required:['tableId','fieldId'], properties:{
  tableId:idSchema, fieldId:idSchema, mode:{ enum:['all','any'], default:'all' }, rules:{ type:'array', uniqueItems:true, maxItems:maxRules,
    items:{ type:'object', additionalProperties:false, required:['sourceFieldId','currentFieldId'], properties:{ sourceFieldId:idSchema,currentFieldId:idSchema } } },
} };

export const SMART_EXTRACTION_SETTINGS_SCHEMA = {
  type:'object', additionalProperties:false, required:['kind','sourceFieldId'], properties:{
    kind:kindSchema, sourceFieldId:idSchema, model:modelSchema, autoUpdate:{ type:'boolean', default:false },
    outputs:{ type:'array', maxItems:SMART_EXTRACTION_MAX_OUTPUTS, default:[], items:{
      type:'object', additionalProperties:false, required:['id','title','type'], properties:{ id:idSchema, systemId:idSchema,
        title:titleSchema, type:typeSchema, instructions:{ type:'string', maxLength:maxInstructions },
        choiceReference:referenceSchema, options:optionsSchema, optionColors:{ type:'array', maxItems:maxChoices,
          items:{ type:'object', additionalProperties:false, required:['value','color'],
            properties:{ value:titleSchema, color:{ type:'string', pattern:'^#[0-9a-fA-F]{6}$' } } } },
      },
    } },
  },
};

export const SMART_EXTRACTION_OUTPUT_SETTINGS_SCHEMA = { type:'object', additionalProperties:false,
  required:['extractionFieldId','outputId','outputType'], properties:{ extractionFieldId:idSchema, outputId:idSchema, outputType:typeSchema } };

export const SMART_EXTRACTION_CORRECTION_SCHEMA = { type:'object', additionalProperties:false, required:['manualValue'],
  description:'Manual correction for a contract extraction text result; null inside the wrapper clears the displayed result',
  properties:{ manualValue:{ type:['string','null'], maxLength:SMART_EXTRACTION_CORRECTION_TEXT_LIMIT } } };

export const SMART_EXTRACTION_SNAPSHOT_SCHEMA = { type:'object', additionalProperties:false,
  required:['kind','sourceSignature','settingsSignature','status','facts'], properties:{ kind:kindSchema,
    sourceSignature:signatureSchema, settingsSignature:signatureSchema, status:{ enum:statuses }, facts:{ type:'object',
      maxProperties:SMART_EXTRACTION_MAX_OUTPUTS, propertyNames:idSchema, additionalProperties:{ anyOf:[
        { type:'string', minLength:1, maxLength:maxFactText }, { type:'number' }, optionsSchema,
      ] },
    },
  },
};
