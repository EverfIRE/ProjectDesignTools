import {PEN_TYPES} from './pen-types.js';
import {tagKey} from './page-tags.js';
import {parseBoardVideo, VIDEO_URL_LIMIT} from './board-video.js';
import {EDGE_BEND_LIMIT, EDGE_WAYPOINT_LIMIT, EDGE_LINE_TYPES, GRAPH_FONTS, normalizeEdgeBend,
  normalizeEdgeWaypoints, normalizeCurveControls} from './graph-appearance.js';

/**
 * 视觉白板（visualBoard）领域模型 v1。
 * board = {version:1, elements:[…]}，elements 为扁平数组：
 * - frame：{id,kind:'frame',x,y,w,h,title,parentId?}
 * - note：{id,kind:'note',x,y,w,h,text,color?,plain?,parentId?}，plain 为无底文字。
 * - 便签、无底文字、分组标题和连线说明共用可选的文字外观字段。
 * - videoLink：{id,kind:'videoLink',x,y,w,h,url,parentId?}
 * - media：{id,kind:'media',x,y,w,h,assetId,mime,name,previewId?,previewIndex?,parentId?}
 * - stroke：{id,kind:'stroke',points:[[x,y,pressure],…],color,width,pen?,parentId?}
 * - edge：{id,kind:'edge',from:elementId,to:elementId,label?,style?,direction?,stroke?,sourcePort?,targetPort?,lineType?,bend?,waypoints?,curveControls?}
 * 公共字段：元素均有 id/kind，可选 tags；坐标为有限数字；parentId 若存在必须指向存在的 frame 且无环；
 * x/y 为绝对坐标，v1 不做父子坐标联动。元素 ID 沿用 graph.js 的 makeId 约定（^[A-Za-z_][A-Za-z0-9_-]{0,63}$）。
 */
export const VISUAL_BOARD_LIMITS = Object.freeze({
  elements: 20000, strokePoints: 2048, noteText: 4000, tags: 12, tagLength: 32,
  minFontSize: 8, maxFontSize: 128,
  edgeLabel: 2048, frameTitle: 400, frameNoteSize: 10000, coordinate: 100000, strokeWidth: 100,
});

const ports = ['auto','top','right','bottom','left'];
const edgeChoices = {style: ['solid','dashed','thick'], direction: ['forward','both','none'],
  lineType: [...EDGE_LINE_TYPES], sourcePort: ports, targetPort: ports};
const COLOR = /^#[0-9a-fA-F]{6}$/;
const textChoices = {
  fontWeight:[400,600,700], fontFamily:Object.keys(GRAPH_FONTS), fontStyle:['normal','italic'],
  textDecoration:['none','underline','line-through'], textAlign:['left','center','right'],
};
const textFields = {
  fontSize:{type:'integer',minimum:VISUAL_BOARD_LIMITS.minFontSize,maximum:VISUAL_BOARD_LIMITS.maxFontSize},
  textColor:{type:'string',pattern:COLOR.source},
  ...Object.fromEntries(Object.entries(textChoices).map(([key,values])=>[key,{type:typeof values[0],enum:values}])),
};
export const BOARD_TEXT_FIELDS=Object.freeze(Object.keys(textFields));
const textChoiceKeys=Object.keys(textChoices);
// Flat optional fields let concurrent text edits, formatting and position changes
// merge independently. Never materialize defaults on an existing element.
function copyTextStyle(value,clean,path) {
  if (Object.hasOwn(value,'fontSize')) {
    const {minimum,maximum}=textFields.fontSize;
    if (!Number.isInteger(value.fontSize)||value.fontSize<minimum||value.fontSize>maximum)
      fail(`字号必须是 ${minimum} 到 ${maximum} 的整数`,path+'.fontSize');
    clean.fontSize=value.fontSize;
  }
  if (Object.hasOwn(value,'textColor')) {
    if (typeof value.textColor!=='string'||!COLOR.test(value.textColor))
      fail('文字颜色必须是 #RRGGBB 十六进制颜色',path+'.textColor');
    clean.textColor=value.textColor;
  }
  for (const key of textChoiceKeys) if (Object.hasOwn(value,key)) {
    if (!textChoices[key].includes(value[key])) fail('文字样式无效',path+'.'+key);
    clean[key]=value[key];
  }
}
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

