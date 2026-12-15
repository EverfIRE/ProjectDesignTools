export const SMART_SIGNATURE_FORMAT = 'wenshu-signature';
export const SMART_SIGNATURE_WIDTH = 1000;
export const SMART_SIGNATURE_HEIGHT = 400;
export const SMART_SIGNATURE_MAX_STROKES = 32;
export const SMART_SIGNATURE_MAX_POINTS = 512;

export function isSmartSignature(value) {
  return value != null && typeof value === 'object' && value.format === SMART_SIGNATURE_FORMAT && Array.isArray(value.strokes);
}

export function normalizeSmartSignature(value, path = '签名') {
  if (value == null) return null;
  if (!isSmartSignature(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
    || Object.keys(value).some(key => !['format', 'strokes'].includes(key))) throw new Error(`${path}: 签名格式无效`);
  if (!value.strokes.length || value.strokes.length > SMART_SIGNATURE_MAX_STROKES) throw new Error(`${path}: 签名笔画数量超出范围`);
  let points = 0;
  const strokes = value.strokes.map(stroke => {
    if (!Array.isArray(stroke) || !stroke.length || (points += stroke.length) > SMART_SIGNATURE_MAX_POINTS) {
      throw new Error(`${path}: 签名笔迹点数量超出范围`);
    }
    return stroke.map(point => {
      if (!Array.isArray(point) || point.length !== 2 || !Number.isInteger(point[0]) || !Number.isInteger(point[1])
        || point[0] < 0 || point[0] > SMART_SIGNATURE_WIDTH || point[1] < 0 || point[1] > SMART_SIGNATURE_HEIGHT) {
        throw new Error(`${path}: 签名坐标无效`);
      }
      return [point[0], point[1]];
    });
  });
  return { format: SMART_SIGNATURE_FORMAT, strokes };
}

export const SMART_SIGNATURE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['format', 'strokes'], properties: {
    format: { const: SMART_SIGNATURE_FORMAT },
    strokes: { type: 'array', minItems: 1, maxItems: SMART_SIGNATURE_MAX_STROKES, items: {
      type: 'array', minItems: 1, maxItems: SMART_SIGNATURE_MAX_POINTS, items: {
        type: 'array', minItems: 2, maxItems: 2, prefixItems: [
          { type: 'integer', minimum: 0, maximum: SMART_SIGNATURE_WIDTH },
          { type: 'integer', minimum: 0, maximum: SMART_SIGNATURE_HEIGHT },
        ],
      },
    } },
  },
};
