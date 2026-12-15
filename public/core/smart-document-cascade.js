export const SMART_CASCADE_MAX_LEVELS = 4;
export const SMART_CASCADE_MAX_OPTIONS = 1000;
export const defaultSmartCascadeSettings = () => ({
  levelTitles: ['一级选项', '二级选项'], options: [], showFullPath: false,
});

const idPattern = /^(?!(?:__proto__|prototype|constructor)$)[A-Za-z0-9_-]{1,64}$/;
const validId = id => typeof id === 'string' && idPattern.test(id);
const validLabel = label => typeof label === 'string' && label.trim() && label.length <= 256 && !/[\u0000-\u001f\u007f]/u.test(label);
const allowedObject = (value, keys) => value && typeof value === 'object'
  && [Object.prototype, null].includes(Object.getPrototypeOf(value))
  && Reflect.ownKeys(value).every(key => keys.includes(key) && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'));

export function normalizeSmartCascadeSettings(value = defaultSmartCascadeSettings()) {
  if (!allowedObject(value, ['levelTitles', 'options', 'showFullPath']) || typeof value.showFullPath !== 'boolean') {
    throw Error('级联选项字段设置无效');
  }
  const { levelTitles, options, showFullPath } = value;
  if (!Array.isArray(levelTitles) || !levelTitles.length || levelTitles.length > SMART_CASCADE_MAX_LEVELS
      || Array.from(levelTitles).some(title => !validLabel(title))) {
    throw Error(`需设置 1 至 ${SMART_CASCADE_MAX_LEVELS} 级非空选项标题`);
  }
  const ids = new Set();
  function readOptions(nodes, level) {
    if (!Array.isArray(nodes) || nodes.length > SMART_CASCADE_MAX_OPTIONS - ids.size) {
      throw Error(`级联选项最多可设置 ${SMART_CASCADE_MAX_OPTIONS} 个`);
    }
    if (nodes.length && level >= levelTitles.length) throw Error('级联选项超出设置的级数');
    const labels = new Set();
    return Array.from(nodes, node => {
      if (!allowedObject(node, ['id', 'label', 'children']) || !validId(node.id) || !validLabel(node.label)) {
        throw Error('级联选项的标识或名称无效');
      }
      if (labels.has(node.label)) throw Error('同级级联选项的名称不能重复');
      if (ids.has(node.id)) throw Error('级联选项标识不能重复');
      if (ids.size >= SMART_CASCADE_MAX_OPTIONS) throw Error(`级联选项最多可设置 ${SMART_CASCADE_MAX_OPTIONS} 个`);
      labels.add(node.label);
      ids.add(node.id);
      return { id: node.id, label: node.label, children: readOptions(node.children === undefined ? [] : node.children, level + 1) };
    });
  }
  return { levelTitles: levelTitles.slice(), options: readOptions(options, 0), showFullPath };
}

export function smartCascadePathNodes(settings, path) {
  if (!Array.isArray(path)) return [];
  const result = [];
  let options = settings?.options ?? [];
  for (const id of path) {
    const node = options.find(item => item.id === id);
    if (!node) break;
    result.push(node);
    options = node.children;
  }
  return result;
}

export function normalizeSmartCascadeValue(settings, value) {
  if (value == null || value === '') return null;
  if (!allowedObject(value, ['path']) || !Array.isArray(value.path) || !value.path.length
      || value.path.length > SMART_CASCADE_MAX_LEVELS || Array.from(value.path).some(id => !validId(id))) {
    throw Error('请选择有效的级联路径');
  }
  const nodes = smartCascadePathNodes(settings, value.path);
  if (nodes.length !== value.path.length) throw Error('所选的级联路径已改变');
  if (nodes.at(-1).children.length) throw Error('请继续选择下级选项，直到末级');
  return { path: value.path.slice() };
}

export function smartCascadeText(settings, value, fullPath = settings?.showFullPath) {
  const nodes = smartCascadePathNodes(settings, value?.path);
  return fullPath ? nodes.map(node => node.label).join('/') : nodes.at(-1)?.label ?? '';
}

export function parseSmartCascadeText(settings, value) {
  if (!value.trim()) return null;
  const full = [], leaves = [];
  function visit(options, labels, path) {
    for (const option of options) {
      const nextLabels = [...labels, option.label], nextPath = [...path, option.id];
      if (option.children.length) visit(option.children, nextLabels, nextPath);
      else {
        if (nextLabels.join('/') === value) full.push(nextPath);
        if (option.label === value) leaves.push(nextPath);
      }
    }
  }
  visit(settings.options, [], []);
  const matches = full.length ? full : leaves;
  if (matches.length > 1) throw Error('有多个同名级联选项，请填写完整路径');
  if (!matches.length) throw Error('请选择已有的级联选项或填写完整路径');
  return { path: matches[0] };
}

export function assertSmartCascadeChange(field, records) {
  const affected = records.reduce((count, record) => {
    try { normalizeSmartCascadeValue(field.cascadeSettings, record.values[field.id]); }
    catch { return count + 1; }
    return count;
  }, 0);
  if (affected) throw Error(`“${field.title}”的选项变更影响 ${affected} 条记录，请先为这些记录重新选择或清空级联项`);
}

const idSchema = { type: 'string', pattern: idPattern.source };
const labelSchema = { type: 'string', minLength: 1, maxLength: 256 };
function optionSchema(level) {
  return { type: 'object', additionalProperties: false, required: ['id', 'label'], properties: {
    id: idSchema, label: labelSchema,
    children: level < SMART_CASCADE_MAX_LEVELS
      ? { type: 'array', maxItems: SMART_CASCADE_MAX_OPTIONS, items: optionSchema(level + 1) }
      : { type: 'array', maxItems: 0 },
  } };
}
export const SMART_CASCADE_SETTINGS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['levelTitles', 'options', 'showFullPath'], properties: {
    levelTitles: { type: 'array', minItems: 1, maxItems: SMART_CASCADE_MAX_LEVELS, items: labelSchema },
    options: { type: 'array', maxItems: SMART_CASCADE_MAX_OPTIONS, items: optionSchema(1) },
    showFullPath: { type: 'boolean' },
  },
};
export const SMART_CASCADE_VALUE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['path'], properties: {
    path: { type: 'array', minItems: 1, maxItems: SMART_CASCADE_MAX_LEVELS, items: idSchema },
  },
};
