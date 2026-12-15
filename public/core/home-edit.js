import { RESOURCE_PAYLOAD_FIELDS } from './resources.js';
import { normalizeWorkbook } from './spreadsheet.js';
import { normalizeSmartDocument } from './smart-document.js';
import { normalizePlot } from './plot.js';
import { normalizeExtensionResource } from './extension-resource.js';
import { createDefaultHome, createHomeModule } from './home.js';
import { createBlock, RESOURCE_BLOCK_TYPES } from './wiki.js';
import { BLOCK_TYPES } from './block-types.js';

export const CORE_TYPES = new Set(['search', 'pages', 'recent', 'tags']);
export const homeModuleCanRemove = module => !CORE_TYPES.has(module.type);
export const MODULE_TYPES = {
  featured: { title: '精选页面', icon: 'star' },
  search: { title: '搜索', icon: 'search' },
  pages: { title: '页面入口', icon: 'grid' },
  recent: { title: '最近更新', icon: 'clock' },
  tags: { title: '标签', icon: 'tag' },
  graphs: { title: '图表入口', icon: 'nodes' },
  content: { title: '内容', icon: 'text' },
};
const CONTENT_TYPES = new Set(BLOCK_TYPES.map(item => item.type));
const MODULE_FIELDS = new Set(['title', 'span', 'height', 'limit', 'pageId', 'pageIds']);
const BLOCK_FIELDS = new Set(['workbook','smartTable','plot','extension','content','caption','url','assetId','alt',
  'docId','pageId','resourceId','viewId','unconfigured','tone','language','level']);
const payloadReaders = new Map([['workbook',normalizeWorkbook],['smartTable',normalizeSmartDocument],
  ['plot',normalizePlot],['extension',normalizeExtensionResource]]);
const clone = value => structuredClone(value);
const limitFor = value => Math.max(1, Math.min(24, Math.floor(Number(value) || 1)));

export function applyHomeEdit(home, edit, project) {
  const next = clone(home || createDefaultHome());
  if (edit.kind === 'title') {
    next.title = String(edit.value ?? '').slice(0, 160);
    return next;
  }
  if (edit.kind === 'add') {
    if (next.modules.length >= 40) throw new Error('首页最多保留 40 个模块。');
    if (!Object.hasOwn(MODULE_TYPES, edit.type)) throw new Error('不支持的模块类型。');
    if (CORE_TYPES.has(edit.type)) throw new Error('基础模块已存在，不能重复添加。');
    const blockType=CONTENT_TYPES.has(edit.blockType)?edit.blockType:'markdown';
    const options = edit.type === 'content'
      ? { title: '', block: createBlock(blockType,RESOURCE_BLOCK_TYPES.includes(blockType)?{unconfigured:true}:{}) }
      : {};
    next.modules.push(createHomeModule(edit.type, options));
    return next;
  }
  const index = next.modules.findIndex(item => item.id === edit.id);
  if (index < 0) throw new Error('未找到要编辑的首页模块。');
  const item = next.modules[index];
  if (edit.kind === 'remove') {
    if (CORE_TYPES.has(item.type)) throw new Error('基础模块不能删除。');
    next.modules.splice(index, 1);
  } else if (edit.kind === 'move') {
    const destination = Math.max(0, Math.min(next.modules.length - 1, Math.trunc(Number(edit.toIndex))));
    if (!Number.isFinite(destination)) throw new Error('无效的模块位置。');
    next.modules.splice(index, 1);
    next.modules.splice(destination, 0, item);
  } else if (edit.kind === 'module') {
    for (const [field, value] of Object.entries(edit.patch || {})) {
      if (!MODULE_FIELDS.has(field)) continue;
      if (field === 'span') {
        if (!Number.isInteger(Number(value)) || Number(value)<1 || Number(value)>12) throw new Error('模块宽度应为 1 到 12 列。');
        item.span = Number(value);
      } else if (field === 'height') {
        if(value===null||value==='')delete item.height;
        else {const height=Number(value);if(!Number.isInteger(height)||height<32||height>2400)throw new Error('模块高度应为 32 到 2400 像素。');item.height=height;}
      } else if (field === 'limit') item.limit = limitFor(value);
      else if (field === 'pageIds') {
        if (!Array.isArray(value) || value.length > 24) throw new Error('每个模块最多选择 24 个页面。');
        item.pageIds = [...new Set(value.map(String))];
      } else item[field] = String(value ?? '').slice(0, field === 'title' ? 160 : 64);
    }
  } else if (edit.kind === 'block') {
    if (item.type !== 'content' || !item.block) throw new Error('这个模块没有可编辑内容。');
    const patch = edit.patch || {};
    const payload = RESOURCE_PAYLOAD_FIELDS[item.block.type] ?? [];
    const sourceField = item.block.type === 'diagram' ? 'docId' : payload[0];
    const rebind = patch.resourceId && patch.resourceId !== item.block.resourceId;
    if (rebind) {
      if (!payload.length) throw new Error('此内容块不能绑定资料。');
      if (payload.some(key => Object.hasOwn(patch,key))) throw new Error('请先更换引用，再单独修改资料内容。');
      // The old source may be hydrated in a browser draft. Do not carry it
      // into the new reference or accidentally write it to the destination.
      for (const key of payload) delete item.block[key];
      delete item.block.viewId;
      if (project) {
        const source = project.resources?.find(resource => resource.id === patch.resourceId);
        if (!source || source.type !== item.block.type) throw new Error('引用资料不存在或类型不一致。');
        for (const key of payload) item.block[key] = clone(source[key]);
      }
    }
    if (item.block.unconfigured && (patch.resourceId || (sourceField && patch[sourceField]))) delete item.block.unconfigured;
    if (Object.hasOwn(patch, 'url') && patch.url !== item.block.url && !Object.hasOwn(patch, 'assetId')) item.block.assetId = '';
    for (const [field, value] of Object.entries(patch)) {
      if (!BLOCK_FIELDS.has(field)) continue;
      if (field === 'unconfigured') {
        if (value === true) item.block.unconfigured = true;
        else delete item.block.unconfigured;
      } else if (payloadReaders.has(field)) item.block[field] = payloadReaders.get(field)(value);
      else item.block[field] = field === 'level' ? (Number(value) === 3 ? 3 : 2) : String(value ?? '');
    }
    if (patch.viewId) {
      const {workbook,smartTable,type} = item.block;
      const views = type === 'spreadsheet' ? workbook?.extensions?.views :
        type === 'smartTable' ? smartTable?.tables.find(table=>table.id === smartTable.activeTableId)?.views : null;
      if (!views?.some(view => view.id === patch.viewId)) throw new Error('指定的表格视图不存在。');
    }
  } else throw new Error('不支持的首页编辑操作。');
  return next;
}
