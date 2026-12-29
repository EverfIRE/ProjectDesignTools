import {tagKey} from './page-tags.js';

// Only named declarative checks are executable. Instructions are project data,
// never code, permissions, regular expressions or paths on the host machine.
export const AI_RULES_FILE = 'AI_RULES.json';
export const aiRulesFileText = value => JSON.stringify(value, null, 2) + '\n';
export const AI_RULE_KINDS = Object.freeze({
  page:'所有页面', document:'正文页', smartTable:'智能表格页', spreadsheet:'电子表格页',
  board:'白板页', graph:'含关系图的页面', resource:'独立资料', file:'所有附件',
  pdf:'PDF 文件', image:'图片', model:'三维模型', video:'视频',
});
export const AI_INTERVALS = Object.freeze({0:'仅手动', 15:'每 15 分钟', 60:'每小时', 1440:'每天', 10080:'每周'});

function requireRule(condition,message) {
  if (!condition) throw Object.assign(new Error('AI 写入规则有误，'+message),{code:'INVALID_AI_RULES'});
}
function keys(value, allowed) {
  requireRule(value && typeof value === 'object' && !Array.isArray(value),'应为 JSON 对象');
  for (const key of Object.keys(value)) requireRule(allowed.includes(key),'未知字段 '+key.slice(0,80));
}
function text(value,max,field) {
  requireRule(typeof value==='string' && value.length<=max && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value),field+'格式无效或超过 '+max+' 字符');
  return value.trim();
}
function directory(value) {
  const parts = text(value,640,'目录').split('/').map(part=>part.trim());
  requireRule(parts.length<=32 && parts.every(part=>part && part!=='.' && part!=='..' && part.length<=160 && !/[\\\r\n\t]/.test(part)),
    '请用 / 分隔页面标题，例如 设计/交付，不要包含空层级或相对路径');
  return parts.join('/');
}
function list(value,field,convert) {
  requireRule(Array.isArray(value) && value.length<=64,field+'最多 64 项');
  const items = value.map(convert);
  requireRule(new Set(items.map(item=>JSON.stringify(item))).size===items.length,field+'中有重复项');
  return items;
}
function normalizeWriteLimits(value) {
  if(value===undefined)return;
  keys(value,['maxTags','tagMode','allowedTags','requiredHeadings','blockedTerms','requirePaths']);
  const {maxTags=0,tagMode='open',requirePaths=false}=value;
  requireRule(Number.isInteger(maxTags)&&maxTags>=0&&maxTags<=12,'标签上限应为 0 至 12 的整数');
  requireRule(['open','existing','list'].includes(tagMode),'标签来源无效');
  requireRule(typeof requirePaths==='boolean','必备目录开关必须是布尔值');
  function entries(key,label,max){
    const seen=new Set();
    return list(value[key]===undefined?[]:value[key],label,item=>{
      const name=text(item,max,label),id=tagKey(name);
      requireRule(id&&!/[\r\n\t]/.test(item)&&!seen.has(id),label+'不能留空、换行或重复');
      seen.add(id);
      return name;
    });
  }
  const allowedTags=entries('allowedTags','允许的标签',32);
  requireRule(tagMode==='list'?allowedTags.length>0:!allowedTags.length,
    tagMode==='list'?'请至少填写一个允许的标签':'只有指定清单模式可以填写允许的标签');
  const requiredHeadings=entries('requiredHeadings','必备章节',120);
  const blockedTerms=entries('blockedTerms','禁用词',80);
  // Removing all limits restores the previous on-disk format.
  if(maxTags||tagMode!=='open'||requiredHeadings.length||blockedTerms.length||requirePaths)
    return {maxTags,tagMode,allowedTags,requiredHeadings,blockedTerms,requirePaths};
}
export function normalizeAiRules(value) {
  keys(value,['version','instructions','rootTitles','requiredPaths','placements','maxDepth','uniqueTitles','requireSummary','intervalMinutes','duplicateCheck','duplicateTerms','writeLimits']);
  requireRule(value.version===1,'仅支持 version 为 1 的规则文件');
  const {instructions='', rootTitles=[], requiredPaths=[], placements=[], maxDepth=0,
    uniqueTitles=false, requireSummary=false, intervalMinutes=0} = value;
  requireRule(Number.isInteger(maxDepth)&&maxDepth>=0&&maxDepth<=32,'层级上限应为 0 至 32 的整数');
  requireRule(typeof uniqueTitles==='boolean'&&typeof requireSummary==='boolean','同级重名和摘要要求必须是布尔值');
  requireRule(Number.isInteger(intervalMinutes)&&Object.hasOwn(AI_INTERVALS,intervalMinutes),'检查频率无效');
  const {duplicateCheck,duplicateTerms=[]}=value;
  requireRule(duplicateCheck===undefined||['off','report','block'].includes(duplicateCheck),'相似内容检查方式无效');
  const terms=new Set();
  const groups=list(duplicateTerms,'项目同义词',group=>{
    requireRule(Array.isArray(group)&&group.length>=2&&group.length<=8,'每行同义词应有 2 至 8 个词');
    return group.map(word=>{
      const term=text(word,40,'同义词').normalize('NFKC').toLowerCase();
      requireRule(term.length>=2&&term.length<=40&&/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u.test(term)&&!terms.has(term),
        '同义词不能重复，需至少两个字符，仅支持文字、数字、空格、下划线或短横线');
      terms.add(term);
      return term;
    });
  });
  const writeLimits=normalizeWriteLimits(value.writeLimits);
  const rules = {
    version:1, instructions:text(instructions,6000,'项目规范'),
    rootTitles:list(rootTitles,'顶层页面',entry=>{
      const title=directory(entry);
      requireRule(!title.includes('/'),'顶层页面只能有一级');
      return title;
    }),
    requiredPaths:list(requiredPaths,'必备目录',directory),
    placements:list(placements,'归档要求',entry=>{
      keys(entry,['kind','path','prefix']);
      const {kind,path='',prefix=''}=entry;
      requireRule(typeof kind==='string'&&Object.hasOwn(AI_RULE_KINDS,kind),'归档类型无效');
      const name=text(prefix,80,'名称前缀');
      requireRule(!/[\r\n\t]/.test(name)&&(name||path),'每条归档要求至少填写目录或名称前缀');
      return {kind,path:path===''?'':directory(path),prefix:name};
    }),
    maxDepth,uniqueTitles,requireSummary,intervalMinutes,
    ...(duplicateCheck!==undefined&&{duplicateCheck}),
    ...(groups.length&&{duplicateTerms:groups}),
    ...(writeLimits&&{writeLimits}),
  };
  requireRule(!writeLimits?.requirePaths||rules.requiredPaths.length,'启用严格目录检查前请填写必备目录');
  for (const path of [...rules.requiredPaths,...rules.placements.map(r=>r.path).filter(Boolean)]) {
    const parts=path.split('/');
    requireRule(!rules.rootTitles.length||rules.rootTitles.includes(parts[0]),'目录「'+path+'」不在允许的顶层页面内');
    requireRule(!maxDepth||parts.length<=maxDepth,'目录「'+path+'」超过层级上限');
  }
  requireRule(new TextEncoder().encode(aiRulesFileText(rules)).length<=32768,'规则文件超过 32 KiB');
  return rules;
}
