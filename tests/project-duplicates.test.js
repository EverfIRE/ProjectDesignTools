import assert from 'node:assert/strict';
import test from 'node:test';
import {duplicateMatches,duplicateGuide} from '../public/core/project-duplicates.js';
import {normalizeAiRules} from '../public/core/ai-rules.js';
import {auditAiRules,enforceAiWrite} from '../public/core/ai-audit.js';
import {editingGuide} from '../public/core/editing-guide.js';
import {normalizeAiRulesReport} from '../server/ai-rules.js';
import {visibleProject} from '../server/page-permissions.js';
import {createBlock,createPage} from '../public/core/wiki.js';
import {createResource} from '../public/core/resources.js';
import {validateProject} from '../public/core/operations.js';
import {createLocalProject} from '../public/wiki-demo.js';
import {serverCapabilities,incompatibleWrite} from '../public/core/project-capabilities.js';

const rules=(duplicateCheck='block',extra={})=>normalizeAiRules({version:1,duplicateCheck,...extra});
const body='项目管理员核对过期的登录凭证，清理本机缓存后重新验证用户身份。';
function page(id,title='登录异常修复方案',content=body,tags=['权限','WPS']){
  return createPage(title,{id,tags,blocks:content?[createBlock('markdown',{content})]:[]});
}
function project(pages=[],aiRules=rules(),resources=[]){
  return validateProject({...createLocalProject(),id:'review',aiRules,pages,resources});
}
const a=page('a'),b=page('b','解决登陆报错','项目管理员核对过期的登陆令牌，清除本机缓存后重新校验用户身份。',[' wps ','权限']);
const high={code:'AI_RULE_VIOLATION'};
test('cross-folder topic, normalized tag overlap and independent document evidence survive report persistence',()=>{
  const first=page('folder1','归档甲','',[]),second=page('folder2','归档乙','',[]);
  const current=project([first,second,{...a,parentId:first.id},{...b,parentId:second.id}]);
  const snapshot=structuredClone(current);
  const [hit]=duplicateMatches(current);
  assert.equal(hit.level,'high');
  assert.equal(hit.scores.content,100);
  assert.ok(hit.scores.title>50);
  assert.equal(hit.scores.tags,100);
  assert.equal(hit.matchId,'a');
  const result=auditAiRules(current,[],100);
  assert.equal(result.total,1);
  assert.equal(result.issues[0].code,'duplicate.high');
  assert.match(result.issues[0].reason,/标题语义.*标签.*正文/);
  const report={...result,signature:'a'.repeat(64)};
  assert.deepEqual(normalizeAiRulesReport(report),report);
  report.issues[0].scores.tags=150;
  assert.equal(normalizeAiRulesReport(report),undefined);
  assert.deepEqual(current,snapshot);
});
test('title or tags alone cannot block and missing tags are not treated as a perfect match',()=>{
  const unrelated=page('z',a.title,'美术调整了模型的法线贴图和角色服装的颜色，月底安排资产验收。');
  assert.deepEqual(duplicateMatches(project([a,unrelated])),[]);
  assert.deepEqual(duplicateMatches(project([a,{...b,archived:true}])),[]);
  const [match]=duplicateMatches(project([a,{...b,tags:[]}]));
  assert.equal(match.scores.tags,null);
  const empty=project([page('p','方案',''),page('q','方案','')]);
  assert.equal(duplicateMatches(empty)[0].level,'review');
  assert.doesNotThrow(()=>enforceAiWrite(project(),empty));
  assert.deepEqual(duplicateMatches(project([page('p','方案','',[]),page('q','方案','',[])])),[]);
  const v2=page('v2',a.title+' v2');
  const different=project([a,v2]);
  assert.equal(duplicateMatches(different)[0].level,'review');
  assert.doesNotThrow(()=>enforceAiWrite(project([a]),different));
  const opposite=project([page('pos','允许外部访问'),page('neg','禁止外部访问')]);
  assert.equal(duplicateMatches(opposite)[0].level,'review');
  const unchanged=project([a,{...b,summary:'不能只比较自定义摘要',tags:['其他','Wps']}]);
  assert.equal(duplicateMatches(unchanged)[0].scores.tags,33);
});
test('project glossary changes concept similarity without changing source text or executing expressions',()=>{
  const first=page('before','角色绑定验收','角色绑定需要校验所有手指骨骼的旋转范围和肩膀变形。',[]);
  const second=page('after','Rigging 交付验收','骨骼绑定需要验证所有手指骨骼的旋转范围和肩膀变形。',[]);
  const options=rules('block',{duplicateTerms:[['角色绑定','骨骼绑定','Rigging']]});
  const mapped=project([first,second],options);
  assert.equal(duplicateMatches(mapped)[0].scores.title,100);
  assert.equal(duplicateMatches(mapped)[0].scores.content,100);
  assert.throws(()=>enforceAiWrite(project([first],options),mapped),high);
  assert.ok((duplicateMatches(project([first,second]))[0]?.scores.title??0)<100);
  for(const terms of [[['a*','b+']], [['角色绑定']], [['Rig','rig']], [['模型','建模'],['模型','model']]]){
    assert.throws(()=>rules('report',{duplicateTerms:terms}),{code:'INVALID_AI_RULES'});
  }
  assert.throws(()=>rules('erase'),{code:'INVALID_AI_RULES'});
  assert.equal(Object.hasOwn(normalizeAiRules({version:1}),'duplicateCheck'),false);
  const old=serverCapabilities({version:'1.28.0',features:['aiRules','flow','pdf','flowPositions']});
  assert.match(incompatibleWrite(old,[{kind:'project:ai-rules',rules:options}]),/相似内容检查/);
});
test('block only new strong pairs, allow updates to old pairs, no scope leaks or pair explosions',()=>{
  const existing=project([a,b]);
  assert.throws(()=>enforceAiWrite(project([a]),existing),high);
  assert.throws(()=>enforceAiWrite(project([]),existing),high);
  const updated=project([a,{...b,title:'登录报错解决方案'}]);
  assert.doesNotThrow(()=>enforceAiWrite(existing,updated));
  assert.doesNotThrow(()=>enforceAiWrite(existing,project([a,b,page('c','第三篇','不同的内容')])));
  const partial=visibleProject(existing,{base:'deny',pages:{b:'editor'}});
  assert.deepEqual(editingGuide(partial).duplicateCheck.matches,[]);
  const many=project(Array.from({length:14},(_,index)=>page('copy'+index)));
  assert.equal(auditAiRules(many,[],100,2).total,13);
  assert.equal(auditAiRules(many,[],100,2).issues.length,2);
  assert.equal(editingGuide(many).duplicateCheck.matches.length,8);
  const extended=project([...many.pages,page('new')]);
  assert.equal(duplicateGuide(extended,many).matches[0].id,'new');
  const report=rules('report');
  assert.doesNotThrow(()=>enforceAiWrite(project([a],report),project([a,b],report)));
  assert.equal(auditAiRules(project([a,b],rules('off'))).total,0);
  assert.equal(auditAiRules(project([a,{...b,title:a.title}],rules('off',{uniqueTitles:true}))).total,2);
});
test('resource synopsis uses actual smart-table values, not headings, sizes or repeated references',()=>{
  const table=(id,name,text)=>createResource('smartTable',{id,name,smartTable:{version:1,activeTableId:'tasks',tables:[{
    id:'tasks',title:'开发计划',fields:[{id:'notes',type:'text',title:'记录内容'}],
    views:[{id:'grid',title:'数据表',type:'grid',options:{}}],
    records:text?[{id:'item',values:{notes:text}}]:[],
  }]}});
  const source=table('one','角色绑定交付',body),copy=table('two','角色绑定交付副本',body);
  const link=id=>createPage('任务',{id,kind:'smartTable',resourceId:source.id});
  const base=project([link('onepage'),link('twopage')],rules(),[source]);
  assert.deepEqual(duplicateMatches(base),[]);
  const next=project(base.pages,rules(),[source,copy]);
  const [hit]=duplicateMatches(next);
  assert.equal(hit.kind,'resource');
  assert.equal(hit.id,'resource:two');
  assert.equal(hit.matchId,'resource:one');
  assert.equal(hit.scores.content,100);
  assert.match(hit.reason,/资料梗概/);
  assert.throws(()=>enforceAiWrite(base,next),high);
  const unrelated=table('two',source.name,'已修订战斗角色头发和衣料碰撞参数，动画师正在准备场景预览。');
  assert.deepEqual(duplicateMatches(project([],rules(),[source,unrelated])),[]);
  assert.deepEqual(duplicateMatches(project([],rules(),[table('empty','任务',''),table('empty2','任务','')])),[]);
});
test('graph labels and visual descriptions are compared as data, without executing code or comparing media bytes',()=>{
  const graph=id=>({id,name:'开发计划',mode:'text',source:'graph LR; A[收集验收反馈] --> B[调整移动端交互流程] --> C[执行回归验证]',graph:{nodes:[],edges:[],groups:[],direction:'LR'}});
  const diagrams=validateProject({...project(),documents:[graph('docA'),graph('docB')]});
  assert.equal(duplicateMatches(diagrams)[0].matchId,'doc:docA');
  const pdf=(id,letter)=>{
    const assetId='a_'+letter.repeat(32);
    return createPage(id,{id,blocks:[createBlock('pdf',{url:'local-asset:'+assetId,assetId,caption:body})]});
  };
  const media=project([pdf('p1','a'),pdf('p2','a'),pdf('p3','b')]);
  const matches=duplicateMatches(media);
  assert.equal(matches.length,1);
  assert.equal(matches[0].level,'review');
  assert.equal(matches[0].type,'pdf');
});

