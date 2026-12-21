import {APP_VERSION} from './core/app-version.js';
import {renderPageIcon} from './page-icon.js';
import {listChildren,getBreadcrumbs} from './core/wiki.js';
import {esc,icon} from './wiki-ui.js';

export function renderWikiSidebar(p,{route='home',pageId='',documentId='',surface='wiki',collapsed=new Set(),editable=false,shared=false,bookmarkCount=0,pageMenu=editable,canMove=()=>editable,canManagePages=editable}={}){
 const active=name=>route===name?'active':'';
 const pagesOpen=!collapsed.has('section:pages');
 const creationMenu=editable?`<details class="page-create-types">
  <summary class="icon-btn" title="新建页面" aria-label="新建页面">${icon('plus',14)}</summary>
  <div class="page-create-types__menu">
   <button type="button" data-action="new-page">新建页面</button>
   <button type="button" data-action="new-spreadsheet-page">新建表格</button>
   <button type="button" data-action="new-smart-table-page">新建智能表格</button>
   <button type="button" data-action="new-board-page">⬡ 视觉白板</button>
  </div>
 </details>`:'';
 const roots=listChildren(p);const tree=(page,depth=0)=>{
  const children=listChildren(p,page.id),open=!collapsed.has(page.id);
  return `<div class="tree-row ${pageId===page.id?'active':''}" data-tree-page="${esc(page.id)}" data-depth="${depth}" style="padding-left:${depth*14+1}px" ${canMove(page.id)?'draggable="true"':''}><button class="tree-toggle ${open?'open':''}" data-toggle-page="${esc(page.id)}" aria-label="${open?'折叠':'展开'}${esc(page.title)}" ${children.length?'':'disabled'}>${children.length?icon('chevron',11):''}</button><button class="tree-label" data-open-page="${esc(page.id)}"><span class="tree-emoji">${renderPageIcon(page.icon)}</span><span>${esc(page.title)}</span></button>${pageMenu?`<button class="tree-more icon-btn" data-page-menu="${esc(page.id)}" title="页面选项" aria-label="${esc(page.title)}选项">${icon('more',13)}</button>`:''}</div>${children.length&&open?children.map(c=>tree(c,depth+1)).join(''):''}`;
 };
 return `<a class="brand" href="#/home" aria-label="络简项目首页"><span class="brand-mark"><i></i><i></i><i></i><i></i></span><span class="brand-title">络简</span><span class="version">${APP_VERSION}</span></a><button class="workspace-switch" data-action="workspace"><span class="workspace-avatar">${icon('book',17)}</span><span><strong id="workspace-name">${esc(p.name)}</strong><small id="workspace-desc">${shared?'服务器工程':'本地工程'}</small></span>${icon('down',12)}</button><nav class="main-nav" aria-label="工作空间"><button class="nav-item ${active('home')}" data-action="home">${icon('home',16)}项目首页</button><button class="nav-item ${active('search')}" data-action="search-page">${icon('search',16)}搜索资料 <span class="nav-count">⌘ K</span></button><button class="nav-item ${active('bookmarks')}" data-action="bookmarks">${icon('star',16)}我的收藏 <span class="nav-count">${bookmarkCount||''}</span></button><button class="nav-item ${active('recent')}" data-action="recent">${icon('clock',16)}最近阅读</button><button class="nav-item ${active('archives')}" data-action="archives">${icon('archive',16)}文档归档 <span class="nav-count">${p.pages.filter(x=>x.vault).length||''}</span></button></nav><div class="nav-section"><button class="tree-section-toggle" data-tree-section="pages" aria-expanded="${pagesOpen}" aria-controls="project-pages-tree">${icon(pagesOpen?'down':'chevron',12)}项目页面 <span class="nav-count">${p.pages.filter(x=>!x.archived).length}</span></button>${creationMenu}</div><nav id="project-pages-tree" class="tree" aria-label="项目页面" ${pagesOpen?'':'hidden'}>${roots.map(p=>tree(p)).join('')||'<p class="sort-note">暂无页面</p>'}${canManagePages?'<div data-page-root>移到顶层</div>':''}</nav>${canManagePages?`<button class="nav-item ${active('trash')}" data-action="trash">${icon('trash',15)}回收站 <span class="nav-count">${p.pages.filter(x=>x.archived&&!x.vault).length||''}</span></button>`:''}<a class="nav-item theme-entry" href="/theme.html" title="主题色系">${icon('settings',16)}主题色系</a><div class="sidebar-bottom" id="sidebar-bottom"></div>`.replaceAll('project-pages-tree',surface==='graph'?'graph-page-list':'project-pages-tree');
}

export function renderWikiTopbar(project,{route='home',pageId='',mode='read',access='authenticate',shared=false,role='reader',title=''}={}){
 const p=project?.pages.find(page=>page.id===pageId&&!page.archived),crumbs=p?getBreadcrumbs(project,p.id):[];
 const names={home:'项目首页',search:'搜索资料',bookmarks:'我的收藏',recent:'最近阅读',archives:'文档归档',trash:'回收站',plots:'函数绘图',webgl:'渲染预览'};
 const modes=p&&!['spreadsheet','smartTable','graph','board'].includes(p.kind)?`<div class="editor-mode" role="tablist" aria-label="页面模式"><button class="${mode==='read'?'active':''}" role="tab" aria-selected="${mode==='read'}" data-mode="read">${icon('eye',13)} 阅读</button><button class="${mode==='edit'&&access==='edit'?'active':''}" role="tab" aria-selected="${mode==='edit'&&access==='edit'}" data-action="edit-page" title="${access==='authenticate'?'使用编辑密码进入编辑模式':'编辑页面'}">${icon(access==='authenticate'?'lock':'edit',13)} 编辑</button></div>`:`<span class="role-pill">${shared?(role==='reader'?'只读访问':'服务器项目'):'本机项目'}</span>${p?`<button class="button quiet" data-page-menu="${esc(p.id)}">${icon('more',15)} 页面选项</button>`:''}`;
 return `<div class="top-breadcrumb"><button class="icon-btn menu-toggle" data-action="toggle-sidebar" aria-label="打开导航">${icon('menu',18)}</button>${icon('book',16)}<button data-action="home">工作空间</button>${crumbs.slice(0,-1).map(c=>`<span class="parent-crumb">/</span><button class="parent-crumb" data-open-page="${esc(c.id)}">${esc(c.title)}</button>`).join('')}<span>/</span><span class="current">${esc(p?.title||title||names[route]||names.home)}</span></div><div class="top-actions"><button class="top-search" data-action="search" aria-label="搜索项目">${icon('search',16)}<span>搜索项目</span><kbd>⌘ K</kbd></button>${modes}<button class="button outline" data-action="${shared?'share':'join-project'}">${icon(shared?'users':'lock',14)}<span class="share-text">${shared?'分享':'加入项目'}</span></button></div>`;
}
