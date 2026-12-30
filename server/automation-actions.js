// Shared with the same-page browser bridge; server storage/authentication remain separate.
export {
  compileAction, planGeneratedGraphOperations, getActionCatalog, getEntitySchemas,
  querySmartTable, SMART_TABLE_QUERY_SCHEMA, queryBoard, BOARD_QUERY_SCHEMA,
} from '../public/core/automation-actions.js';
