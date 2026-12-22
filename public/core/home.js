/** Browser-compatible builders for the shared project home layout. */
import { makeId } from './graph.js';
import { createBlock } from './wiki.js';

export const HOME_MODULE_TITLES = Object.freeze({ featured: '精选页面', search: '搜索', pages: '页面入口', recent: '最近更新', tags: '标签', graphs: '图表入口', content: '内容' });

export function createHomeModule(type, options = {}) {
  const module = {
    id: options.id ?? makeId('home'), type, span: options.span ?? 12,
    ...(options.height !== undefined && options.height !== null ? {height: options.height} : {}),
    title: options.title ?? HOME_MODULE_TITLES[type] ?? '', limit: options.limit ?? 6,
    pageId: options.pageId ?? '', pageIds: [...(options.pageIds ?? [])],
  };
  if (type === 'content') module.block = createBlock(options.block?.type ?? 'markdown', options.block ?? {});
  return module;
}

export function createDefaultHome() {
  return {
    version: 1, title: '',
    // Stable IDs make repeated normalization of legacy projects deterministic.
    modules: ['featured', 'search', 'pages', 'recent', 'tags'].map(type => createHomeModule(type, {
      id: `home_${type}`, span: ['recent', 'tags'].includes(type) ? 6 : 12,
    })),
  };
}