export function boardTags(tags, path='tags') {
  if (!Array.isArray(tags) || tags.length > VISUAL_BOARD_LIMITS.tags)
    fail(`每个对象最多添加 ${VISUAL_BOARD_LIMITS.tags} 个标签`,path);
  const result = new Map();
  for (const tag of tags) {
    const value = typeof tag === 'string' && tag.length <= VISUAL_BOARD_LIMITS.tagLength && tag.trim().normalize('NFC');
    if (!value || value.length > VISUAL_BOARD_LIMITS.tagLength || /[\u0000-\u001f\u2028\u2029]/u.test(tag))
      fail(`请输入 1 至 ${VISUAL_BOARD_LIMITS.tagLength} 个字符的单行标签`,path);
    const key = tagKey(value);
    if (!result.has(key)) result.set(key,value);
  }
  return [...result.values()];
}

// Use the same matching key as page tags, preserving the first spelling and
// board order. Object tags never enter the project-wide page tag index.
export function boardTagCounts(items) {
  const counts = new Map();
  for (const item of items) for (const tag of item.tags ?? []) {
    const key = tagKey(tag);
    if (!counts.has(key)) counts.set(key,{tag,count:0});
    counts.get(key).count++;
  }
  return counts;
}

function element(value, index) {
  const clean = elementData(value,index);
  if (Object.hasOwn(value,'tags')) {
    const tags = boardTags(value.tags,`board.elements[${index}].tags`);
    if (tags.length) clean.tags = tags;
  }
  return clean;
}

