export const DXF_MAX_BYTES = 10 * 1024 * 1024;
const maxGroups = 500_000;
const maxEntities = 15_000;
const maxVertices = 60_000;
const maxBlockDepth = 24;
const coordinateLimit = 1e12;
const tau = 2 * Math.PI;
const formatError = 'DXF 文件格式无效或使用了不支持的编码。';
const drawingTooComplex = 'DXF 图形超出预览范围，请下载原件。';
const codePages = Object.freeze({
  ANSI_1250: 'windows-1250', ANSI_1251: 'windows-1251', ANSI_1252: 'windows-1252',
  ANSI_932: 'shift_jis', ANSI_936: 'gbk', ANSI_949: 'euc-kr', ANSI_950: 'big5',
});
const binarySignature = new TextEncoder().encode('AutoCAD Binary DXF\r\n\u001a\0');
// Binary DXF uses a value encoding determined entirely by the group code.
const binaryTypes = [];
for (const [type, ranges] of Object.entries({
  text: [[0, 9], [100, 102], [105, 105], [300, 309], [320, 369], [390, 399],
    [410, 419], [430, 439], [470, 481], [1000, 1003], [1005, 1005]],
  double: [[10, 59], [110, 149], [210, 239], [460, 469], [1010, 1059]],
  short: [[60, 79], [170, 179], [270, 289], [370, 389], [400, 409], [1060, 1070]],
  long: [[90, 99], [420, 429], [440, 459], [1071, 1071]],
  int64: [[160, 169]],
  boolean: [[290, 299]],
  chunk: [[310, 319], [1004, 1004]],
})) {
  for (const [first, last] of ranges) {
    for (let code = first; code <= last; code++) binaryTypes[code] = type;
  }
}

const controlCharacters = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u;
const legacyDecoder = page => new TextDecoder(Object.hasOwn(codePages, page) ? codePages[page] : 'windows-1252');

function decodeDrawing(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch {
    const head = new TextDecoder().decode(bytes.subarray(0, 16_384));
    const page = /\$DWGCODEPAGE[\t ]*\r?\n[\t ]*3[\t ]*\r?\n(ANSI_\d+)/u.exec(head)?.[1];
    return legacyDecoder(page).decode(bytes);
  }
}

// Text DXF stores a group code and a value on two consecutive lines.
function textGroups(bytes) {
  const text = decodeDrawing(bytes);
  if (controlCharacters.test(text)) throw Error(formatError);
  const lines = /([^\r\n]*)(?:\r\n|\r|\n|$)/gy;
  function readGroup() {
    const codeLine = lines.exec(text), valueLine = lines.exec(text);
    const code = codeLine?.[1].trim();
    if (!valueLine || !/^\d{1,4}$/u.test(code ?? '') || valueLine[1].length > 4096) throw Error(formatError);
    return [Number(code), valueLine[1]];
  }
  return { readGroup, atEnd: () => !text.slice(lines.lastIndex).trim() };
}

