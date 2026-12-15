const ID = /^[a-z][a-z0-9_.-]{0,63}$/;
const ASSET = /^a_[a-f0-9]{32}$/;
const MAX_BYTES = 256 * 1024;
const MAX_CONTRACT_BYTES = 16 * 1024;
const plain = value => value && Object.getPrototypeOf(value) === Object.prototype;
const reserved = new Set(['__proto__','prototype','constructor']);
const utf8 = new TextEncoder();

export const EXTENSION_RESOURCE_SCHEMA = {
  type:'object', additionalProperties:false,
  required:['pluginId','resourceType','dataVersion','data','assetIds'],
  properties:{
    pluginId:{type:'string',pattern:ID.source,maxLength:64},
    resourceType:{type:'string',pattern:ID.source,maxLength:64},
    dataVersion:{type:'integer',minimum:1,maximum:65535},
    data:{},
    assetIds:{type:'array',maxItems:250,uniqueItems:true,items:{type:'string',pattern:ASSET.source}},
  },
};

function fail() { throw new Error('扩展资料的种类、数据版本、内容或附件声明无效'); }

function copyContentData(data) {
  let entries = 0;
  function copy(item, depth) {
    if (depth > 32 || ++entries > 20000) fail();
    if (item === null || typeof item === 'string'||typeof item === 'boolean'||Number.isFinite(item)) return item;
    if (Array.isArray(item)) return item.map(child => copy(child,depth+1));
    if (!plain(item)) fail();
    return Object.fromEntries(Object.keys(item).sort().map(key => {
      if (reserved.has(key) || key.length > 256) fail();
      return [key,copy(item[key],depth+1)];
    }));
  }
  const content = copy(data,0);
  if (utf8.encode(JSON.stringify(content)).byteLength > MAX_BYTES) fail();
  return content;
}

export function normalizeExtensionResource(value) {
  if (!plain(value) || Object.keys(value).some(key => !Object.hasOwn(EXTENSION_RESOURCE_SCHEMA.properties,key))) fail();
  const {pluginId,resourceType,dataVersion,data,assetIds} = value;
  if (typeof pluginId !== 'string' || !ID.test(pluginId) || typeof resourceType !== 'string' || !ID.test(resourceType) ||
      !Number.isInteger(dataVersion) || dataVersion < 1 || dataVersion > 65535 ||
      !Array.isArray(assetIds) || assetIds.length > 250 || new Set(assetIds).size !== assetIds.length ||
      assetIds.some(id => typeof id !== 'string' || !ASSET.test(id))) fail();
  return {pluginId,resourceType,dataVersion,data:copyContentData(data),assetIds:[...assetIds]};
}

const constraints = {
  object: ['properties','required','additionalProperties'],
  array: ['items','minItems','maxItems'],
  string: ['minLength','maxLength'],
  integer: ['minimum','maximum'],
  number: ['minimum','maximum'],
  boolean: [],
  null: [],
};

function contractError() { throw new Error('扩展资料的数据契约无效'); }
function checkRange(schema, min, max, accepts) {
  if ((Object.hasOwn(schema,min) && !accepts(schema[min])) ||
      (Object.hasOwn(schema,max) && !accepts(schema[max])) ||
      (Object.hasOwn(schema,min) && Object.hasOwn(schema,max) && schema[min] > schema[max])) contractError();
}

/** Only local, bounded structural validation is supported by signed content contracts. */
export function normalizeExtensionContentContract(contract) {
  if (!plain(contract) || Object.keys(contract).length !== 2 ||
      !Object.hasOwn(contract,'schema') || !Object.hasOwn(contract,'defaultData')) contractError();
  let nodes = 0;
  function verify(schema, depth) {
    if (depth > 8 || ++nodes > 128 || !plain(schema) || typeof schema.type !== 'string' ||
        !Object.hasOwn(constraints,schema.type)) contractError();
    const {type, description} = schema;
    if (Object.keys(schema).some(key => !['type','description',...constraints[type]].includes(key)) ||
        (description !== undefined && (typeof description !== 'string' || description.length > 512))) contractError();
    if (type === 'object') {
      const {properties = {}, required = [], additionalProperties = true} = schema;
      if (!plain(properties) || !Array.isArray(required) || typeof additionalProperties !== 'boolean' ||
          required.length > 64 || new Set(required).size !== required.length ||
          required.some(key => typeof key !== 'string' || !Object.hasOwn(properties,key))) contractError();
      const keys = Object.keys(properties);
      if (keys.length > 64 || keys.some(key => reserved.has(key) || key.length > 128)) contractError();
      for (const key of keys) verify(properties[key],depth+1);
    } else if (type === 'array') {
      verify(schema.items,depth+1);
      checkRange(schema,'minItems','maxItems',value=>Number.isInteger(value) && value >= 0 && value <= 20000);
    } else if (type === 'string') {
      checkRange(schema,'minLength','maxLength',value=>Number.isInteger(value) && value >= 0 && value <= MAX_BYTES);
    } else if (type === 'integer' || type === 'number') {
      checkRange(schema,'minimum','maximum',Number.isFinite);
    }
  }
  verify(contract.schema,0);
  const normalized = {schema:structuredClone(contract.schema),defaultData:copyContentData(contract.defaultData)};
  if (utf8.encode(JSON.stringify(normalized)).byteLength > MAX_CONTRACT_BYTES) contractError();
  assertExtensionContent(normalized.defaultData,normalized);
  return normalized;
}

/** Data without a signed contract remains valid under the legacy extension envelope. */
export function assertExtensionContent(data, contract) {
  if (!contract) return;
  const invalid = path => { throw new Error(`扩展资料内容与当前版本契约不符（${path}）`); };
  function check(value, schema, path) {
    const {type} = schema;
    switch (type) {
      case 'object': {
        if (!plain(value)) invalid(path);
        const {properties = {}, required = [], additionalProperties = true} = schema;
        if (required.some(key=>!Object.hasOwn(value,key))) invalid(path);
        for (const [key,item] of Object.entries(value)) {
          if (Object.hasOwn(properties,key)) check(item,properties[key],path+'/'+key);
          else if (!additionalProperties) invalid(path+'/'+key);
        }
        break;
      }
      case 'array':
        if (!Array.isArray(value) || value.length < (schema.minItems ?? 0) || value.length > (schema.maxItems ?? Infinity)) invalid(path);
        for (let i=0;i<value.length;i++) check(value[i],schema.items,path+'/'+i);
        break;
      case 'string': {
        if (typeof value !== 'string') invalid(path);
        const length = schema.minLength !== undefined || schema.maxLength !== undefined ? Array.from(value).length : 0;
        if (length < (schema.minLength ?? 0) || length > (schema.maxLength ?? Infinity)) invalid(path);
        break;
      }
      case 'integer':
      case 'number':
        if (!Number.isFinite(value) || (type === 'integer' && !Number.isInteger(value)) ||
            value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity)) invalid(path);
        break;
      case 'boolean':
        if (typeof value !== 'boolean') invalid(path);
        break;
      case 'null':
        if (value !== null) invalid(path);
        break;
      default: contractError();
    }
  }
  check(data,contract.schema,'data');
}

export function* extensionAssetIds(project) {
  for (const resource of project.resources ?? []) if (resource.type === 'extension') yield* resource.extension.assetIds;
}

export function rewriteExtensionAssetIds(project, ids) {
  for (const resource of project.resources ?? []) {
    if (resource.type === 'extension') resource.extension.assetIds = resource.extension.assetIds.map(id => ids.get(id) ?? id);
  }
}
