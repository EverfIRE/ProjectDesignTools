/**
 * 视觉白板（visualBoard）领域模型 v1。
 * board = {version:1, elements:[…]}，elements 为扁平数组：
 * - frame：{id,kind:'frame',x,y,w,h,title,parentId?}
 * - note：{id,kind:'note',x,y,w,h,text,color?,parentId?}
 * - media：{id,kind:'media',x,y,w,h,assetId,mime,name,previewId?,previewIndex?,parentId?}
 * - stroke：{id,kind:'stroke',points:[[x,y,pressure],…],color,width,parentId?}
 * - edge：{id,kind:'edge',from:elementId,to:elementId}
 * 公共字段：元素均有 id/kind；坐标为有限数字；parentId 若存在必须指向存在的 frame 且无环；
 * x/y 为绝对坐标，v1 不做父子坐标联动。元素 ID 沿用 graph.js 的 makeId 约定（^[A-Za-z_][A-Za-z0-9_-]{0,63}$）。
 */
export const VISUAL_BOARD_LIMITS = Object.freeze({
  elements: 20000, strokePoints: 2048, noteText: 4000,
  frameTitle: 400, frameNoteSize: 10000, coordinate: 100000, strokeWidth: 100,
});

const COLOR = /^#[0-9a-fA-F]{6}$/;
const ASSET_ID = /^a_[a-f0-9]{32}$/;
export const VISUAL_BOARD_MEDIA_MIMES = Object.freeze([
  'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp', 'video/mp4', 'video/webm', 'video/ogg',
]);
const fail = (message, path = 'board') => { throw new Error(`${path}: ${message}`); };
const identifier = (value, path) => {
  if (typeof value !== 'string' || !/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(value)) fail('元素 ID 不合法', path);
  return value;
};
const coordinate = (value, label, path) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${label}必须是有限数字`, path);
  if (Math.abs(value) > VISUAL_BOARD_LIMITS.coordinate) fail(`${label}必须在 ${-VISUAL_BOARD_LIMITS.coordinate} 到 ${VISUAL_BOARD_LIMITS.coordinate} 之间`, path);
  return value;
};
const dimension = (value, label, path) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 40 || value > VISUAL_BOARD_LIMITS.frameNoteSize)
    fail(`${label}必须在 40 到 ${VISUAL_BOARD_LIMITS.frameNoteSize} 之间`, path);
  return value;
};

function element(value, index) {
  const path = `board.elements[${index}]`;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('白板元素必须是普通对象', path);
  const kind = value.kind;
  if (kind === 'frame' || kind === 'note' || kind === 'media') {
    if (kind === 'frame' && (typeof value.title !== 'string' || value.title.length > VISUAL_BOARD_LIMITS.frameTitle))
      fail(`框架标题必须是字符串，且不能超过 ${VISUAL_BOARD_LIMITS.frameTitle} 个字符`, `${path}.title`);
    if (kind === 'note' && (typeof value.text !== 'string' || value.text.length > VISUAL_BOARD_LIMITS.noteText))
      fail(`便签文本必须是字符串，且不能超过 ${VISUAL_BOARD_LIMITS.noteText} 个字符`, `${path}.text`);
    const clean = {id: identifier(value.id, `${path}.id`), kind,
      x: coordinate(value.x, '横坐标', `${path}.x`), y: coordinate(value.y, '纵坐标', `${path}.y`),
      w: dimension(value.w, '宽度', `${path}.w`), h: dimension(value.h, '高度', `${path}.h`)};
    if (kind === 'frame') clean.title = value.title;
    if (kind === 'note') clean.text = value.text;
    if (kind === 'media') {
      if (typeof value.assetId !== 'string' || !ASSET_ID.test(value.assetId)) fail('白板媒体编号不合法', `${path}.assetId`);
      if (!VISUAL_BOARD_MEDIA_MIMES.includes(value.mime)) fail('白板媒体格式不受支持', `${path}.mime`);
      if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 255)
        fail('白板媒体名称不能为空或超过 255 个字符', `${path}.name`);
      Object.assign(clean, {assetId: value.assetId, mime: value.mime, name: value.name});
      if (Object.hasOwn(value, 'previewId') || Object.hasOwn(value, 'previewIndex')) {
        if (typeof value.previewId !== 'string' || !ASSET_ID.test(value.previewId)) fail('白板缩略图编号不合法', `${path}.previewId`);
        if (!Number.isInteger(value.previewIndex) || value.previewIndex < 0 || value.previewIndex >= 64)
          fail('白板缩略图位置必须是 0 到 63 的整数', `${path}.previewIndex`);
        clean.previewId = value.previewId;
        clean.previewIndex = value.previewIndex;
      }
    }
    if (kind === 'note' && Object.hasOwn(value, 'color')) {
      if (typeof value.color !== 'string' || !COLOR.test(value.color)) fail('便签颜色必须是 #RRGGBB 十六进制颜色', `${path}.color`);
      clean.color = value.color;
    }
    if (Object.hasOwn(value, 'parentId')) clean.parentId = identifier(value.parentId, `${path}.parentId`);
    return clean;
  }
  if (kind === 'stroke') {
    const points = value.points;
    if (!Array.isArray(points) || points.length < 1) fail('笔画必须包含至少一个点', `${path}.points`);
    if (points.length > VISUAL_BOARD_LIMITS.strokePoints) fail(`单个笔画最多 ${VISUAL_BOARD_LIMITS.strokePoints} 个点`, `${path}.points`);
    if (typeof value.color !== 'string' || !COLOR.test(value.color)) fail('笔画颜色必须是 #RRGGBB 十六进制颜色', `${path}.color`);
    if (typeof value.width !== 'number' || !Number.isFinite(value.width) || value.width <= 0 || value.width > VISUAL_BOARD_LIMITS.strokeWidth)
      fail(`笔画宽度必须在 0 到 ${VISUAL_BOARD_LIMITS.strokeWidth} 之间`, `${path}.width`);
    const clean = {id: identifier(value.id, `${path}.id`), kind,
      points: points.map((point, pointIndex) => {
        const pointPath = `${path}.points[${pointIndex}]`;
        if (!Array.isArray(point) || point.length < 2 || point.length > 3) fail('笔画点必须是 [x, y, pressure?] 数组', pointPath);
        return [coordinate(point[0], '横坐标', `${pointPath}[0]`), coordinate(point[1], '纵坐标', `${pointPath}[1]`),
          ...(point.length === 3 ? [coordinate(point[2], '压感', `${pointPath}[2]`)] : [])];
      }), color: value.color, width: value.width};
    if (Object.hasOwn(value, 'parentId')) clean.parentId = identifier(value.parentId, `${path}.parentId`);
    return clean;
  }
  if (kind === 'edge') {
    return {id: identifier(value.id, `${path}.id`), kind,
      from: identifier(value.from, `${path}.from`), to: identifier(value.to, `${path}.to`)};
  }
  fail('元素类型不受支持', path);
}

/** 严格校验并归一：未知字段剔除，非法值抛中文错误（沿用 smart-document normalize 风格）。 */
export function normalizeVisualBoard(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
    fail('画布必须是普通对象');
  if (value.version !== 1) fail('不支持的画布版本');
  if (!Array.isArray(value.elements)) fail('画布元素必须是数组');
  if (value.elements.length > VISUAL_BOARD_LIMITS.elements) fail(`画布元素最多 ${VISUAL_BOARD_LIMITS.elements} 个`);
  const clean = {version: 1, elements: value.elements.map(element)};
  const ids = new Set(clean.elements.map(item => item.id));
  if (ids.size !== clean.elements.length) fail('元素 ID 不能重复');
  const frames = new Set(clean.elements.filter(item => item.kind === 'frame').map(item => item.id));
  const parents = new Map(clean.elements.filter(item => item.parentId !== undefined).map(item => [item.id, item.parentId]));
  const verified = new Set();
  for (const [id, parentId] of parents) {
    if (!frames.has(parentId)) fail(`元素 ${id} 的上级框架 ${parentId} 不存在或不是框架`);
    if (verified.has(parentId)) continue;
    const chain = new Set();
    let current = parentId;
    while (current !== undefined && !verified.has(current)) {
      if (chain.has(current)) fail(`元素的上级框架链包含循环，元素 ${id}`);
      chain.add(current);
      current = parents.get(current);
    }
    for (const frameId of chain) verified.add(frameId);
  }
  for (const item of clean.elements) if (item.kind === 'edge' && (!ids.has(item.from) || !ids.has(item.to)))
    fail(`连线 ${item.id} 引用了不存在的元素`);
  return clean;
}

export function createVisualBoard(options = {}) {
  return normalizeVisualBoard({version: 1, elements: options.elements ?? []});
}

// The original and the shared 8×8 preview sheet are project-owned assets.
// Page aliases point to the canonical board, including when all aliases are archived.
function* boardMedia(project) {
  for (const resource of project.resources ?? []) {
    if (resource.type !== 'visualBoard') continue;
    for (const item of resource.board?.elements ?? []) if (item.kind === 'media') yield item;
  }
}

export function* boardAssetIds(project) {
  const ids = new Set();
  for (const item of boardMedia(project)) {
    ids.add(item.assetId);
    if (item.previewId) ids.add(item.previewId);
  }
  yield* ids;
}

export function rewriteBoardAssetIds(project, ids) {
  if (!ids.size) return;
  for (const item of boardMedia(project)) {
    if (ids.has(item.assetId)) item.assetId = ids.get(item.assetId);
    if (item.previewId && ids.has(item.previewId)) item.previewId = ids.get(item.previewId);
  }
}

export function boardAssetError(project, lookup) {
  for (const item of boardMedia(project)) {
    const original = lookup(item.assetId);
    if (!original) return `缺少白板媒体原件「${item.name}」`;
    if (original.mime !== item.mime) return `白板媒体「${item.name}」与原件格式不一致`;
    if (item.previewId) {
      const preview = lookup(item.previewId);
      if (!preview) return `缺少「${item.name}」的白板缩略图`;
      if (preview.mime !== 'image/webp') return `「${item.name}」的白板缩略图应为 WebP 格式`;
    }
  }
  return '';
}

const elementId = {type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_-]{0,63}$'};
const assetId = {type: 'string', pattern: ASSET_ID.source};
const boardElement = required => ({type: 'object', additionalProperties: false, required,
  properties: {id: elementId, x: {type: 'number', minimum: -100000, maximum: 100000}, y: {type: 'number', minimum: -100000, maximum: 100000},
    w: {type: 'number', minimum: 40, maximum: 10000}, h: {type: 'number', minimum: 40, maximum: 10000}, parentId: elementId}});
export const VISUAL_BOARD_SCHEMA = {type: 'object', additionalProperties: false, required: ['version', 'elements'],
  properties: {version: {type: 'integer', const: 1}, elements: {type: 'array', maxItems: 20000, items: {oneOf: [
    {...boardElement(['id', 'kind', 'x', 'y', 'w', 'h', 'title']), properties: {...boardElement().properties, kind: {const: 'frame'}, title: {type: 'string', maxLength: 400}}},
    {...boardElement(['id', 'kind', 'x', 'y', 'w', 'h', 'text']), properties: {...boardElement().properties, kind: {const: 'note'},
      text: {type: 'string', maxLength: 4000}, color: {type: 'string', pattern: COLOR.source}}},
    {...boardElement(['id', 'kind', 'x', 'y', 'w', 'h', 'assetId', 'mime', 'name']),
      dependentRequired: {previewId: ['previewIndex'], previewIndex: ['previewId']},
      properties: {...boardElement().properties, kind: {const: 'media'}, assetId,
        mime: {type: 'string', enum: VISUAL_BOARD_MEDIA_MIMES}, name: {type: 'string', minLength: 1, maxLength: 255, pattern: '\\S'},
        previewId: assetId, previewIndex: {type: 'integer', minimum: 0, maximum: 63}}},
    {type: 'object', additionalProperties: false, required: ['id', 'kind', 'points', 'color', 'width'],
      properties: {id: elementId, kind: {const: 'stroke'}, points: {type: 'array', minItems: 1, maxItems: 2048,
        items: {type: 'array', minItems: 2, maxItems: 3, items: {type: 'number', minimum: -100000, maximum: 100000}}},
        color: {type: 'string', pattern: COLOR.source}, width: {type: 'number', exclusiveMinimum: 0, maximum: 100}, parentId: elementId}},
    {type: 'object', additionalProperties: false, required: ['id', 'kind', 'from', 'to'],
      properties: {id: elementId, kind: {const: 'edge'}, from: elementId, to: elementId}},
  ]}}}};