function binaryGroups(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = binarySignature.length, decoder = legacyDecoder(), headerVariable, utf8 = false;
  // The first group is 0 ("SECTION"). Its second byte is NUL only in the
  // two-byte group-code format introduced in AutoCAD R13.
  if (bytes[offset] !== 0 || ![0, 83].includes(bytes[offset + 1])) throw Error(formatError);
  const wideCodes = bytes[offset + 1] === 0;
  function take(length) {
    const start = offset;
    offset += length;
    if (offset > bytes.length) throw Error(formatError);
    return start;
  }
  function readValue(code) {
    switch (binaryTypes[code]) {
      case 'text': {
        const end = bytes.indexOf(0, offset);
        if (end < 0 || end - offset > 4096 * 4) throw Error(formatError);
        const value = decoder.decode(bytes.subarray(offset, end));
        offset = end + 1;
        if (value.length > 4096 || controlCharacters.test(value)) throw Error(formatError);
        return value;
      }
      case 'double': {
        const value = data.getFloat64(take(8), true);
        if (!Number.isFinite(value)) throw Error(formatError);
        return String(value);
      }
      case 'short': return String(data.getInt16(take(2), true));
      case 'long': return String(data.getInt32(take(4), true));
      case 'int64': return String(data.getBigInt64(take(8), true));
      case 'boolean': {
        const value = data.getUint8(take(1));
        if (value > 1) throw Error(formatError);
        return String(value);
      }
      case 'chunk':
        take(data.getUint8(take(1)));
        return '';
      default: throw Error(formatError);
    }
  }
  function readGroup(section) {
    const first = wideCodes ? data.getUint16(take(2), true) : data.getUint8(take(1));
    const code = !wideCodes && first === 255 ? data.getUint16(take(2), true) : first;
    const value = readValue(code);
    if (section === 'HEADER') {
      if (headerVariable === '$ACADVER' && code === 1 && /^AC\d{4}$/u.test(value)) {
        utf8 = value >= 'AC1021';
        if (utf8) decoder = new TextDecoder('utf-8', { fatal: true });
      }
      if (headerVariable === '$DWGCODEPAGE' && code === 3 && !utf8) decoder = legacyDecoder(value);
      headerVariable = code === 9 ? value : undefined;
    }
    return [code, value];
  }
  return { readGroup, atEnd: () => offset === bytes.length };
}

function visitDrawing(bytes, visitor, signal) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > DXF_MAX_BYTES) throw Error(formatError);
  const binary = binarySignature.every((value, index) => bytes[index] === value);
  const { readGroup, atEnd } = binary ? binaryGroups(bytes) : textGroups(bytes);
  let section, hasEntities = false, record, fields;
  function endRecord() {
    if (record) visitor(section, record, fields);
    record = undefined;
  }
  for (let groups = 0; groups < maxGroups; groups++) {
    if (groups % 1024 === 0) signal?.throwIfAborted();
    const [code, value] = readGroup(section);
    if (code === 999) continue;
    const keyword = code === 0 ? value.trim() : '';
    if (!section) {
      if (keyword === 'EOF' && hasEntities && atEnd()) return;
      if (keyword !== 'SECTION') throw Error(formatError);
      const [nameCode, name] = readGroup();
      section = name.trim();
      if (nameCode !== 2 || !/^[A-Z][A-Z\d_]{0,31}$/u.test(section)) throw Error(formatError);
      if (section === 'ENTITIES') {
        if (hasEntities) throw Error(formatError);
        hasEntities = true;
      }
      continue;
    }
    if (keyword === 'SECTION' || keyword === 'EOF') throw Error(formatError);
    if (keyword === 'ENDSEC') {
      endRecord();
      section = undefined;
    } else if (visitor && ['ENTITIES', 'TABLES', 'BLOCKS'].includes(section)) {
      if (keyword) {
        endRecord();
        record = keyword;
        fields = [];
      } else if (record) fields.push([code, value]);
    }
  }
  throw Error(formatError);
}

export function isDxf(bytes) {
  try { visitDrawing(bytes); return true; }
  catch { return false; }
}

