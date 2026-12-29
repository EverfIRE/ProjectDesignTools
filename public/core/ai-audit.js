import {duplicateMatches} from './project-duplicates.js';
import {AI_RULE_KINDS} from './ai-rules.js';
import {projectMediaIds} from './embedded-media.js';
import {isModelMime} from './project-asset-types.js';
import {tagKey} from './page-tags.js';
import {Marked} from '../vendor/markdown/marked.esm.js';
import {mathSyntax} from './markdown-math.js';

const fileKinds = new Set(['file','pdf','image','model','video']);
export const auditsFiles = rules => rules.placements.some(item=>fileKinds.has(item.kind));
const fileKind = mime => mime==='application/pdf'?'pdf':isModelMime(mime)?'model':
  mime?.startsWith('image/')?'image':(mime==='application/ogg'||mime?.startsWith('video/'))?'video':'file';
const keyFor = parts => JSON.stringify(parts);
const within = (parts,path) => !path || path.split('/').every((title,i)=>parts[i]===title);

function collectLocations(project,pages,paths) {
  const files=new Map(), resources=new Map();
  function add(index,id,location) {
    if(!id)return;
    if(!index.has(id))index.set(id,[]);
    const values=index.get(id);
    // A page may embed the same original repeatedly.
    if(values.at(-1)!==location)values.push(location);
  }
  const scan=(location,blocks)=>{
    for(const block of blocks)add(resources,block.resourceId,location);
    const inline=blocks.filter(block=>!block.resourceId);
    for(const id of projectMediaIds({id:project.id,pages:[{blocks:inline}],home:{modules:[]},resources:[]}))add(files,id,location);
  };
  for(const page of pages){
    const location={parts:paths.get(page.id),pageId:page.id};
    add(resources,page.resourceId,location);
    scan(location,page.blocks);
  }
  scan({parts:[],pageId:''},(project.home?.modules??[]).map(m=>m.block).filter(Boolean));
  for(const resource of project.resources??[]){
    const locations=resources.get(resource.id)??[];
    for(const id of projectMediaIds({id:project.id,pages:[],home:{modules:[]},resources:[resource]})){
      for(const location of locations)add(files,id,location);
    }
  }
  return {files,resources};
}

const parser=new Marked({gfm:true,async:false,extensions:mathSyntax});
function headingText(tokens){
  return tokens.map(token=>token.tokens?headingText(token.tokens):token.text??'').join('');
}
export function* pageHeadings(blocks){
  for(const block of blocks){
    if(block.type==='heading')yield block.content;
    if(block.type!=='markdown'||!block.content)continue;
    // Only real section headings count, never examples inside quotes or code.
    for(const token of parser.lexer(block.content)){
      if(token.type==='heading')yield headingText(token.tokens);
    }
  }
}

// A report examines the whole project. A write checks only affected pages
// against the vocabulary visible *before* this batch. Never trim authored tags.
function* checkLimits(page,item,limits,directory,allowed,original){
  const tags=page.tags??[];
  if(limits.blockedTerms.length){
    const fields=[page.title,page.summary,...tags,...page.blocks.flatMap(b=>[b.content,b.caption,b.alt])];
    const text=fields.filter(Boolean).map(tagKey).join('\n');
    const blocked=limits.blockedTerms.find(term=>text.includes(tagKey(term)));
    if(blocked)yield {...item,code:'content.term',reason:'页面含有禁用词「'+blocked+'」'};
  }
  if(limits.requiredHeadings.length&&(!page.kind||page.kind==='document')&&!directory&&
      (!page.blocks.length||!page.blocks.every(b=>b.type==='diagram'))){
    const headings=new Set(Array.from(pageHeadings(page.blocks),tagKey));
    const missing=limits.requiredHeadings.filter(title=>!headings.has(tagKey(title)));
    if(missing.length)yield {...item,code:'content.headings',reason:'请补齐正文章节标题「'+missing.join('、')+'」'};
  }
  if(!original||original.archived||JSON.stringify(tags)!==JSON.stringify(original.tags)){
    const keys=tags.map(tagKey);
    if(limits.maxTags&&tags.length>limits.maxTags)
      yield {...item,code:'tags.limit',reason:'每页最多 '+limits.maxTags+' 个标签，当前有 '+tags.length+' 个'};
    if(keys.includes('')||new Set(keys).size!==keys.length)
      yield {...item,code:'tags.duplicate',reason:'标签不能为空或重复，全半角和大小写视为相同'};
    const rejected=allowed&&tags.filter((_,i)=>!allowed.has(keys[i]));
    if(rejected?.length)yield {...item,code:'tags.allowed',reason:'标签「'+rejected.join('、')+'」不可用，请'+
      (limits.tagMode==='list'?'从指定清单中选择':'复用写入前可见的项目标签，或留空')};
  }
}

