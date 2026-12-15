/** Leaf module: workbook schemas can import this before any formula evaluator. */
export const SMART_TABLE_LIMITS = Object.freeze({ tables: 24, fields: 100, options: 100, title: 120, rows: 5000, columns: 100, text: 32767 });
export const SMART_TABLE_FIELD_TYPES = Object.freeze(['text', 'number', 'date', 'checkbox', 'status']);
export const SMART_TABLE_VIEW_TYPES = Object.freeze(['grid', 'kanban', 'calendar', 'gantt']);
const idSchema = { type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9_-]+$' };
const titleSchema = { type: 'string', minLength: 1, maxLength: SMART_TABLE_LIMITS.title };
export const SMART_TABLE_SCHEMA = Object.freeze({
  type: 'object', additionalProperties: false, required: ['id', 'title', 'source', 'fields'],
  properties: {
    id: idSchema, title: titleSchema, nativeTableId: idSchema,
    source: {
      type: 'object', additionalProperties: false, required: ['sheetId', 'range'],
      properties: { sheetId: idSchema, range: { type: 'string', minLength: 2, maxLength: 32 } },
    },
    fields: {
      type: 'array', minItems: 1, maxItems: SMART_TABLE_LIMITS.fields,
      items: {
        type: 'object', additionalProperties: false, required: ['id', 'title', 'column', 'type'],
        properties: {
          id: idSchema, title: titleSchema, column: { type: 'integer', minimum: 0, maximum: 99 }, nativeColumnId: idSchema,
          type: { enum: SMART_TABLE_FIELD_TYPES }, required: { type: 'boolean' },
          options: { type: 'array', minItems: 1, maxItems: SMART_TABLE_LIMITS.options, uniqueItems: true, items: titleSchema },
        },
      },
    },
  },
});