const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;
const number = (fields, code, fallback = NaN) => {
  const raw = fields.get(code)?.trim();
  if (raw === undefined) return fallback;
  const parsed = numeric.test(raw) ? Number(raw) : NaN;
  return Math.abs(parsed) <= coordinateLimit ? parsed : NaN;
};
const point = (fields, offset = 0) => [number(fields, 10 + offset), number(fields, 20 + offset)];
const goodPoint = position => position.every(value => Number.isFinite(value) && Math.abs(value) <= coordinateLimit);
const turn = angle => (angle % tau + tau) % tau;
const polar = ([x, y], radius, angle) => [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
const coordinates = ([x, y]) => `${x} ${-y}`;
const move = position => 'M ' + coordinates(position);
const line = position => ' L ' + coordinates(position);

function arcSegment(center, radius, start, sweep, from = polar(center, radius, start), to = polar(center, radius, start + sweep)) {
  const span = Math.abs(sweep);
  if (!(radius > 0) || !(span > 0) || !goodPoint(center)) return null;
  const bounds = [from, to];
  for (const angle of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
    const distance = sweep > 0 ? turn(angle - start) : turn(start - angle);
    if (distance < span) bounds.push(polar(center, radius, angle));
  }
  return bounds.every(goodPoint) && {
    path: ` A ${radius} ${radius} 0 ${Number(span > Math.PI)} ${Number(sweep < 0)} ${coordinates(to)}`,
    bounds,
  };
}

function polyline(vertices, closed) {
  if (vertices.length < 2 || vertices.some(vertex => !goodPoint(vertex.position) || !Number.isFinite(vertex.bulge))) return null;
  let path = move(vertices[0].position);
  const bounds = vertices.map(vertex => vertex.position);
  const segments = closed ? vertices.length : vertices.length - 1;
  for (let index = 0; index < segments; index++) {
    const { position: from, bulge } = vertices[index], { position: to } = vertices[(index + 1) % vertices.length];
    const dx = to[0] - from[0], dy = to[1] - from[1];
    if (Math.abs(bulge) < 1e-10 || dx === 0 && dy === 0) {
      path += line(to);
      continue;
    }
    // Bulge is tan(sweep / 4). The center lies on the chord's perpendicular bisector.
    const distance = (1 - bulge ** 2) / (4 * bulge);
    const center = [(from[0] + to[0]) / 2 - dy * distance, (from[1] + to[1]) / 2 + dx * distance];
    const radius = Math.hypot(from[0] - center[0], from[1] - center[1]);
    const arc = arcSegment(center, radius, Math.atan2(from[1] - center[1], from[0] - center[0]), 4 * Math.atan(bulge), from, to);
    if (!arc) return null;
    bounds.push(...arc.bounds);
    path += arc.path;
  }
  return { kind: 'path', path: path + (closed ? ' Z' : ''), bounds };
}

function lightPolyline(pairs, fields) {
  const vertices = [];
  let vertex;
  for (const pair of pairs) {
    if (pair[0] === 10) {
      vertex = new Map();
      vertices.push(vertex);
    }
    if (vertex && [10, 20, 42].includes(pair[0])) vertex.set(...pair);
  }
  if (number(fields, 90) !== vertices.length) return null;
  return polyline(vertices.map(data => ({ position: point(data), bulge: number(data, 42, 0) })), Boolean(number(fields, 70, 0) & 1));
}

const defaultPlane = fields => number(fields, 210, 0) === 0 && number(fields, 220, 0) === 0 && number(fields, 230, 1) === 1;

function readShape(type, fields, pairs) {
  if (!defaultPlane(fields)) return null;
  if (type === 'LWPOLYLINE') return lightPolyline(pairs, fields);
  const at = point(fields);
  if (!goodPoint(at)) return null;
  if (type === 'LINE') {
    const to = point(fields, 1);
    return goodPoint(to) && { kind: 'line', from: at, to, bounds: [at, to] };
  }
  if (type === 'CIRCLE' || type === 'ARC') {
    const radius = number(fields, 40);
    if (!(radius > 0)) return null;
    const bounds = [[at[0] - radius, at[1] - radius], [at[0] + radius, at[1] + radius]];
    if (type === 'CIRCLE') return bounds.every(goodPoint) && { kind: 'circle', at, radius, bounds };
    const start = number(fields, 50) * Math.PI / 180, end = number(fields, 51) * Math.PI / 180;
    const from = polar(at, radius, start);
    const arc = arcSegment(at, radius, start, turn(end - start), from);
    return arc && { kind: 'path', path: move(from) + arc.path, bounds: arc.bounds };
  }
  if (type === 'TEXT' && number(fields, 72, 0) === 0 && number(fields, 73, 0) === 0) {
    const label = fields.get(1)?.replace(/\\U\+([\da-fA-F]{4})/gu, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    const size = number(fields, 40), rotation = number(fields, 50, 0);
    if (!label || !(size > 0) || !Number.isFinite(rotation)) return null;
    // Estimate text bounds from its baseline, using the same angle as the label.
    const angle = rotation * Math.PI / 180;
    const above = polar(at, size, angle + Math.PI / 2);
    const width = size * Array.from(label).length;
    const bounds = [at, above, polar(at, width, angle), polar(above, width, angle)];
    return bounds.every(goodPoint) && { kind: 'text', at, size, rotation, label, bounds };
  }
  return null;
}

const blockName = fields => fields.get(2)?.trim().toUpperCase();
const emptyBox = () => [Infinity, Infinity, -Infinity, -Infinity];
const identity = [1, 0, 0, 1, 0, 0];

function extendBounds(box, points) {
  for (const [x, y] of points) {
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  }
  return box;
}

function transformPoint([a, b, c, d, x, y], [u, v]) {
  return [a * u + c * v + x, b * u + d * v + y];
}

function combineMatrices(outer, [a, b, c, d, x, y]) {
  const [u, v, w, z] = outer;
  return [u * a + w * b, v * a + z * b, u * c + w * d, v * c + z * d, ...transformPoint(outer, [x, y])];
}

function readDrawingRecords(bytes, signal) {
  const layers = new Map(), blocks = new Map(), model = [];
  let block, count = 0;
  visitDrawing(bytes, (section, type, pairs) => {
    const fields = new Map(pairs);
    if (section === 'TABLES') {
      if (type === 'LAYER') {
        const layer = fields.get(2)?.trim();
        if (layer) layers.set(layer.toUpperCase(), {
          off: number(fields, 62, 7) < 0,
          frozen: Boolean(number(fields, 70, 0) & 1),
        });
      }
      return;
    }
    if (++count > maxEntities) throw Error(drawingTooComplex);
    if (section === 'BLOCKS') {
      if (type === 'BLOCK') {
        const flags = number(fields, 70, 0);
        const base = [number(fields, 10, 0), number(fields, 20, 0)];
        block = { name: blockName(fields), base, entities: [], local: Number.isInteger(flags) && !(flags & 124)
          && !fields.get(1)?.trim() && goodPoint(base) };
      } else if (type === 'ENDBLK') {
        if (block?.name) blocks.set(block.name, blocks.has(block.name) ? null : block);
        block = undefined;
      } else if (block?.local) {
        block.entities.push({ type, fields, pairs });
      }
      return;
    }
    model.push({ type, fields, pairs });
  }, signal);
  return { layers, blocks, model };
}

function readInsert(fields) {
  const at = point(fields), scale = [number(fields, 41, 1), number(fields, 42, 1)];
  const angle = number(fields, 50, 0) * Math.PI / 180;
  const columns = number(fields, 70, 1), rows = number(fields, 71, 1);
  const spacing = [number(fields, 44, 0), number(fields, 45, 0)];
  if (!defaultPlane(fields) || !goodPoint(at) || !goodPoint(scale) || scale.includes(0) || !Number.isFinite(angle)
    || !goodPoint(spacing) || ![columns, rows].every(count => Number.isInteger(count) && count > 0)) return null;
  return { at, scale, angle, columns: spacing[0] === 0 ? 1 : columns, rows: spacing[1] === 0 ? 1 : rows, spacing };
}

export function readDxf(bytes, { signal } = {}) {
  const { layers, blocks, model } = readDrawingRecords(bytes, signal);
  const shapes = [], box = emptyBox(), ancestors = new Set();
  let skipped = 0, vertices = 0, visits = 0;

  function spendVisit() {
    if (++visits > maxEntities) throw Error(drawingTooComplex);
    if (visits % 256 === 0) signal?.throwIfAborted();
  }

  function store(shape, matrix, vertexCount = 0) {
    vertices += vertexCount;
    if (vertices > maxVertices) throw Error(drawingTooComplex);
    if (!shape) { skipped++; return; }
    const { bounds, ...drawing } = shape;
    if (matrix === identity) {
      extendBounds(box, bounds);
    } else {
      let extent = bounds;
      if (shape.kind === 'path' || shape.kind === 'circle') {
        // The transformed local box encloses curved geometry under nonuniform or mirrored scales.
        const [left, bottom, right, top] = extendBounds(emptyBox(), bounds);
        extent = [[left, bottom], [left, top], [right, bottom], [right, top]];
      }
      const transformed = extent.map(position => transformPoint(matrix, position));
      if (!transformed.every(goodPoint)) { skipped++; return; }
      extendBounds(box, transformed);
      drawing.matrix = matrix;
    }
    shapes.push(drawing);
  }

  function drawInsert(fields, layer, matrix) {
    const definition = blocks.get(blockName(fields));
    const insert = readInsert(fields);
    if (!definition?.local || !insert || ancestors.has(definition) || ancestors.size >= maxBlockDepth) {
      skipped++;
      return;
    }
    const { at: [x, y], scale: [sx, sy], angle, columns, rows, spacing: [dx, dy] } = insert;
    if (columns * rows > maxEntities - visits) throw Error(drawingTooComplex);
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const [a, b, c, d] = [cos * sx, sin * sx, -sin * sy, cos * sy];
    const [baseX, baseY] = definition.base;
    const originX = x - a * baseX - c * baseY, originY = y - b * baseX - d * baseY;
    ancestors.add(definition);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        spendVisit();
        // Array spacing is rotated with the insert without scaling it by the block factors.
        const tx = originX + cos * dx * column - sin * dy * row;
        const ty = originY + sin * dx * column + cos * dy * row;
        const transform = combineMatrices(matrix, [a, b, c, d, tx, ty]);
        if (goodPoint(transform)) drawEntities(definition.entities, layer, transform);
        else skipped++;
      }
    }
    ancestors.delete(definition);
  }

  function drawEntities(entities, parentLayer, matrix) {
    for (let index = 0; index < entities.length; index++) {
      spendVisit();
      const entity = entities[index];
      const { type, fields, pairs } = entity;
      const ownLayer = fields.get(8)?.trim().toUpperCase() || '0';
      const layer = ownLayer === '0' ? parentLayer : ownLayer;
      const layerState = layers.get(layer);
      const inModel = ancestors.size > 0 || number(fields, 67, 0) !== 1 && (!fields.has(410) || fields.get(410).trim().toUpperCase() === 'MODEL');
      const visible = inModel && number(fields, 60, 0) === 0 && !layerState?.frozen;
      if (type === 'POLYLINE') {
        const first = index + 1;
        if (entity.lastVertex === undefined) {
          while (entities[index + 1]?.type === 'VERTEX') index++;
          entity.lastVertex = index;
        }
        index = entity.lastVertex;
        const vertexCount = index + 1 - first;
        const ended = entities[index + 1]?.type === 'SEQEND';
        if (ended) index++;
        if (visible && !layerState?.off) {
          if (!Object.hasOwn(entity, 'shape')) {
            const flags = number(fields, 70, 0);
            entity.shape = ended && defaultPlane(fields) && !(flags & 126)
              && polyline(entities.slice(first, first + vertexCount).map(({ fields: vertex }) => ({
                position: point(vertex), bulge: number(vertex, 42, 0),
              })), Boolean(flags & 1));
          }
          store(entity.shape, matrix, vertexCount);
        }
      } else if (visible && type === 'INSERT') {
        // An off layer hides primitives on that layer. An insert may contain other visible layers.
        drawInsert(fields, layer, matrix);
      } else if (visible && !layerState?.off && type !== 'SEQEND') {
        if (!Object.hasOwn(entity, 'shape')) {
          entity.vertexCount = type === 'LWPOLYLINE' ? pairs.reduce((count, [code]) => count + Number(code === 10), 0) : 0;
          if (entity.vertexCount > maxVertices) throw Error(drawingTooComplex);
          entity.shape = readShape(type, fields, pairs);
        }
        store(entity.shape, matrix, entity.vertexCount);
      }
    }
  }

  drawEntities(model, '0', identity);
  if (!shapes.length) throw Error('图纸没有可预览的二维图元，请下载原件。');
  return { shapes, bounds: box, skipped };
}
