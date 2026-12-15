export const SMART_DEPARTMENT_LIMIT = 100;
const controls = /[\u0000-\u001f\u007f-\u009f]/u;
const fieldId = /^[A-Za-z0-9_-]{1,64}$/;
const validText = (value, max) => typeof value === 'string' && value.length <= max && !!value.trim() && !controls.test(value);
const only = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value))
  && Reflect.ownKeys(value).every(key => keys.includes(key) && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'));

export const isSmartDepartmentContactSource = field => field?.type === 'contact' && field.multipleContacts === false;
export const smartDepartmentLabel = (department, fullPath = false) => fullPath && department.path ? department.path : department.name;

export function normalizeSmartDepartmentSettings(input = {}) {
  if (!only(input, ['multiple', 'fullPath', 'sourceContactFieldId'])) throw Error('部门设置无效');
  const { multiple = false, fullPath = false, sourceContactFieldId } = input;
  if (typeof multiple !== 'boolean' || typeof fullPath !== 'boolean') throw Error('部门设置须为布尔值');
  if (sourceContactFieldId !== undefined && (typeof sourceContactFieldId !== 'string' || !fieldId.test(sourceContactFieldId))) throw Error('部门的联系人数据源无效');
  return { multiple, fullPath, ...(sourceContactFieldId === undefined ? {} : { sourceContactFieldId }) };
}

export function normalizeSmartDepartments(input, { multiple = false, limit = SMART_DEPARTMENT_LIMIT } = {}) {
  if (input == null) return null;
  if (!Array.isArray(input) || input.length > limit) throw Error(`最多可选择 ${limit} 个部门`);
  if (!input.length) return null;
  if (!multiple && input.length > 1) throw Error('此字段只能选择一个部门');
  const ids = new Set();
  return input.map(department => {
    if (!only(department, ['id', 'name', 'path'])) throw Error('部门信息无效');
    const { id, name, path } = department;
    if (!validText(id, 256) || !validText(name, 256) || path !== undefined && !validText(path, 1024)) throw Error('部门 ID、名称或路径无效');
    if (ids.has(id)) throw Error('部门标识不能重复');
    ids.add(id);
    return { id, name, ...(path === undefined ? {} : { path }) };
  });
}

export const SMART_DEPARTMENT_SETTINGS_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: { multiple: { type: 'boolean' }, fullPath: { type: 'boolean' }, sourceContactFieldId: { type: 'string', pattern: fieldId.source } },
};
export const SMART_DEPARTMENT_VALUE_SCHEMA = {
  type: 'array', maxItems: SMART_DEPARTMENT_LIMIT, items: {
    type: 'object', additionalProperties: false, required: ['id', 'name'],
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 256 }, name: { type: 'string', minLength: 1, maxLength: 256 },
      path: { type: 'string', minLength: 1, maxLength: 1024 },
    },
  },
};
