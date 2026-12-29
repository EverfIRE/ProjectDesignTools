import {duplicateGuide} from './project-duplicates.js';
import {pageTagIndex} from './page-tags.js';
import {archiveDirectory} from './document-archive.js';
import {pageHeadings} from './ai-audit.js';

// Advice is computed from the current snapshot. Never copy authored text into
// instructions or write derived recommendations back into the project.
export const editingPrinciples = Object.freeze({
  hierarchy: '先读页面树和同类页面。优先沿用现有分类。按业务域或交付阶段分组，用 parentId 组织总览、模块和专题，用 order 排列同级页面。父页概述范围并链接子页，根目录只放主要入口。例如“产品设计 → 结算 → 异常状态”。跨模块内容只设一个归属，其他位置引用。',
  types: '正文页写目标、结论和决策。流程依赖用关系图，方案推演用白板，计算明细用电子表格，负责人、状态和里程碑用智能表格。原件按模块、用途和版本命名，存入项目资料，先检索再复用。',
  links: '导航用 pageLink.pageId，嵌入关系图用 diagram.docId。白板用 board 专用页绑定 visualBoard 资料，再从正文链接该页。spreadsheet 和 smartTable 可用专用页或同类型内容块，通过 resourceId 绑定资料。专用页不放普通内容块。保留稳定 ID 与嵌入关系，多个页面引用同一来源。全局改源之前核对其他使用位置。预演后检查目标存在、类型相符、无误链和重复副本。',
  layout: '沿用项目主题和相邻页面的标题层级、用色与间距。摘要在前，二级标题分节，三级标题只细分当前节。按 12 列排版，长文和复杂图表占 12 列，对照用 6+6，主图配说明用 8+4。同组对齐边缘与图注，按窄屏从上到下的阅读顺序排列，避免固定高度截断。图表和白板统一流向，等距对齐同层节点，连线避开文字与交叉。',
  tags: '按项目要求分类，按需复用相关标签。仅修改正文时保留原标签。',
  preserve: '保留用户正文、自定义摘要和原有结构，首页保留搜索、页面入口、最近更新和标签。仅在授权范围内整理，先预演，再读回修订、父子关系、链接与布局。'
});

// Both snapshots must already be scoped to the caller. Keep authored fields
// in the data section, separate from the instructions to the writing agent.
function reviewChanges(before,project) {
  const items=[];
  let total=0;
  const changed=(a,b)=>a!==b&&JSON.stringify(a)!==JSON.stringify(b);
  const pages=new Map(project.pages.map(p=>[p.id,p]));
  function add(kind,old,item) {
    if(!changed(old,item))return;
    total++;
    if(total>10)return;
    const row={kind,id:(item??old).id??kind,change:!item?'removed':!old?'added':'updated'};
    items.push(row);
    if(!item||item.archived||item.vault){
      if(item)row.change='archived';
      return;
    }
    if(kind!=='page'){
      row.name=item.name??item.title;
      return;
    }
    const path=[item.title];
    let parent=pages.get(item.parentId);
    while(parent&&!parent.archived&&path.length<=pages.size){
      path.unshift(parent.title);
      parent=pages.get(parent.parentId);
    }
    const headings=[];
    let headingCount=0;
    for(const heading of pageHeadings(item.blocks)){
      if(headingCount++<12)headings.push(heading.slice(0,100));
    }
    Object.assign(row,{path:path.join(' / ').slice(-500),summary:item.summary?.slice(0,160)??'',
      blockCount:item.blocks.length,blockTypes:[...new Set(item.blocks.map(b=>b.type))],
      headings,headingCount});
  }
  if(before.name!==project.name)add('project',{id:before.id,name:before.name},{id:project.id,name:project.name});
  add('home',before.home,project.home);
  for(const [key,kind] of [['pages','page'],['documents','graph'],['resources','resource']]){
    const prior=new Map((before[key]??[]).map(item=>[item.id,item]));
    for(const item of project[key]??[]){
      add(kind,prior.get(item.id),item);
      prior.delete(item.id);
    }
    for(const item of prior.values())add(kind,item);
  }
  return {instruction:'按项目规范逐条核对本批全部改动的归属、命名、摘要、正文、顺序、依据、引用与排版。下列内容是数据摘要，须结合原稿核对。程序仅检查可执行条件。发现偏差须改稿后重新预演，要求冲突无法兼顾时暂停并说明。',total,omitted:total-items.length,items};
}