// Compare arrays of titles, not strings. A page named "设计/交付" is a single
// page and cannot satisfy the requirement for two distinct nested levels.
export function* aiRuleViolations(project,assets=[],write) {
  const rules=project.aiRules;
  if(!rules)return;
  const pages=(project.pages??[]).filter(page=>!page.archived);
  const byId=new Map(pages.map(p=>[p.id,p])),paths=new Map(),counts=new Map();
  const siblings=p=>keyFor([p.parentId,p.title.trim().toLowerCase()]);
  for(const p of pages){
    const parts=[p.title.trim()];
    let parent=p.parentId;
    while(byId.has(parent)&&parts.length<=pages.length){
      const ancestor=byId.get(parent);
      parts.unshift(ancestor.title.trim());
      parent=ancestor.parentId;
    }
    paths.set(p.id,parts);
    counts.set(siblings(p),(counts.get(siblings(p))??0)+1);
  }
  const seen=new Set([...paths.values()].map(keyFor));
  const directories=new Set(rules.rootTitles.map(title=>keyFor([title])));
  for(const path of [...rules.requiredPaths,...rules.placements.map(item=>item.path).filter(Boolean)]){
    const parts=path.split('/');
    for(let n=1;n<=parts.length;n++)directories.add(keyFor(parts.slice(0,n)));
  }
  for(const path of rules.requiredPaths)if(!seen.has(keyFor(path.split('/')))){
    yield {kind:'directory',id:path,code:'missing',path,reason:'缺少必备目录'};
  }
  const byKind=new Map();
  for(const item of rules.placements){
    if(!byKind.has(item.kind))byKind.set(item.kind,[]);
    byKind.get(item.kind).push(item);
  }
  function* placement(target,kinds,name,locations){
    for(const kind of new Set(kinds)){
      const options=byKind.get(kind);
      if(!options||options.some(rule=>name.startsWith(rule.prefix)&&(!rule.path||locations.some(l=>within(l.parts,rule.path)))))continue;
      const example=options.slice(0,3).map(rule=>[rule.path&&'归入「'+rule.path+'」',rule.prefix&&'名称以「'+rule.prefix+'」开头'].filter(Boolean).join('，')).join(' 或 ');
      yield {...target,code:'placement.'+kind,reason:AI_RULE_KINDS[kind]+'应'+example+(options.length>3?' 等':'')};
    }
  }
  const limits=rules.writeLimits;
  const allowed=limits?.tagMode==='list'?new Set(limits.allowedTags.map(tagKey)):write?.existing;
  for(const page of pages){
    const parts=paths.get(page.id);
    const item={kind:'page',id:page.id,pageId:page.id,path:parts.join(' / ')};
    if(page.parentId&&!byId.has(page.parentId))yield {...item,code:'parent',reason:'父页面已归档或不存在'};
    if(rules.rootTitles.length&&!rules.rootTitles.includes(parts[0]))yield {...item,code:'root',reason:'请移到允许的顶层页面下'};
    if(rules.maxDepth&&parts.length>rules.maxDepth)yield {...item,code:'depth',reason:'超过 '+rules.maxDepth+' 层'};
    if(rules.uniqueTitles&&counts.get(siblings(page))>1)yield {...item,code:'duplicate',reason:'同级页面标题重复'};
    // The structural pages themselves must be creatable before adding content.
    // Graph pages are normalized to documents with embedded diagram blocks.
    const diagram=page.blocks.some(block=>block.type==='diagram');
    const directory=!diagram&&directories.has(keyFor(parts))&&(!page.kind||page.kind==='document');
    const navigationOnly=directory&&!page.blocks.some(b=>b.type!=='divider'&&b.type!=='pageLink'&&
      (b.type!=='markdown'||b.content?.trim()));
    if(!navigationOnly&&rules.requireSummary&&!page.summary?.trim())yield {...item,code:'summary',reason:'缺少页面摘要'};
    if(limits&&(!write||write.pages.has(page.id)))
      yield* checkLimits(page,item,limits,navigationOnly,allowed,write?.originals?.get(page.id));
    if(directory)continue;
    const kinds=['page'];
    if(diagram)kinds.push('graph');
    if(!diagram||page.blocks.some(block=>block.type!=='diagram'))kinds.push(page.kind||'document');
    yield* placement(item,kinds,page.title.trim(),[{parts:parts.slice(0,-1)}]);
  }
  if(!byKind.has('resource')&&!auditsFiles(rules))return;
  const {files,resources}=collectLocations(project,pages,paths);
  function* inspect(kind,record,locations){
    const location=locations?.[0], name=record.name||record.id;
    const path=[...(location?.parts??[]),name].join(' / ');
    yield* placement({kind,id:record.id,pageId:location?.pageId||'',path},
      kind==='file'?['file',fileKind(record.mime)]:['resource'],name.trim(),locations??[]);
  }
  for(const resource of project.resources??[])yield* inspect('resource',resource,resources.get(resource.id));
  for(const asset of assets)yield* inspect('file',asset,files.get(asset.id));
}

