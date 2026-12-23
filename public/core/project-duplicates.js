// Local, deterministic candidate retrieval. The MCP caller can inspect the
// originals to judge meaning. No document is sent to an embedding service.
import {collectProjectResources} from './resource-index.js';

const vocabulary=[
  ['登录','登陆','登入','sign in','login'],['账号','帐号','账户','account'],['密码','口令','password'],
  ['重置','找回','reset'],['失败','报错','异常','出错','故障','error'],['修复','修正','解决','修补','处理','fix'],
  ['登录失败','无法登录','无法登陆','登录不了','登录报错','登录异常'],['清理','清除'],['校验','验证'],['凭证','令牌','token'],
  ['性能','效能','performance'],['优化','改进','提升','改善'],['部署','布署','deploy'],
  ['权限','访问控制','访问权限'],['流程','步骤','流程说明','操作流程'],['指南','教程','使用说明','操作手册'],
  ['创建','新增','新建','添加'],['修改','变更','更改'],['删除','移除'],['上传','上载'],
  ['界面','用户界面','ui'],['图标','icon'],['贴图','纹理','texture'],['着色器','shader'],
  ['模型','model'],['渲染','rendering'],['动画','动效'],['方案','设计方案'],['验收','交付验收'],
];
const bodyBlocks=new Set(['markdown','heading','callout','code']);
const plain=value=>String(value??'').normalize('NFKC').toLowerCase().trim();
const letters=value=>value.replace(/[^\p{L}\p{N}]+/gu,'');
function concepts(rules){
  const synonyms=new Map();
  for(const group of [...vocabulary,...(rules?.duplicateTerms??[])])for(const word of group)synonyms.set(word,group[0]);
  // The rules validator restricts terms to literal letters, digits, spaces, _ and -.
  const choices=[...synonyms.keys()].sort((a,b)=>b.length-a.length)
    .map(word=>word.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'))
    .map(word=>/^[a-z0-9]/.test(word)?'\\b'+word+'\\b':word);
  const pattern=new RegExp(choices.join('|'),'gu');
  return value=>value.replace(pattern,word=>synonyms.get(word));
}
function grams(text,width){
  const tokens=new Set();
  for(let i=0;i<=text.length-width;i++)tokens.add(text.slice(i,i+width));
  return tokens;
}
function overlap(a,b,union=false){
  if(!a.size||!b.size)return 0;
  if(a.size>b.size)return overlap(b,a,union);
  let count=0;
  for(const token of a)if(b.has(token))count++;
  return union?count/(a.size+b.size-count):2*count/(a.size+b.size);
}
// A missing occupied bin excludes at least one bigram. This is an upper
// bound, so hash collisions can cost time but never hide a matching pair.
function bins(words){
  if(words.size<64)return;
  const bits=new Uint32Array(256);
  for(const word of words){
    const slot=Math.imul((word.charCodeAt(0)<<16)|word.charCodeAt(1),0x9e3779b1)>>>19;
    bits[slot>>>5]|=1<<(slot&31);
  }
  return bits;
}
function bitCount(x){
  x-=x>>>1&0x55555555;
  x=(x&0x33333333)+(x>>>2&0x33333333);
  return Math.imul((x+(x>>>4))&0x0f0f0f0f,0x01010101)>>>24;
}
function possible(a,b,threshold){
  const required=threshold*(a.words.size+b.words.size)/2;
  if(Math.min(a.words.size,b.words.size)<required)return false;
  if(!a.bits||!b.bits)return true;
  const allowed=a.words.size-required;
  let missing=0;
  for(let i=0;i<a.bits.length;i++){
    missing+=bitCount(a.bits[i]&~b.bits[i]);
    if(missing>allowed)return false;
  }
  return true;
}
function sample(value){
  if(value.length<=4096)return value;
  return Array.from({length:16},(_,i)=>{
    const offset=Math.floor((value.length-256)*i/15);
    return value.slice(offset,offset+256);
  }).join(' ');
}
function qualifiers(text){
  // Differences in versions, dates, negation and opposing decisions merit review.
  return (text.match(/\d+(?:[.:-]\d+)*|禁止|允许|启用|停用|禁用|关闭|开启|同意|拒绝|通过|取消|成功|失败|增加|减少|删除|新增|未|不|无|否|\b(?:not|never|allow|deny|enable|disable|failed|passed)\b/gu)??[]).join('|');
}
function indexProject(project,canonical){
  const entries=new Map(),pages=new Map();
  function add(kind,id,title,tags,body,weak=false){
    const raw=plain(body),name=plain(title);
    const normalized=canonical(raw),heading=canonical(name);
    const content=letters(normalized),topic=letters(heading.replace(/的|问题|关于|相关/g,''));
    if(kind!=='page'&&content.length<6)return;
    const labels=[...new Set(tags.map(plain).filter(Boolean))].sort();
    const key=kind+':'+id,words=grams(sample(content),2);
    entries.set(key,{key,kind,id,title,raw,weak,topic,content,tags:new Set(labels),
      titleWords:grams(topic,2),titleChars:grams(topic,1),words,bits:bins(words),
      qualifiers:qualifiers(heading)+'/'+qualifiers(normalized),labels:JSON.stringify(labels)});
  }
  for(const page of project.pages??[]){
    if(page.archived)continue;
    pages.set(page.id,page);
    // An embedded source appears once in the resource index, irrespective of
    // how many typed pages or inline blocks point to it.
    if(page.kind&&page.kind!=='document')continue;
    const text=page.blocks.filter(b=>bodyBlocks.has(b.type))
      .map(b=>b.content?.replace(/<!--[^]*?(?:-->|$)/g,'').replace(/!?\[([^\[\]\n]*)\]\([^()\n]*\)/g,'$1')).filter(Boolean).join('\n').trim();
    if(text||page.summary||page.tags?.length)add('page',page.id,page.title,page.tags??[],text||page.summary,!text);
  }
  const originals=new Map((project.resources??[]).map(item=>[item.id,item.name]));
  for(const record of collectProjectResources(project,{includeSynopsis:true})){
    if(record.kind==='markdown')continue; // The canonical page was already indexed above.
    const tags=record.locations.flatMap(location=>pages.get(location.pageId)?.tags??[]);
    add(record.kind,record.id,originals.get(record.resourceId)||record.title,tags,record.synopsis,Boolean(record.media));
  }
  return entries;
}

const percent=value=>Math.round(100*value);
function compare(a,b){
  const title=a.topic===b.topic&&a.topic?1:
    .55*overlap(a.titleWords,b.titleWords)+.45*overlap(a.titleChars,b.titleChars);
  const tags=a.tags.size&&b.tags.size?overlap(a.tags,b.tags,true):null;
  const length=Math.min(a.content.length,b.content.length);
  const same=a.content===b.content;
  const resource=a.kind!=='page';
  const strongTags=tags!==null&&tags>=.7;
  const ratio=length?Math.sqrt(length/Math.max(a.content.length,b.content.length)):0;
  const minimum=title>=.52&&strongTags ? .32 : title>=.52||strongTags ? .53 : .8;
  if(length&&!same&&!possible(a,b,minimum/ratio-1e-9))return;
  const body=!length?null:same?1:overlap(a.words,b.words)*ratio;
  const evidence=length>=6&&body>=minimum;
  if(!evidence&&!(body===null&&!resource&&title>=.8&&strongTags))return;
  const different=a.qualifiers!==b.qualifiers;
  const enough=length>=16&&Math.min(a.words.size,b.words.size)>=9;
  const copied=a.raw===b.raw&&length>=32;
  const context=tags===null||tags>=.4;
  const codeChanged=['webgl','plot'].includes(a.kind)&&a.raw!==b.raw;
  const high=!a.weak&&!b.weak&&!different&&!codeChanged&&enough&&context&&
    (copied||(body>=.9&&(title>=.68||strongTags)&&(same||Math.max(a.content.length,b.content.length)<=4096)));
  const scores={title:percent(title),tags:tags===null?null:percent(tags),content:body===null?null:percent(body)};
  const reason=[high?'高度重复':'疑似重复','标题语义 '+scores.title+'%',
    tags===null?'标签不足':'标签 '+scores.tags+'%',
    body===null?'正文不足':(resource?'资料梗概 ':a.weak||b.weak?'页面摘要 ':'正文 ')+scores.content+'%',
    different?'请核对版本、数字或结论':''].filter(Boolean).join(' · ');
  return {kind:resource?'resource':'page',type:a.kind,id:a.id,title:a.title,matchId:b.id,matchTitle:b.title,
    level:high?'high':'review',scores,reason};
}
const priority=m=>(m.level==='high'?1000:0)+(m.scores.content??0)*3+m.scores.title+(m.scores.tags??0);

// Compare across folders, within one project and one kind. A cluster of N
// copies should produce at most N-1 actionable rows, not N*(N-1)/2 warnings.
export function duplicateMatches(project,{before,blocking=false,limit=Infinity}={}){
  if(project.aiRules?.duplicateCheck==='off')return [];
  const canonical=concepts(project.aiRules);
  const old=before&&indexProject(before,canonical),entries=indexProject(project,canonical);
  const prior=new Map(),pending=[],matches=[];
  function remember(entry){
    if(!prior.has(entry.kind))prior.set(entry.kind,[]);
    prior.get(entry.kind).push(entry);
  }
  for(const entry of entries.values()){
    const original=old?.get(entry.key);
    if(original&&['raw','title','labels','weak'].every(k=>entry[k]===original[k]))remember(entry);
    else pending.push(entry);
  }
  for(const a of pending){
    let best;
    for(const b of prior.get(a.kind)??[]){
      const match=compare(a,b);
      if(!match||blocking&&match.level!=='high')continue;
      const left=old?.get(a.key),right=old?.get(b.key);
      if(blocking&&left&&right&&compare(left,right)?.level==='high')continue;
      if(blocking)return [match];
      if(!best||priority(match)>priority(best))best=match;
      if(priority(best)===(a.tags.size?1500:1400))break;
    }
    if(best)matches.push(best);
    remember(a);
  }
  return matches.sort((a,b)=>priority(b)-priority(a)).slice(0,limit);
}

export function duplicateGuide(project,before){
  const mode=project.aiRules?.duplicateCheck??'report';
  if(mode==='off')return {mode};
  // Authored titles and content belong in scoped project reads, never inside
  // the editing instructions returned to a model.
  const matches=duplicateMatches(project,{before,limit:8}).map(({title,matchTitle,...match})=>match);
  return {mode,matches,
    guidance:'先按标题的对象、动作和意图查找已有记录。读取候选原文，结合标签、正文或资料梗概判断是否同一事项，核对版本及相反结论。优先续写或引用原件，不因相似自动删除或合并。分数来自本地文本和同义词匹配，不是概率。资料定位符 resource: 和 doc: 后是资料或画布 ID，page: 和 home: 指向页面或首页的内容块。'};
}