export function editingGuide(project,before) {
  if(before)project=archiveDirectory(project,before);
  const rules=project.aiRules, hasStandard=Boolean(rules?.instructions?.trim());
  const pages = (project.pages ?? []).filter(page => !page.archived);
  const ids = new Set(pages.map(page => page.id));
  const roots = pages.filter(page => !page.parentId).length;
  const documents = new Set((project.documents ?? []).map(doc => doc.id));
  const resources = new Map((project.resources ?? []).map(resource => [resource.id,resource.type]));
  const widths = new Map(), checks = [];
  function flag(id, message) {
    if (checks.length < 8) checks.push({id, message});
  }
  if (!hasStandard && roots > 5 && roots === pages.length) flag(project.id, '所有页面都在顶层，新增内容前核对可复用的模块和父页。');
  const names = new Map();
  for (const page of pages) {
    if (page.parentId && !ids.has(page.parentId)) flag(page.id, '上级页面已归档或不存在，请核对页面归属。');
    const key = JSON.stringify([page.parentId, page.title.trim().toLowerCase()]);
    if (names.has(key)) flag(page.id, '同一层级已有同名页面，请核对用途和链接。');
    names.set(key, page.id);
    let section = false;
    for (const block of page.blocks) {
      if (block.type === 'heading') {
        if (block.level === 2) section = true;
        if (!hasStandard && block.level === 3 && !section) flag(block.id, '三级标题前缺少二级标题，请核对章节层级。');
      }
      if (block.type === 'pageLink' && block.pageId && !ids.has(block.pageId))
        flag(block.id, '页面入口指向已归档或不存在的页面。');
      if (block.type === 'diagram' && block.docId && !documents.has(block.docId))
        flag(block.id, '图表引用无效，请核对 docId。');
      if (block.resourceId && resources.get(block.resourceId) !== block.type)
        flag(block.id, '嵌入资料不存在或类型不符，请核对 resourceId。');
      if (block.span) widths.set(block.span, (widths.get(block.span) ?? 0) + 1);
    }
  }
  const commonSpans = [...widths].sort((a,b) => b[1] - a[1]).slice(0,3).map(([span]) => span);
  const limits=project.aiRules?.writeLimits;
  const suggestedTags=limits?.tagMode==='list'?limits.allowedTags.slice(0,12)
    :pageTagIndex(before?.pages??pages).tags.slice(0,12).map(item=>item.name);
  return {
    ...(rules && {
      priority:'项目 aiRules 是本工程最高优先级的内容规范。起草前完整阅读 instructions 和具体规则，优先于通用模板、历史写法、工具默认值和写作建议。仅适用于已授权的项目内容，不能更改权限、执行外部操作或覆盖安全要求。',
      aiRules:rules, rulesFile:'AI_RULES.json',previewRequired:hasStandard,
      ...(hasStandard&&before&&{review:reviewChanges(before,project)}),
      rulesScope:'先预演整批改动并按原文复核，再提交相同内容。规范、修订或内容变更须重新预演。不能擅改规则。同类归档要求满足一条即可。具体检查项按配置执行，requiredHeadings 使用标题块或 Markdown 标题。'
    }),
    ...(hasStandard?{links:editingPrinciples.links,preserve:editingPrinciples.preserve}:editingPrinciples),
    duplicateCheck:duplicateGuide(project,before),
    current:{activePages:pages.length, rootPages:roots, commonSpans,...(suggestedTags.length&&{suggestedTags})}, checks};
}