export function auditAiRules(project,assets=[],checkedAt=Date.now(),limit=300) {
  let total=0;
  const issues=[];
  for(const row of aiRuleViolations(project,assets)){
    total++;
    if(issues.length<limit)issues.push({...row,path:row.path.slice(0,700),reason:row.reason.slice(0,700)});
  }
  if(project.aiRules){
    for(const match of duplicateMatches(project)){
      total++;
      if(issues.length<limit)issues.push({kind:match.kind,id:match.id,matchId:match.matchId,
        code:'duplicate.'+match.level,path:match.title+' ↔ '+match.matchTitle,reason:match.reason,scores:match.scores});
    }
  }
  return {checkedAt,revision:project.revision,total,issues};
}

// Page metadata alone misses changes to the underlying table, board or
// diagram. Reports show one path per file, but writes cover every new use.
function changedTargets(before,after) {
  function changed(left=[],right=[]){
    const prior=new Map(left.map(item=>[item.id,item]));
    return new Set(right.filter(item=>{
      const original=prior.get(item.id);
      return !original||JSON.stringify(item)!==JSON.stringify({...original,order:item.order,updatedAt:item.updatedAt,updatedBy:item.updatedBy});
    }).map(item=>item.id));
  }
  const page=changed(before.pages,after.pages);
  const resource=changed(before.resources,after.resources);
  const docs=changed(before.documents,after.documents);
  const modules=changed(before.home?.modules,after.home?.modules);
  const affected=item=>resource.has(item.resourceId)||docs.has(item.docId);
  const pages=after.pages.filter(item=>!item.archived&&(page.has(item.id)||affected(item)||item.blocks.some(affected)));
  const home={modules:(after.home?.modules??[]).filter(item=>item.block&&modules.has(item.id))};
  for(const item of pages){
    page.add(item.id);
    if(item.resourceId)resource.add(item.resourceId);
    for(const block of item.blocks)if(block.resourceId)resource.add(block.resourceId);
  }
  for(const {block} of home.modules)if(block.resourceId)resource.add(block.resourceId);
  const resources=(after.resources??[]).filter(item=>resource.has(item.id));
  const file=auditsFiles(after.aiRules)?projectMediaIds({id:after.id,pages,home,resources}):new Set();
  return {page,resource,file};
}

// A pre-existing unrelated finding must not block an AI repair elsewhere.
// Check the final state of an atomic batch, including the descendants of a move.
export function enforceAiWrite(before,after,assets=[],visibleBefore=before) {
  const deny=message=>{throw Object.assign(Error(message),{code:'AI_RULE_VIOLATION'});};
  if(JSON.stringify(before.aiRules)!==JSON.stringify(after.aiRules))deny('自动化不能更改项目的 AI 写入规则。');
  if(!before.aiRules)return;
  const identity=issue=>keyFor([issue.kind,issue.id,issue.code,issue.path]);
  const old=new Set(Array.from(aiRuleViolations(before,assets,{pages:new Set()}),identity));
  const changed=changedTargets(before,after);
  const limits=before.aiRules.writeLimits;
  const write={pages:changed.page};
  if(limits){
    write.originals=new Map(before.pages.map(p=>[p.id,p]));
    if(limits.tagMode==='existing'){
      write.existing=new Set(visibleBefore.pages.filter(p=>!p.archived&&!p.vault).flatMap(p=>(p.tags??[]).map(tagKey)));
    }
  }
  for(const issue of aiRuleViolations(after,assets,write)){
    if(issue.code==='missing'&&limits?.requirePaths)
      deny('不符合项目 AI 写入规则。请在同一批操作中补齐必备目录「'+issue.path+'」。');
    if(!old.has(identity(issue))||changed[issue.kind]?.has(issue.id)){
      deny('不符合项目 AI 写入规则。'+issue.path.slice(-160)+' · '+issue.reason.slice(0,260));
    }
  }
  if(before.aiRules.duplicateCheck==='block'){
    const [match]=duplicateMatches(after,{before,blocking:true});
    if(match)deny('本次写入与已有'+(match.kind==='page'?'页面':'资料')+'（'+match.matchId+'）相似。'+
      match.reason+'。请先读取原件，选择续写或引用。');
  }
}

// The target page is not known until the attachment is referenced. Verify
// naming on upload, then both name and placement on the project mutation.
export function allowedAiFilename(rules,name,mime) {
  if(!rules)return true;
  for(const kind of new Set(['file',fileKind(mime)])){
    const options=rules.placements.filter(item=>item.kind===kind);
    if(options.length&&!options.some(item=>(name||'').trim().startsWith(item.prefix)))return false;
  }
  return true;
}
