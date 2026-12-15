export const SMART_ADDRESS_DEFAULT_SETTINGS = Object.freeze({ level: 3, detailed: true, usePreset: false });
export const SMART_ADDRESS_DETAIL_MAX_LENGTH = 32767;
const maxLevel = 5;
const districtNameLimit = 256;
const invalidText = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u;

function requireProperties(value, keys, message) {
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
      || Object.keys(value).some(key => !keys.includes(key))) throw Error(message);
}

export function normalizeSmartAddress(value) {
  if (value == null || value === '') return null;
  requireProperties(value, ['districts', 'detail'], '地址须包含行政区路径和可选的详细地址');
  const { districts, detail } = value;
  if (!Array.isArray(districts) || !districts.length || districts.length > maxLevel) throw Error('地址须包含 1 至 5 级行政区');
  for (const district of districts) {
    if (typeof district !== 'string' || !district.trim() || district.length > districtNameLimit || invalidText.test(district)) {
      throw Error('地址的行政区名称无效');
    }
  }
  if (detail !== undefined && (typeof detail !== 'string' || detail.length > SMART_ADDRESS_DETAIL_MAX_LENGTH || invalidText.test(detail))) {
    throw Error('详细地址无效或超出长度限制');
  }
  return { districts: [...districts], ...(detail === undefined ? {} : { detail }) };
}

export function normalizeSmartAddressSettings(value = SMART_ADDRESS_DEFAULT_SETTINGS) {
  requireProperties(value, ['level', 'detailed', 'usePreset', 'preset'], '地址字段设置无效');
  const { level = SMART_ADDRESS_DEFAULT_SETTINGS.level, detailed = SMART_ADDRESS_DEFAULT_SETTINGS.detailed,
    usePreset = SMART_ADDRESS_DEFAULT_SETTINGS.usePreset, preset } = value;
  if (!Number.isInteger(level) || level < 1 || level > maxLevel) throw Error('地址层级须为 1 至 5 级');
  if (typeof detailed !== 'boolean' || typeof usePreset !== 'boolean') throw Error('填写详细地址和预设指定地区须为布尔值');
  const settings = { level, detailed, usePreset };
  if (preset !== undefined) {
    const address = normalizeSmartAddress(preset);
    if (!address || usePreset && address.districts.length > level) throw Error('预设地区须在当前地址层级内');
    settings.preset = address;
  }
  if (usePreset && !settings.preset) throw Error('请先选择预设地区');
  return settings;
}

export function assertSmartAddressSettings(value, settings = SMART_ADDRESS_DEFAULT_SETTINGS) {
  if (!value) return;
  if (value.districts.length !== settings.level) throw Error(`请选择完整的 ${settings.level} 级地址`);
  if (settings.usePreset && settings.preset?.districts.some((district, index) => district !== value.districts[index])) {
    throw Error('地址须符合预设地区');
  }
  if (settings.detailed && !value.detail?.trim()) throw Error('请填写详细地址');
}

export function smartAddressPresetDefault(settings) {
  if (!settings?.usePreset || settings.detailed || settings.preset?.districts.length !== settings.level) return null;
  return { districts: [...settings.preset.districts] };
}

export function smartAddressText(value) {
  if (!Array.isArray(value?.districts) || !value.districts.length) return '';
  const districts = value.districts.join('');
  return value.detail ? `${districts} ${value.detail}` : districts;
}

export function sameSmartAddressValue(left, right) {
  return left === right || Array.isArray(left?.districts) && Array.isArray(right?.districts)
    && left.detail === right.detail && left.districts.length === right.districts.length
    && left.districts.every((name, index) => name === right.districts[index]);
}

export function validateSmartAddressWrites(before, after) {
  for (const table of after.tables) {
    const fields = table.fields.filter(field => field.type === 'address');
    if (!fields.length) continue;
    const priorTable = before?.tables.find(item => item.id === table.id);
    const priorRecords = new Map((priorTable?.records ?? []).map(record => [record.id, record.values]));
    for (const record of table.records) for (const field of fields) {
      const value = record.values[field.id];
      if (sameSmartAddressValue(value, priorRecords.get(record.id)?.[field.id])) continue;
      try { assertSmartAddressSettings(value, field.addressSettings); }
      catch (error) { throw Error(`${field.title}：${error.message}`); }
    }
  }
}

export const SMART_ADDRESS_SCHEMA = { type: 'object', additionalProperties: false, required: ['districts'], properties: {
  districts: { type: 'array', minItems: 1, maxItems: maxLevel, items: { type: 'string', minLength: 1, maxLength: districtNameLimit } },
  detail: { type: 'string', maxLength: SMART_ADDRESS_DETAIL_MAX_LENGTH },
} };

export const SMART_ADDRESS_SETTINGS_SCHEMA = { type: 'object', additionalProperties: false, required: ['level', 'detailed', 'usePreset'], properties: {
  level: { type: 'integer', minimum: 1, maximum: maxLevel }, detailed: { type: 'boolean' }, usePreset: { type: 'boolean' }, preset: SMART_ADDRESS_SCHEMA,
} };
