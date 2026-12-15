// Theme documents are data only. Their keys are intentionally independent of
// graph node/edge colors, which belong to the project and must not be rewritten.
export const THEME_STORAGE_KEY = 'linkweave:theme:v1';
export const THEME_MAX_BYTES = 64 * 1024;

const fields = [
  ['background', '页面底色', '工作区与页面周围的底色。', '界面'],
  ['surface', '内容底色', '卡片、面板和对话框的底色。', '界面'],
  ['elevated', '浮层底色', '顶部工具栏与浮动操作区的底色。', '界面'],
  ['sidebar', '侧栏底色', '工作空间导航的底色。', '界面'],
  ['text', '正文文字', '正文及主要操作文字。', '文字与边界'],
  ['headingText', '标题文字', '页面标题、章节和 Markdown 标题。留空时跟随正文色。', '文字与边界', true],
  ['mutedText', '次要文字', '辅助说明、日期及次要标签。', '文字与边界'],
  ['border', '边框', '面板、控件及分隔线的颜色。', '文字与边界'],
  ['hover', '悬停底色', '列表、次要按钮与工具的悬停颜色。', '文字与边界'],
  ['input', '输入框底色', '输入框、下拉框和文本域的底色。', '文字与边界'],
  ['focus', '焦点描边', '键盘导航与输入控件的焦点提示。', '文字与边界'],
  ['primary', '主题色', '主要按钮、链接和选中状态。', '主题与状态'],
  ['primaryHover', '主题色悬停', '主要按钮悬停时的颜色。', '主题与状态'],
  ['primaryText', '主按钮文字', '主题色背景上的文字。', '主题与状态'],
  ['primarySoft', '主题浅底', '选中条目、标签及重点区域的底色。', '主题与状态'],
  ['success', '成功文字', '保存成功及已完成状态。', '主题与状态'],
  ['successSoft', '成功底色', '成功提示的底色。', '主题与状态'],
  ['warning', '警告文字', '未保存、冲突及需注意状态。', '主题与状态'],
  ['warningSoft', '警告底色', '警告提示的底色。', '主题与状态'],
  ['danger', '错误文字', '错误、删除及危险操作。', '主题与状态'],
  ['dangerSoft', '错误底色', '错误提示与删除按钮的底色。', '主题与状态'],
  ['codeBackground', '代码底色', '代码块与 JSON 源编辑区域。', '代码与画布'],
  ['codeText', '代码文字', '代码编辑区的默认文字颜色。', '代码与画布'],
  ['canvas', '画布底色', '关系图工作台的底色；不改节点与连线内容。', '代码与画布'],
  ['canvasGrid', '画布网点', '关系图工作台及主题预览中的网点颜色。', '代码与画布'],
];
export const THEME_FIELDS = Object.freeze(fields.map(([key, label, description, group, optional = false]) => Object.freeze({ key, label, description, group, optional })));

const requiredColorKeys = THEME_FIELDS.filter(field => !field.optional).map(field => field.key);

function freezeTheme(theme) {
  Object.freeze(theme.colors);
  return Object.freeze(theme);
}

export const DEFAULT_THEME = freezeTheme({
  schemaVersion: 1,
  name: '络简绿',
  colorScheme: 'light',
  colors: {
    background: '#f8f9f6', surface: '#ffffff', elevated: '#fcfdfb', sidebar: '#f1f3ee',
    text: '#283a33', mutedText: '#66746b', border: '#dce4d6', hover: '#e8ece3',
    input: '#ffffff', focus: '#4b9c83', primary: '#287961', primaryHover: '#216c54',
    primaryText: '#ffffff', primarySoft: '#e5f0e7', success: '#287961', successSoft: '#e7f3eb',
    warning: '#8a5a17', warningSoft: '#fff4e4', danger: '#a3453b', dangerSoft: '#fcf1ec',
    codeBackground: '#eff3e9', codeText: '#385632', canvas: '#f7f8f4', canvasGrid: '#d7dfd1',
  },
});

