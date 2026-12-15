import {esc,icon,dateText} from './wiki-ui.js';

export function interactivePages(project,type){
 return project.pages.filter(page=>!page.archived&&page.blocks.some(block=>block.type===type&&!block.unconfigured)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
}
export function renderInteractivePages(project,type,{editable=false}={}){
 const name=type==='plot'?'函数绘图':'渲染预览',pages=interactivePages(project,type);
 return `<div class="search-wrap interactive-collection"><div class="collection-heading"><h1>${name}</h1>${editable?`<button class="button primary" data-action="new-${type}">${icon('plus',15)} 新建${name}</button>`:''}</div><div class="recent-list">${pages.map(page=>`<button class="recent-row" data-open-page="${esc(page.id)}"><span class="page-emoji">${icon(type==='plot'?'chart':'code',22)}</span><span><strong>${esc(page.title)}</strong>${page.summary?`<small>${esc(page.summary)}</small>`:''}</span><time>${dateText(page.updatedAt)}</time></button>`).join('')||`<p class="outline-empty">暂无${name}</p>`}</div></div>`;
}