function elementData(value, index) {
  const path = `board.elements[${index}]`;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('白板元素必须是普通对象', path);
  const kind = value.kind;
  if (kind === 'frame' || kind === 'note' || kind === 'media' || kind === 'videoLink') {
    if (kind === 'frame' && (typeof value.title !== 'string' || value.title.length > VISUAL_BOARD_LIMITS.frameTitle))
      fail(`框架标题必须是字符串，且不能超过 ${VISUAL_BOARD_LIMITS.frameTitle} 个字符`, `${path}.title`);
    if (kind === 'note' && (typeof value.text !== 'string' || value.text.length > VISUAL_BOARD_LIMITS.noteText))
      fail(`便签文本必须是字符串，且不能超过 ${VISUAL_BOARD_LIMITS.noteText} 个字符`, `${path}.text`);
    const clean = {id: identifier(value.id, `${path}.id`), kind,
      x: coordinate(value.x, '横坐标', `${path}.x`), y: coordinate(value.y, '纵坐标', `${path}.y`),
      w: dimension(value.w, '宽度', `${path}.w`), h: dimension(value.h, '高度', `${path}.h`)};
    if (kind === 'frame') clean.title = value.title;
    if (kind === 'note') clean.text = value.text;
    if (kind === 'note' && Object.hasOwn(value,'plain')) {
      if (typeof value.plain !== 'boolean') fail('无底文字标记必须是布尔值',path+'.plain');
      clean.plain=value.plain;
    }
    if (kind === 'frame'||kind === 'note') copyTextStyle(value,clean,path);
    if (kind === 'videoLink') {
      const video = parseBoardVideo(value.url);
      if (!video) fail('不支持此视频链接', path+'.url');
      clean.url = video.url;
    }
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
        // Most transmitted points are already valid. Avoid constructing
        // diagnostic paths or spreading arrays on the normal drawing path.
        if(Array.isArray(point)&&(point.length===2||point.length===3)&&
           Number.isFinite(point[0])&&Math.abs(point[0])<=VISUAL_BOARD_LIMITS.coordinate&&
           Number.isFinite(point[1])&&Math.abs(point[1])<=VISUAL_BOARD_LIMITS.coordinate&&
           (point.length===2||Number.isFinite(point[2])&&Math.abs(point[2])<=VISUAL_BOARD_LIMITS.coordinate))
          return point.slice();
        const pointPath = `${path}.points[${pointIndex}]`;
        if (!Array.isArray(point) || point.length < 2 || point.length > 3) fail('笔画点必须是 [x, y, pressure?] 数组', pointPath);
        return [coordinate(point[0], '横坐标', `${pointPath}[0]`), coordinate(point[1], '纵坐标', `${pointPath}[1]`),
          ...(point.length === 3 ? [coordinate(point[2], '压感', `${pointPath}[2]`)] : [])];
      }), color: value.color, width: value.width};
    if (value.pen !== undefined) {
      if (!PEN_TYPES.includes(value.pen)) fail('不支持的笔型', `${path}.pen`);
      clean.pen = value.pen;
    }
    if (Object.hasOwn(value, 'parentId')) clean.parentId = identifier(value.parentId, `${path}.parentId`);
    return clean;
  }
  if (kind === 'edge') {
    const clean = {id: identifier(value.id, `${path}.id`), kind,
      from: identifier(value.from, `${path}.from`), to: identifier(value.to, `${path}.to`)};
    // Keep optional fields absent on old boards. Merely viewing/exporting a board is not a migration.
    if (Object.hasOwn(value, 'label')) {
      if (typeof value.label !== 'string' || value.label.length > VISUAL_BOARD_LIMITS.edgeLabel)
        fail(`连线说明必须是字符串，且不能超过 ${VISUAL_BOARD_LIMITS.edgeLabel} 个字符`, `${path}.label`);
      clean.label = value.label;
    }
    copyTextStyle(value,clean,path);
    for (const [key, choices] of Object.entries(edgeChoices)) if (Object.hasOwn(value, key)) {
      if (!choices.includes(value[key])) fail('连线格式无效', `${path}.${key}`);
      clean[key] = value[key];
    }
    if (Object.hasOwn(value, 'stroke')) {
      if (typeof value.stroke !== 'string' || !COLOR.test(value.stroke)) fail('连线颜色必须是 #RRGGBB 十六进制颜色', `${path}.stroke`);
      clean.stroke = value.stroke;
    }
    if (Object.hasOwn(value, 'bend')) clean.bend = normalizeEdgeBend(value.bend);
    if (Object.hasOwn(value, 'waypoints')) clean.waypoints = normalizeEdgeWaypoints(value.waypoints);
    if (Object.hasOwn(value, 'curveControls')) clean.curveControls = normalizeCurveControls(value.curveControls);
    return clean;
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
  return validateBoardLinks(value.elements.map(element));
}

// Only use on a canonical board. Retained elements are already normalized.
// A new or replaced element must still go through the full element validator.
export function editedBoard(elements,originals) {
  if(elements.length>VISUAL_BOARD_LIMITS.elements)fail('画布元素过多');
  return validateBoardLinks(elements.map((item,index)=>originals.get(item.id)===item?item:element(item,index)));
}