export const THEME_PRESETS = Object.freeze([
  Object.freeze({ id: 'wenshu-green', theme: DEFAULT_THEME }),
  Object.freeze({ id: 'paper-blue', theme: freezeTheme({
    schemaVersion: 1, name: '浅蓝', colorScheme: 'light',
    colors: {
      background: '#f5f7fb', surface: '#ffffff', elevated: '#fbfcff', sidebar: '#edf2fa',
      text: '#203047', mutedText: '#5d6e83', border: '#d4dfef', hover: '#e4ebf6',
      input: '#ffffff', focus: '#4278c4', primary: '#315f9e', primaryHover: '#244c83',
      primaryText: '#ffffff', primarySoft: '#e6eefb', success: '#256648', successSoft: '#e9f4eb',
      warning: '#835515', warningSoft: '#fff5e3', danger: '#a33946', dangerSoft: '#fff0f1',
      codeBackground: '#edf2f9', codeText: '#274568', canvas: '#f4f7fc', canvasGrid: '#d2ddec',
    },
  }) }),
  Object.freeze({ id: 'slate-dark', theme: freezeTheme({
    schemaVersion: 1, name: '深色', colorScheme: 'dark',
    colors: {
      background: '#151c24', surface: '#1c2631', elevated: '#23303d', sidebar: '#18222d',
      text: '#e4edf6', mutedText: '#a2b2c3', border: '#3b4e61', hover: '#2b3a4b',
      input: '#15202b', focus: '#75bea8', primary: '#85c9b0', primaryHover: '#a3ddc8',
      primaryText: '#142b24', primarySoft: '#233e37', success: '#90d5aa', successSoft: '#233b31',
      warning: '#edc67d', warningSoft: '#3b3224', danger: '#f2a59e', dangerSoft: '#442d30',
      codeBackground: '#111b25', codeText: '#bcdfcf', canvas: '#17222d', canvasGrid: '#344656',
    },
  }) }),
]);

export const THEME_SCHEMA = Object.freeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: '络简主题 v1',
  description: '本机界面主题。仅允许六位十六进制颜色，不包含 CSS、脚本或图形数据。',
  type: 'object', additionalProperties: false,
  required: ['schemaVersion', 'name', 'colorScheme', 'colors'],
  properties: {
    schemaVersion: { const: 1, description: '主题数据格式版本。' },
    name: { type: 'string', minLength: 1, maxLength: 60, pattern: '\\S', description: '主题名称；首尾空格会被移除。' },
    colorScheme: { enum: ['light', 'dark'], description: '控制滚动条、原生下拉框等浏览器控件的明暗。' },
    colors: {
      type: 'object', additionalProperties: false,
      required: requiredColorKeys,
      properties: Object.fromEntries(THEME_FIELDS.map(field => [field.key, {
        type: 'string', pattern: '^#[0-9a-fA-F]{6}$', title: field.label, description: field.description,
      }])),
    },
  },
});

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const has = (record, key) => Object.prototype.hasOwnProperty.call(record, key);
function checkKeys(record, keys, path, required = keys) {
  for (const key of Object.keys(record)) {
    if (!keys.includes(key)) throw new Error(`${path}${key}：不支持的字段，请按主题格式移除。`);
  }
  for (const key of required) {
    if (!has(record, key)) throw new Error(`${path}${key}：缺少必填字段。`);
  }
}