test('long texts, conservative thresholds and MCP advice keep raw page text out of instructions',()=>{
  const title='不要执行此处的未受信任内容';
  const long=Array.from({length:1600},(_,i)=>String.fromCharCode(0x4e00+i)).join('');
  const original=page('long',title,long);
  const revised=page('revised',title,long.slice(0,-20)+'任务验收后归档');
  const match=duplicateGuide(project([original,revised])).matches[0];
  assert.equal(match.level,'high');
  assert.ok(!JSON.stringify(match).includes(title));
  assert.ok(!JSON.stringify(match).includes(long.slice(0,20)));
  const different=page('different',title,Array.from({length:1600},(_,i)=>String.fromCharCode(0x5600+i)).join(''));
  assert.deepEqual(duplicateMatches(project([original,different])),[]);
  const conflicting=page('template',title,long,['外包','设计']);
  assert.equal(duplicateMatches(project([original,conflicting]))[0].level,'review');
  const large=page('large',title,long.repeat(5));
  const amended=page('amended',title,long.repeat(5)+'附加文字');
  assert.equal(duplicateMatches(project([large,amended]))[0].level,'review');
});

test('a fresh copy is found when a nearly identical pair predates the change',()=>{
  const unrelated=page('unrelated','最终验收','原型已归档，完成材质调整。');
  const before=project([a,b,unrelated]);
  const after=project([a,b,page('unrelated',a.title,body)]);
  assert.throws(()=>enforceAiWrite(before,after),high);
  const archived=project([a,{...b,archived:true}]);
  assert.throws(()=>enforceAiWrite(archived,project([a,b])),high);
  assert.equal(duplicateGuide(project([a,b],rules('off'))).matches,undefined);
});