function validateBoardLinks(elements) {
  const clean = {version:1,elements};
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

export function removeElements(elements, idsSet) {
  const removed = new Set(idsSet), dependents = new Map();
  for (const item of elements) if (item.kind === 'edge') {
    for (const endpoint of [item.from, item.to]) {
      if (!dependents.has(endpoint)) dependents.set(endpoint, []);
      dependents.get(endpoint).push(item.id);
    }
  }
  // Set iteration visits appended IDs too, including edges attached to other edges.
  for (const id of removed) for (const edge of dependents.get(id) ?? []) removed.add(edge);
  return elements.filter(item => !removed.has(item.id)).map(item => {
    if (!removed.has(item.parentId)) return item;
    const {parentId, ...detached} = item;
    return detached;
  });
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

const edgeOffset = {type: 'number', minimum: -EDGE_BEND_LIMIT, maximum: EDGE_BEND_LIMIT};
const edgePoint = {type: 'object', required: ['x','y'], additionalProperties: false, properties: {x: edgeOffset, y: edgeOffset}};
const elementId = {type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_-]{0,63}$'};
const assetId = {type: 'string', pattern: ASSET_ID.source};
export const BOARD_TAGS_SCHEMA = {type:'array',maxItems:VISUAL_BOARD_LIMITS.tags,
  items:{type:'string',maxLength:VISUAL_BOARD_LIMITS.tagLength,pattern:'\\S'}};
const boardElement = required => ({type: 'object', additionalProperties: false, required,
  properties: {id: elementId, tags:BOARD_TAGS_SCHEMA, x: {type: 'number', minimum: -100000, maximum: 100000}, y: {type: 'number', minimum: -100000, maximum: 100000},
    w: {type: 'number', minimum: 40, maximum: 10000}, h: {type: 'number', minimum: 40, maximum: 10000}, parentId: elementId}});
export const VISUAL_BOARD_SCHEMA = {type: 'object', additionalProperties: false, required: ['version', 'elements'],
  properties: {version: {type: 'integer', const: 1}, elements: {type: 'array', maxItems: 20000, items: {oneOf: [
    {...boardElement(['id', 'kind', 'x', 'y', 'w', 'h', 'title']), properties: {...boardElement().properties, kind: {const: 'frame'}, title: {type: 'string', maxLength: 400}, ...textFields}},
    {...boardElement(['id', 'kind', 'x', 'y', 'w', 'h', 'text']), properties: {...boardElement().properties, kind: {const: 'note'},
      text: {type: 'string', maxLength: 4000}, color: {type: 'string', pattern: COLOR.source}, plain:{type:'boolean'}, ...textFields}},
    {...boardElement(['id', 'kind', 'x', 'y', 'w', 'h', 'assetId', 'mime', 'name']),
      dependentRequired: {previewId: ['previewIndex'], previewIndex: ['previewId']},
      properties: {...boardElement().properties, kind: {const: 'media'}, assetId,
        mime: {type: 'string', enum: VISUAL_BOARD_MEDIA_MIMES}, name: {type: 'string', minLength: 1, maxLength: 255, pattern: '\\S'},
        previewId: assetId, previewIndex: {type: 'integer', minimum: 0, maximum: 63}}},
    {type: 'object', additionalProperties: false, required: ['id', 'kind', 'points', 'color', 'width'],
      properties: {id: elementId, tags:BOARD_TAGS_SCHEMA, kind: {const: 'stroke'}, pen:{enum:PEN_TYPES}, points: {type: 'array', minItems: 1, maxItems: 2048,
        items: {type: 'array', minItems: 2, maxItems: 3, items: {type: 'number', minimum: -100000, maximum: 100000}}},
        color: {type: 'string', pattern: COLOR.source}, width: {type: 'number', exclusiveMinimum: 0, maximum: 100}, parentId: elementId}},
    {type: 'object', additionalProperties: false, required: ['id', 'kind', 'from', 'to'],
      properties: {id: elementId, tags:BOARD_TAGS_SCHEMA, kind: {const: 'edge'}, from: elementId, to: elementId,
        label: {type: 'string', maxLength: VISUAL_BOARD_LIMITS.edgeLabel}, stroke: {type: 'string', pattern: COLOR.source}, ...textFields,
        ...Object.fromEntries(Object.entries(edgeChoices).map(([key, values]) => [key, {type: 'string', enum: values}])),
        bend: {oneOf: [edgePoint, {type: 'null'}]},
        waypoints: {type: 'array', maxItems: EDGE_WAYPOINT_LIMIT, items: edgePoint},
        curveControls: {oneOf: [{type: 'array', minItems: 2, maxItems: 2, items: edgePoint}, {type: 'array', minItems: 5, maxItems: 5, items: edgePoint}, {type: 'null'}]}}},
    {...boardElement(['id','kind','x','y','w','h','url']), properties: {...boardElement().properties, kind: {const:'videoLink'},
      url: {type:'string', maxLength:VIDEO_URL_LIMIT, description:'HTTP(S) 视频直链、哔哩哔哩、YouTube 或 Vimeo 视频地址'}}},
  ]}}}};