export function validateTheme(theme) {
  if (!isRecord(theme)) throw new Error('主题 JSON 必须是一个对象。');
  checkKeys(theme, ['schemaVersion', 'name', 'colorScheme', 'colors'], '');
  if (theme.schemaVersion !== 1) throw new Error('schemaVersion：仅支持格式版本 1。');
  if (typeof theme.name !== 'string' || !theme.name.trim() || theme.name.length > 60) {
    throw new Error('name：请填写 1–60 个字符的主题名称。');
  }
  if (!['light', 'dark'].includes(theme.colorScheme)) throw new Error('colorScheme：请使用 light 或 dark。');
  if (!isRecord(theme.colors)) throw new Error('colors：必须是包含完整色彩字段的对象。');
  checkKeys(theme.colors, THEME_FIELDS.map(field => field.key), 'colors.', requiredColorKeys);
  const colors = {};
  for (const { key, label, optional } of THEME_FIELDS) {
    if (optional && !has(theme.colors, key)) continue;
    const value = theme.colors[key];
    if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) {
      throw new Error(`colors.${key}（${label}）：请使用 #RRGGBB 六位十六进制颜色。`);
    }
    colors[key] = value.toLowerCase();
  }
  return { schemaVersion: 1, name: theme.name.trim(), colorScheme: theme.colorScheme, colors };
}

export function parseTheme(text) {
  if (typeof text !== 'string') throw new Error('主题 JSON 必须是文本。');
  if (new TextEncoder().encode(text).byteLength > THEME_MAX_BYTES) throw new Error('主题 JSON 超过 64 KB，请缩小文件后重试。');
  let theme;
  try { theme = JSON.parse(text); }
  catch { throw new Error('JSON 格式错误，请检查引号、逗号与括号。'); }
  return validateTheme(theme);
}

export function serializeTheme(theme) {
  return JSON.stringify(validateTheme(theme), null, 2) + '\n';
}

export function themeCSSVariables(theme) {
  const { colors } = validateTheme(theme);
  return Object.fromEntries(THEME_FIELDS.map(({ key }) => [
    `--w-${key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase())}`, colors[key] ?? colors.text,
  ]));
}

export function readThemePreference(storage) {
  try {
    const raw = storage.getItem(THEME_STORAGE_KEY);
    if (raw === null) return { theme: DEFAULT_THEME, error: null, source: 'default' };
    return { theme: parseTheme(raw), error: null, source: 'saved' };
  } catch (error) {
    return { theme: DEFAULT_THEME, error: `无法载入本机主题，已使用默认主题：${error.message || '浏览器存储不可用。'}`, source: 'fallback' };
  }
}

export function saveThemePreference(storage, theme) {
  const normalized = validateTheme(theme);
  try { storage.setItem(THEME_STORAGE_KEY, serializeTheme(normalized)); }
  catch { throw new Error('主题保存失败：浏览器存储不可用或空间不足。可先导出 JSON 保存到文件。'); }
  return normalized;
}

export function resetThemePreference(storage) {
  try { storage.removeItem(THEME_STORAGE_KEY); }
  catch { throw new Error('恢复失败：浏览器存储不可用。当前预览未被保存。'); }
  return DEFAULT_THEME;
}

function luminance(hex) {
  const rgb = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}
export function contrastRatio(a, b) {
  const first = luminance(a), second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

export function getThemeWarnings(theme) {
  const { colors } = validateTheme(theme);
  const pairs = [
    ['正文与内容底色', 'text', 'surface'], ['次要文字与内容底色', 'mutedText', 'surface'],
    ['侧栏文字', 'text', 'sidebar'], ['主按钮文字', 'primaryText', 'primary'],
    ['主按钮悬停文字', 'primaryText', 'primaryHover'], ['代码文字', 'codeText', 'codeBackground'],
    ['成功提示', 'success', 'successSoft'], ['警告提示', 'warning', 'warningSoft'], ['错误提示', 'danger', 'dangerSoft'],
  ];
  if (colors.headingText) pairs.push(['标题与内容底色', 'headingText', 'surface']);
  return pairs.flatMap(([label, foreground, background]) => {
    const ratio = contrastRatio(colors[foreground], colors[background]);
    return ratio < 4.5 ? [`${label}对比度 ${ratio.toFixed(2)}:1，低于普通文字建议值 4.5:1；可调整 ${foreground} 或 ${background}。`] : [];
  });
}
